/**
 * Struktur-Erkennung: Intro / Part / Hook / Bridge / Outro.
 *
 * Ablauf (alles in Takten des erkannten Rasters):
 *  1. Merkmale je Takt: Klangfarbe (8 Bänder, dB), Anschläge (gesamt/tief/mitte/hoch), Chroma
 *     – in festen Einheiten (3 dB = 1, doppelt so viele Anschläge = 1), für jeden Beat gleich.
 *  2. Phrasen: Abschnitte beginnen in Beats fast immer auf 4-Takt-Phrasen. Je Phrase ein
 *     robuster Mittelwert (Median der Takte): ein Takt Pause vor der Hook, ein Fill oder ein
 *     Crash verschiebt dadurch nichts.
 *  3. Einteilung per dynamischer Programmierung für jede der 4 möglichen Phrasen-Lagen:
 *     möglichst wenige Abschnitte, die in sich gleich klingen; einzelne 4-Takt-Stücke mitten
 *     im Song nur, wenn sie sich sehr deutlich abheben.
 *  4. Feinlage: alle Grenzen gemeinsam um bis zu 2 Takte verschieben, bis die einzelnen
 *     Takte am besten zu ihrem Abschnitt passen (Takt 1 der Akkordfolge nur mit Takt 1 …).
 *     Die Lage mit der besten Passung gewinnt.
 *  5. Benennung: leise Abschnitte am Anfang/Ende = Intro/Outro. Die übrigen werden nach
 *     Ähnlichkeit in zwei Gruppen geteilt (wiederkehrende Teile klingen gleich); die
 *     dichtere/vollere ist die Hook (bei Gleichstand die mit den kürzeren Abschnitten), die
 *     andere die Parts. Ein einmaliger, kurzer, anderer Teil ist Bridge, Anlauf eines Parts,
 *     Intro- oder Outro-Teil (je nach Lage). Gleiche Nachbarn werden zusammengelegt.
 *
 * Prüfstand: scripts/gen_real_beats.py + scripts/eval-structure.ts
 */
import type { BeatSection as Section, SectionKind } from '../storage/types'
import type { Features } from './analyze'
import { mean, median } from './dsp'

type Dbg = (...a: unknown[]) => void

/** Phrasenlänge in Takten */
const PHRASE = 4
/** Einheiten der Merkmale: so viel dB bzw. so viele Verdopplungen der Anschläge = 1 */
const DB_UNIT = 3
const ONSET_UNIT = 1
/** Gewicht der Chroma (Harmonie) gegenüber Klangfarbe/Anschlägen */
const W_CHROMA = 2
/** Mindest-Strafe pro Abschnitt (in Merkmals-Einheiten²): hält gleichförmige Schleifen zusammen */
const LAMBDA_MIN = 0.3
/** Strafe pro Abschnitt relativ zum Grundrauschen zwischen benachbarten Phrasen */
const LAMBDA_NOISE = 3
/** Ausreißer-Grenze relativ zur Abschnitts-Strafe */
const CAP_FACTOR = 2.5
/** Ausreißer-Grenze mindestens (sonst zählen ganz andere Phrasen, z.B. eine Bridge, zu wenig) */
const CAP_MIN = 12
/** Feinlage: Höchstkosten eines Takts, der nicht in seinen Abschnitt passt */
const BAR_CAP = 4
/** Feinlage: Vorliebe für Grenzen auf Takt 1, 5, 9 … (und für die Phase der Neuheitskurve) */
const PHASE0_BONUS = 1
/** Feinlage: so viel muss eine Grenze an Takt-Kosten sparen */
const BAR_SEG = 2
/** Intro/Outro müssen sich mindestens so stark vom Nachbarn abheben */
const EDGE_MIN = 4
/** Zusatz-Strafe für einen 4-Takt-Abschnitt mitten im Song */
const SHORT_PEN = 6

// ------------------------------------------------------------------ Merkmale je Takt

function frameDb(a: ArrayLike<number>, stride: number, k: number, t0: number, t1: number, fps: number, floor: number) {
  const n = a.length / stride
  const a0 = Math.max(0, Math.floor(t0 * fps))
  const a1 = Math.min(n, Math.max(a0 + 1, Math.floor(t1 * fps)))
  let s = 0
  for (let i = a0; i < a1; i++) s += Math.max(floor, a[i * stride + k])
  return s / Math.max(1, a1 - a0)
}

function frameMean(a: ArrayLike<number>, t0: number, t1: number, fps: number) {
  const a0 = Math.max(0, Math.floor(t0 * fps))
  const a1 = Math.min(a.length, Math.max(a0 + 1, Math.floor(t1 * fps)))
  return mean(a, a0, a1)
}

function maxOf(a: ArrayLike<number>, stride = 1, k = 0) {
  let m = -Infinity
  for (let i = k; i < a.length; i += stride) if (a[i] > m) m = a[i]
  return m
}

interface Bars {
  n: number
  /** n × S: Bänder (dB) und Anschläge, roh */
  scal: number[][]
  /** welche Spalten dB-Werte sind (sonst Anschläge) */
  isDb: boolean[]
  /** n × 12, Chroma-Summen */
  chroma: Float64Array[]
  /** Gesamtpegel und Tiefton je Takt (dB, für leise/laut) */
  e: number[]
  lo: number[]
}

function barData(f: Features, bars: number[], barLen: number): Bars {
  const nb = Math.round(f.bandsDb.length / f.nFrames)
  const n = bars.length
  const scal: number[][] = bars.map(() => [])
  const isDb: boolean[] = []
  for (let k = 0; k < nb; k++) {
    const floor = maxOf(f.bandsDb, nb, k) - 45
    const col = bars.map((b) => frameDb(f.bandsDb, nb, k, b, b + barLen, f.fps, floor))
    // fast leere Bänder sollen nicht „rauschen“: höchstens 30 dB unter dem lautesten Takt
    const top = Math.max(...col)
    col.forEach((v, i) => scal[i].push(Math.max(v, top - 30)))
    isDb.push(true)
  }
  for (const on of [f.onset, f.lowOnset, f.midOnset, f.highOnset]) {
    bars.forEach((b, i) => scal[i].push(frameMean(on, b, b + barLen, f.fps)))
    isDb.push(false)
  }
  const chroma = bars.map((b) => {
    const out = new Float64Array(12)
    const a0 = Math.max(0, Math.floor(b * f.fps))
    const a1 = Math.min(f.nFrames, Math.max(a0 + 1, Math.floor((b + barLen) * f.fps)))
    for (let t = a0; t < a1; t++) for (let c = 0; c < 12; c++) out[c] += f.chroma[t * 12 + c]
    return out
  })
  const eFloor = maxOf(f.energyDb) - 45
  const loFloor = maxOf(f.lowDb) - 45
  const e = bars.map((b) => frameDb(f.energyDb, 1, 0, b, b + barLen, f.fps, eFloor))
  const lo = bars.map((b) => frameDb(f.lowDb, 1, 0, b, b + barLen, f.fps, loFloor))
  return { n, scal, isDb, chroma, e, lo }
}

// ------------------------------------------------------------------ Phrasen

interface Unit {
  /** Takte [a, b) */
  a: number
  b: number
  /** roh: Median der Takt-Merkmale + normierte Chroma */
  raw: number[]
  chroma: number[]
}

function medianCols(rows: number[][]): number[] {
  return rows[0].map((_, c) => median(rows.map((r) => r[c])))
}

function makeUnits(bd: Bars, edges: number[]): Unit[] {
  const out: Unit[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const a = edges[i]
    const b = edges[i + 1]
    const raw = medianCols(bd.scal.slice(a, b))
    const ch = new Array(12).fill(0)
    for (let j = a; j < b; j++) for (let c = 0; c < 12; c++) ch[c] += bd.chroma[j][c]
    const nrm = Math.sqrt(ch.reduce((s, v) => s + v * v, 0)) || 1
    out.push({ a, b, raw, chroma: ch.map((v) => v / nrm) })
  }
  return out
}

/** Phrasen-Grenzen für Phase p (0 = ab Takt 1). Ein Rest unter 2 Takten am Ende hängt an der letzten Phrase. */
function phraseEdges(n: number, p: number): number[] {
  const edges = [0]
  for (let x = p > 0 ? p : PHRASE; x < n; x += PHRASE) edges.push(x)
  if (edges.length > 1 && n - edges[edges.length - 1] < 2) edges.pop()
  edges.push(n)
  return edges
}

/**
 * Merkmale in feste Einheiten bringen (für alle Beats gleich, damit die Schwellen passen):
 * Bänder: 3 dB = 1; Anschläge: Verdopplung = 1 (logarithmisch); Chroma: Einheitsvektor × W_CHROMA.
 */
function scaler(bd: Bars) {
  const S = bd.scal[0].length
  const eps: number[] = []
  for (let c = 0; c < S; c++) eps.push(bd.isDb[c] ? 0 : 0.1 * median(bd.scal.map((r) => r[c])) + 1e-6)
  const fixed = (raw: number[]) => raw.map((v, c) => (bd.isDb[c] ? v / DB_UNIT : Math.log2(v + eps[c]) / ONSET_UNIT))
  const unit = (u: Unit): number[] => [...fixed(u.raw), ...u.chroma.map((v) => v * W_CHROMA)]
  return { unit, fixed }
}

function d2(a: number[], b: number[]) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2
  return s
}

// ------------------------------------------------------------------ Einteilung (DP)

interface Split {
  /** Grenzen in Phrasen-Indizes (inkl. 0 und Ende) */
  cuts: number[]
  cost: number
}

function segment(vec: number[][], w: number[], lambda: number, cap2: number): Split {
  const m = vec.length
  // Ein Abschnitt aus nur einer Phrase (4 Takte) mitten im Song ist selten (Bridge, Break):
  // nur wenn er sich sehr deutlich abhebt. Sonst sind das Übergänge (Pause vor der Hook,
  // Fill, Riser), die zum Abschnitt davor oder danach gehören.
  const short = (i: number, j: number) => (j - i === 1 && i > 0 && j < m ? SHORT_PEN : 0)
  const cost = (i: number, j: number) => {
    const c = medianCols(vec.slice(i, j))
    let s = 0
    for (let k = i; k < j; k++) s += w[k] * Math.min(d2(vec[k], c), cap2)
    return s
  }
  const best = new Array(m + 1).fill(Infinity)
  const from = new Array(m + 1).fill(0)
  best[0] = 0
  for (let j = 1; j <= m; j++) {
    for (let i = 0; i < j; i++) {
      const v = best[i] + cost(i, j) + lambda + short(i, j)
      if (v < best[j]) {
        best[j] = v
        from[j] = i
      }
    }
  }
  const cuts = [m]
  for (let j = m; j > 0; j = from[j]) cuts.push(from[j])
  return { cuts: cuts.reverse(), cost: best[m] }
}

/**
 * Grenzen (Takt-Positionen inkl. 0 und n) gemeinsam um δ ∈ −2…+2 verschieben und die Lage
 * nehmen, bei der die einzelnen Takte am besten zu ihrem Abschnitt passen. Ein Takt, der
 * nirgends passt (Pause, Riser), kostet höchstens BAR_CAP – er entscheidet also nichts.
 */
function refine(bx: number[][], cuts: number[]): { cuts: number[]; cost: number } {
  // Takte werden nur mit Takten derselben Lage in der 4-Takt-Folge verglichen (Takt 1 mit
  // Takt 1 …): die Akkorde wechseln jeden Takt und verändern die Bänder stark.
  const cost = (c: number[]) => {
    let s = 0
    for (let i = 0; i < c.length - 1; i++) {
      for (let r = 0; r < PHRASE; r++) {
        const rows: number[][] = []
        for (let k = c[i]; k < c[i + 1]; k++) if (k % PHRASE === r) rows.push(bx[k])
        if (!rows.length) continue
        const center = medianCols(rows)
        for (const row of rows) s += Math.min(d2(row, center), BAR_CAP)
      }
    }
    return s
  }
  let best = cuts
  let bestCost = Infinity
  for (let delta = -2; delta <= 2; delta++) {
    const c = cuts.map((x, i) => (i === 0 || i === cuts.length - 1 ? x : x + delta))
    if (c.some((x, i) => i > 0 && x <= c[i - 1])) continue
    // leichte Vorliebe für Abschnitte ab Takt 1, 5, 9 … und für die Lage aus der Phrasensuche
    const total = cost(c) - (c.length > 2 && c[1] % PHRASE === 0 ? PHASE0_BONUS : 0)
    if (total < bestCost) {
      bestCost = total
      best = c
    }
  }
  return { cuts: best, cost: bestCost }
}

// ------------------------------------------------------------------ Benennung

interface Seg {
  a: number
  b: number
  vec: number[]
  e: number
  lo: number
  inten: number
  kind: SectionKind
  group: number
}

const len = (s: { a: number; b: number }) => s.b - s.a
const medianOf = (a: number[], from: number, to: number) => median(a.slice(from, to))

/** Dichte/Fülle eines Abschnitts aus den standardisierten Merkmalen */
function intensity(v: number[], nb: number) {
  const bands = v.slice(0, nb)
  const ons = v.slice(nb, nb + 4)
  return mean(bands.slice(2)) + 0.5 * mean(bands.slice(0, 2)) + mean([ons[0], ons[2], ons[3]])
}

/**
 * Abschnitte nach Ähnlichkeit gruppieren (average linkage) bis 2 Gruppen übrig sind.
 * Liefert die Gruppen bei 2 und bei 3 sowie die Abstände der letzten beiden Zusammenlegungen.
 */
function groupSegs(segs: Seg[]) {
  let groups = segs.map((_, i) => [i])
  const dist = (g: number[], h: number[]) => {
    let s = 0
    for (const i of g) for (const j of h) s += d2(segs[i].vec, segs[j].vec)
    return s / (g.length * h.length)
  }
  let three: number[][] | null = null
  let d3 = 0
  let d2g = 0
  while (groups.length > 1) {
    let bi = 0
    let bj = 1
    let bd = Infinity
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const d = dist(groups[i], groups[j])
        if (d < bd) {
          bd = d
          bi = i
          bj = j
        }
      }
    if (groups.length === 3) {
      three = groups.map((g) => [...g])
      d3 = bd
    }
    if (groups.length === 2) {
      d2g = bd
      break
    }
    groups = groups.map((g) => [...g])
    groups[bi].push(...groups[bj])
    groups.splice(bj, 1)
  }
  return { two: groups, three, d3, d2: d2g }
}

function label(segs: Seg[], bd: Bars, lambda: number, dbg: Dbg): Seg[] {
  const n = bd.n
  // Nachklang am Ende (unter 2 Takte) gehört zum letzten Abschnitt
  if (segs.length > 1 && len(segs[segs.length - 1]) < 2) {
    segs[segs.length - 2].b = segs[segs.length - 1].b
    segs.pop()
  }
  if (segs.length === 1) return segs

  const medE = median(bd.e)
  const medLo = median(bd.lo)
  const quiet = (s: Seg) => s.e < medE - 3 || s.lo < medLo - 8
  // Intro/Outro: leise Abschnitte am Anfang/Ende (je höchstens 16 Takte)
  for (let i = 0; i < segs.length - 1 && quiet(segs[i]) && segs[i].b <= 16; i++) segs[i].kind = 'intro'
  for (let i = segs.length - 1; i > 0 && segs[i].kind === 'part' && quiet(segs[i]) && n - segs[i].a <= 16; i--)
    segs[i].kind = 'outro'

  // Leise, kurze Abschnitte mittendrin (Break, Bridge ohne Bass): nicht mitgruppieren
  segs.forEach((s, i) => {
    if (s.kind === 'part' && i > 0 && i < segs.length - 1 && quiet(s) && len(s) <= 8 && segs[i + 1].kind !== 'outro')
      s.kind = 'bridge'
  })

  const body = segs.filter((s) => s.kind === 'part')
  if (body.length >= 2) {
    const { two, three, d3, d2: sep } = groupSegs(body)
    let mains = two
    let odd: number[] | null = null
    // Ein einzelner, kurzer Abschnitt, der sich von allen anderen abhebt (z.B. Bridge mit
    // anderen Akkorden): eigene Gruppe, die beiden Hauptgruppen kommen aus der Dreiteilung.
    const lone = (g: number[]) => g.length === 1 && len(body[g[0]]) <= 8
    if (three && body.length >= 3 && two.some(lone) && d3 >= lambda) {
      odd = two.find(lone)!
      mains = three.filter((g) => g !== odd && !(g.length === 1 && g[0] === odd![0]))
    } else if (three && d3 >= 0.5 * sep && three.some(lone)) {
      odd = three.find(lone)!
      mains = two.map((g) => g.filter((i) => i !== odd![0])).filter((g) => g.length)
    }
    if (mains.length === 1) mains.push([])
    body.forEach((s) => (s.group = -1))
    mains.forEach((g, gi) => g.forEach((i) => (body[i].group = gi)))
    // Hook = die dichtere/vollere Gruppe; bei kaum Unterschied die mit den kürzeren Abschnitten
    const members = (id: number) => body.filter((s) => s.group === id)
    const inten = (id: number) => {
      const m = members(id)
      const tot = m.reduce((a, s) => a + len(s), 0)
      return m.reduce((a, s) => a + s.inten * len(s), 0) / Math.max(1, tot)
    }
    let hook = -1
    let gap = 0
    if (members(0).length && members(1).length) {
      gap = inten(0) - inten(1)
      hook = gap >= 0 ? 0 : 1
      if (Math.abs(gap) < 0.3) {
        // Länge zählt zusammenhängend (zwei Hälften eines Parts sind ein Part)
        const runs = (id: number) => {
          const out: number[] = []
          let prevIdx = -2
          for (const s of body) {
            if (s.group !== id) continue
            const idx = segs.indexOf(s)
            if (idx === prevIdx + 1) out[out.length - 1] += len(s)
            else out.push(len(s))
            prevIdx = idx
          }
          return out
        }
        const avgLen = (id: number) => mean(runs(id))
        if (avgLen(0) !== avgLen(1)) hook = avgLen(0) < avgLen(1) ? 0 : 1
      }
    }
    body.forEach((s) => (s.kind = s.group === hook ? 'hook' : 'part'))
    if (odd) {
      // Einzelner anderer Abschnitt: vor einem Part = dessen Anlauf; am Anfang = Teil des
      // Intros; am Ende = Outro; sonst Bridge
      const o = body[odd[0]]
      const idx = segs.indexOf(o)
      const prev = segs[idx - 1]
      const next = segs[idx + 1]
      if (next?.kind === 'part') o.kind = 'part'
      else if (!prev || prev.kind === 'intro') o.kind = o.b <= 16 ? 'intro' : 'part'
      else if (!next || next.kind === 'outro') o.kind = 'outro'
      else o.kind = 'bridge'
    }
    dbg('gruppen', { gap: gap.toFixed(2), sep: sep.toFixed(1), d3: d3.toFixed(1), kinds: body.map((s) => s.kind[0]).join('') })
  }
  // Bridge direkt vor einem Part: eher dessen Anlauf (Beat baut sich auf)
  for (let i = segs.length - 2; i >= 0; i--) if (segs[i].kind === 'bridge' && segs[i + 1].kind === 'part') segs[i].kind = 'part'
  // gleiche Nachbarn zusammenlegen
  const join = (list: Seg[]) => {
    const merged: Seg[] = []
    for (const s of list) {
      const prev = merged[merged.length - 1]
      if (prev && prev.kind === s.kind) prev.b = s.b
      else merged.push({ ...s })
    }
    return merged
  }
  const merged = join(segs)
  // Ein „Part“ von höchstens 4 Takten ist kein Part (Strophen sind länger): am Ende nach der
  // letzten Hook = Anfang vom Outro (Drums laufen noch kurz weiter), am Anfang vor der
  // ersten Hook = Teil des Intros.
  merged.forEach((s, i) => {
    if (s.kind !== 'part' || len(s) > PHRASE || merged.length < 3) return
    const prev = merged[i - 1]
    const next = merged[i + 1]
    if (prev && prev.kind !== 'part' && (!next || next.kind === 'outro')) s.kind = 'outro'
    else if ((!prev || prev.kind === 'intro') && next?.kind === 'hook') s.kind = 'intro'
  })
  return join(merged)
}

// ------------------------------------------------------------------ Gesamt

export function detectSections(f: Features, bars: number[], barLen: number, dbg: Dbg = () => {}): Section[] {
  const n = bars.length
  if (n <= 0) return []
  const whole = (): Section[] => [{ kind: 'part', label: 'PART 1', startBar: 1, endBar: n + 1 }]
  if (n < 8 || !f.bandsDb) return whole()
  const nb = Math.round(f.bandsDb.length / f.nFrames)
  const bd = barData(f, bars, barLen)
  const norm = scaler(bd)

  // Je Phase: Phrasen und Abstände benachbarter Phrasen.
  const phases = [0, 1, 2, 3].map((p) => {
    const units = makeUnits(bd, phraseEdges(n, p))
    const vec = units.map(norm.unit)
    const nd = vec.slice(1).map((v, i) => d2(v, vec[i]))
    return { p, units, vec, nd }
  })
  // Vermutete Lage des Phrasen-Rasters (kleiner Vorteil bei der Auswahl unten): Wechsel der
  // Klangfarbe/Anschläge (je 4 Takte davor/danach gemittelt) fallen auf Phrasengrenzen.
  // Grobe Merkmale: je zwei Bänder zusammen (Basstöne wechseln mit den Akkorden die Bänder)
  const coarse = bd.scal.map(norm.fixed).map((r) => {
    const nbs = r.length - 4
    const out: number[] = []
    for (let k = 0; k < nbs; k += 2) out.push((r[k] + r[k + 1]) / 2)
    return [...out, ...r.slice(nbs)]
  })
  const bz = coarse.map((r) => [...r])
  // Einzelne Ausreißer-Takte (Beat setzt aus, Riser, Fill) stehen meist am ENDE eines
  // Abschnitts: für die Lage zählen sie zum Takt davor, sonst ziehen sie die Grenze einen
  // Takt zu früh.
  for (let i = 1; i < n - 1; i++) {
    const dp = d2(bz[i], bz[i - 1])
    const dn = d2(bz[i], bz[i + 1])
    if (Math.min(dp, dn) > Math.max(1.5 * d2(bz[i - 1], bz[i + 1]), 8)) {
      dbg('ausreißer', i + 1)
      bz[i] = bz[i - 1]
    }
  }
  const avg = (a: number, b: number) => bz[a].map((_, c) => mean(bz.slice(a, b).map((r) => r[c])))
  const phaseScore = [0, 0, 0, 0]
  // je Merkmal begrenzt: ein lauter Riser/Crash in einem Band soll die Lage nicht bestimmen
  const clipped = (x: number[], y: number[]) => x.reduce((acc, v, c) => acc + Math.min((v - y[c]) ** 2, 4), 0)
  // Fenster von 4 Takten: eine ganze Akkordfolge, deren Wechsel heben sich so auf
  const nov = (b: number) => clipped(avg(Math.max(0, b - 4), b), avg(b, Math.min(n, b + 4)))
  // nur Spitzen zählen (die Kurve ist breit: ein Wechsel wirkt auf die 3 Takte daneben mit)
  // (am Rand mindestens 2 Takte Vergleich, sonst zählt ein Nachklang am Ende mit)
  const nv = Array.from({ length: n + 1 }, (_, b) => (b >= 2 && b <= n - 2 ? nov(b) : 0))
  for (let b = 1; b <= n - 1; b++) {
    const peak = nv[b] > nv[b - 1] && nv[b] >= nv[b + 1] && nv[b] >= (nv[b - 2] ?? 0) && nv[b] >= (nv[b + 2] ?? 0)
    if (peak) phaseScore[b % PHRASE] += nv[b] - Math.min(nv[Math.max(0, b - 2)], nv[Math.min(n, b + 2)])
  }
  phaseScore[0] *= 1.1
  dbg('neuheit', nv.map((v, b) => `${b + 1}:${v.toFixed(0)}`).join(' '))
  const novPhase = phaseScore.indexOf(Math.max(...phaseScore))
  dbg('phasen', phaseScore.map((v) => v.toFixed(0)).join(' '), '→', novPhase)
  // Grundrauschen: typischer Abstand benachbarter Phrasen im selben Abschnitt (unteres
  // Fünftel; bei der richtigen Phase am kleinsten)
  const q = (a: number[]) => {
    const s = [...a].sort((x, y) => x - y)
    return s.length ? s[Math.floor(s.length / 5)] : 0
  }
  const noise = Math.min(...phases.map((x) => q(x.nd)))
  const lambda = Math.max(LAMBDA_MIN, LAMBDA_NOISE * noise)
  const cap2 = Math.max(CAP_FACTOR * lambda, CAP_MIN)
  dbg('rauschen', noise.toFixed(2), 'lambda', lambda.toFixed(1))
  // Einteilung für jede Phase, dann Feinlage Takt für Takt; gewonnen hat die Einteilung, zu
  // der die einzelnen Takte am besten passen (jede Grenze muss sich lohnen).
  let cuts: number[] = [0, n]
  let bestTotal = Infinity
  for (const ph of phases) {
    const split = segment(ph.vec, ph.units.map((u) => (u.b - u.a) / PHRASE), lambda, cap2)
    const cuts0 = split.cuts.map((i) => (i < ph.units.length ? ph.units[i].a : n))
    const r = refine(coarse, cuts0)
    const total = r.cost + BAR_SEG * (r.cuts.length - 2) - (ph.p === novPhase ? PHASE0_BONUS : 0)
    dbg('phase', ph.p, 'nachbarn', ph.nd.map((v, i) => `${ph.units[i + 1].a + 1}:${v.toFixed(1)}`).join(' '))
    dbg('   grenzen', cuts0.map((c) => c + 1).join(' '), '→', r.cuts.map((c) => c + 1).join(' '), 'kosten', total.toFixed(1))
    if (total < bestTotal) {
      bestTotal = total
      cuts = r.cuts
    }
  }
  const segs: Seg[] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i]
    const b = cuts[i + 1]
    const v = norm.unit(makeUnits(bd, [a, b])[0])
    segs.push({ a, b, vec: v, e: medianOf(bd.e, a, b), lo: medianOf(bd.lo, a, b), inten: intensity(v, nb), kind: 'part', group: 0 })
  }
  // Kurze Rand-Abschnitte (unter 4 Takten), die sich kaum abheben, gehören zum Nachbarn
  // (z.B. der erste Takt einer Schleife ohne Nachhall davor)
  if (segs.length > 1 && len(segs[0]) < PHRASE && d2(segs[0].vec, segs[1].vec) < EDGE_MIN) {
    segs[1].a = segs[0].a
    segs.shift()
  }
  if (segs.length > 1 && len(segs[segs.length - 1]) < PHRASE && d2(segs[segs.length - 1].vec, segs[segs.length - 2].vec) < EDGE_MIN) {
    segs[segs.length - 2].b = segs[segs.length - 1].b
    segs.pop()
  }
  dbg('abschnitte', segs.map((s) => `${s.a + 1}-${s.b} e=${s.e.toFixed(1)} lo=${s.lo.toFixed(1)} i=${s.inten.toFixed(2)}`).join(' | '))
  const out = label(segs, bd, lambda, dbg)
  let part = 0
  return out.map((s) => ({
    kind: s.kind,
    label: s.kind === 'part' ? `PART ${++part}` : s.kind.toUpperCase(),
    startBar: s.a + 1,
    endBar: s.b + 1,
  }))
}
