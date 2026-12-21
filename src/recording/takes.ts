/**
 * Takes und Spuren: welche Takes zu hören sind (Überschneidungen), Auftakt-Erkennung,
 * Mini-Wellenform.
 */
import { newId, type Recording, type Take, type VocalLane, type VocalRole, type VocalTrack } from '../storage/types'

/** Pause in Sekunden, die als „Stimme setzt neu ein / hört auf“ gilt */
const GAP = 0.15

/** Arten von Gesangs-Spuren */
export const ROLES: { id: VocalRole; label: string; long: string; hint: string }[] = [
  { id: 'main', label: 'HAUPT', long: 'Hauptstimme', hint: 'Deine Strophen und die Hook' },
  { id: 'double', label: 'DOUBLE', long: 'Double', hint: 'Gleiche Zeilen nochmal, macht die Stimme dicker' },
  { id: 'adlib', label: 'ADLIB', long: 'Adlibs', hint: 'Einwürfe zwischen den Zeilen' },
]

export const roleInfo = (r: VocalRole) => ROLES.find((x) => x.id === r) ?? ROLES[0]

/** ID des Beats bei Stumm/Solo */
export const BEAT_ID = 'beat'

export function emptyRecording(): Recording {
  return { v: 1, takes: [], muted: [] }
}

/**
 * Gesangs-Spuren eines Projekts in Reihenfolge. Ältere Projekte hatten feste Spuren:
 * Hauptstimme immer, Double/Adlib nur, wenn es dort Takes gibt.
 */
export function tracksOf(rec: Recording | undefined): VocalTrack[] {
  const takes = rec?.takes ?? []
  let list: VocalTrack[]
  if (rec?.tracks?.length) list = rec.tracks
  else {
    list = ROLES.filter((r) => r.id === 'main' || takes.some((t) => t.lane === r.id)).map((r) => ({ id: r.id, name: r.label, role: r.id }))
  }
  // Takes auf einer Spur, die nicht in der Liste steht (sollte nicht vorkommen): Spur anzeigen
  const missing = [...new Set(takes.map((t) => t.lane))].filter((l) => !list.some((x) => x.id === l))
  if (!missing.length) return list
  return [
    ...list,
    ...missing.map((id) => {
      const r = ROLES.find((x) => x.id === id)
      return { id, name: r ? r.label : 'SPUR', role: r ? r.id : ('main' as VocalRole) }
    }),
  ]
}

/** Neue Spur einer Art: erste ihrer Art heißt wie die Art („DOUBLE“), weitere mit Nummer („DOUBLE 2“) */
export function newTrack(tracks: VocalTrack[], role: VocalRole): VocalTrack {
  const label = roleInfo(role).label
  const id = tracks.some((t) => t.id === role) ? `t-${newId().slice(0, 8)}` : role
  let name = label
  for (let n = 2; tracks.some((t) => t.name === name); n++) name = `${label} ${n}`
  return { id, name, role }
}

/** Ist diese Spur (oder 'beat') gerade zu hören? Solo hat Vorrang vor Stumm. */
export function isAudible(rec: Recording | undefined, id: string): boolean {
  const solo = rec?.solo ?? []
  if (solo.length) return solo.includes(id)
  return !(rec?.muted ?? []).includes(id)
}

/**
 * Läuft der Beat auf einem anderen Gerät? Ja, wenn der Beat hier ausdrücklich stumm (M) ist.
 * (Nur durch SOLO einer Stimme leise zählt nicht: beim Aufnehmen wird SOLO ausgeschaltet.)
 */
export function beatElsewhere(rec: Recording | undefined): boolean {
  return (rec?.muted ?? []).includes(BEAT_ID) && !(rec?.solo ?? []).includes(BEAT_ID)
}

/** Was gerade abweichend zu hören sein soll */
export interface VocalOpts {
  /** Während der Aufnahme: diesen Bereich der Spur stumm (Punch-in) */
  exclude?: { lane: VocalLane; from: number; to: number }
  /** Diesen Take vorhören, als wäre er ausgewählt (liegt oben) */
  preview?: string
}

/** Ein hörbarer Ausschnitt eines Takes (Songzeit) */
export interface ResolvedClip {
  takeId: string
  fileId: string
  lane: VocalLane
  start: number
  from: number
  to: number
  /** Spitzenpegel des Takes (für die Pegel-Angleichung im Mix) */
  peak: number
  /** Hörbarer Bereich des ganzen Takes + Blenden (für Ein-/Ausblenden) */
  in: number
  out: number
  fadeIn: number
  fadeOut: number
}

type Span = [number, number]

/** Bereich `s` minus alle `cover`-Bereiche */
function subtract(s: Span, cover: Span[]): Span[] {
  let parts: Span[] = [s]
  for (const [ca, cb] of cover) {
    const next: Span[] = []
    for (const [a, b] of parts) {
      if (cb <= a || ca >= b) next.push([a, b])
      else {
        if (ca > a) next.push([a, ca])
        if (cb < b) next.push([cb, b])
      }
    }
    parts = next
  }
  return parts
}

/**
 * Hörbare Clips pro Spur: Ausgewählte Takes; bei Überschneidung gewinnt der zuletzt
 * ausgewählte (so funktioniert Punch-in: der neue Take liegt über dem alten).
 */
export function resolveClips(rec: Recording, opts: VocalOpts = {}, ignoreMute = false): ResolvedClip[] {
  const out: ResolvedClip[] = []
  for (const { id: lane } of tracksOf(rec)) {
    const previewHere = rec.takes.some((t) => t.id === opts.preview && t.lane === lane)
    const muted = !ignoreMute && !isAudible(rec, lane)
    if (muted && !previewHere) continue
    const takes = rec.takes
      .filter((t) => t.lane === lane && (t.id === opts.preview || (!muted && t.usedAt !== null)))
      .sort((a, b) => prio(b, opts) - prio(a, opts))
    const covered: Span[] = []
    if (opts.exclude?.lane === lane) covered.push([opts.exclude.from, opts.exclude.to])
    for (const t of takes) {
      for (const [from, to] of subtract([t.in, t.out], covered)) {
        if (to - from > 0.02)
          out.push({
            takeId: t.id,
            fileId: t.fileId,
            lane,
            start: t.start,
            from,
            to,
            peak: t.peak,
            in: t.in,
            out: t.out,
            fadeIn: t.fadeIn ?? 0,
            fadeOut: t.fadeOut ?? 0,
          })
      }
      covered.push([t.in, t.out])
    }
  }
  return out
}

function prio(t: Take, opts: VocalOpts) {
  return t.id === opts.preview ? Infinity : (t.usedAt ?? -1)
}

/** Hörbare Sekunden pro Take (ohne Stummschaltung), um „teilweise verdeckt“ anzuzeigen */
export function audibleSeconds(rec: Recording): Map<string, number> {
  const m = new Map<string, number>()
  for (const c of resolveClips(rec, {}, true)) m.set(c.takeId, (m.get(c.takeId) ?? 0) + (c.to - c.from))
  return m
}

/** Neuen Take ausgewählt einfügen; ältere Takes derselben Spur, die er ganz verdeckt, abwählen. */
export function addTake(rec: Recording, take: Take): Recording {
  const takes = rec.takes.map((t) =>
    t.lane === take.lane && t.usedAt !== null && t.in >= take.in - 0.01 && t.out <= take.out + 0.01 ? { ...t, usedAt: null } : t,
  )
  return { ...rec, takes: [...takes, take] }
}

/** Take aus- oder abwählen. Auswählen legt ihn nach oben. */
export function setTakeUsed(rec: Recording, id: string, used: boolean): Recording {
  const now = Date.now()
  const target = rec.takes.find((t) => t.id === id)
  if (!target) return rec
  const takes = rec.takes.map((t) => {
    if (t.id === id) return { ...t, usedAt: used ? now : null }
    // ältere Takes, die der gewählte ganz verdeckt, sind nicht mehr hörbar → abwählen
    if (used && t.lane === target.lane && t.usedAt !== null && t.in >= target.in - 0.01 && t.out <= target.out + 0.01)
      return { ...t, usedAt: null }
    return t
  })
  return { ...rec, takes }
}

export function nextTakeNo(rec: Recording, lane: VocalLane): number {
  return rec.takes.filter((t) => t.lane === lane).reduce((m, t) => Math.max(m, t.no), 0) + 1
}

/**
 * Hörbaren Bereich eines neuen Takes bestimmen. Standard ist der gewählte Bereich
 * [from, to). Setzt die Stimme schon kurz vorher ein (Auftakt, bis `maxPre` davor),
 * oder klingt ein Wort nach dem Ende aus (bis `maxPost`), wird der Bereich erweitert.
 */
export function detectBounds(
  samples: Float32Array,
  sr: number,
  fileStart: number,
  from: number,
  to: number,
  maxPre: number,
  maxPost: number,
): { in: number; out: number; pickup: boolean } {
  const fileEnd = fileStart + samples.length / sr
  const win = Math.round(0.01 * sr)
  const db = (t: number) => {
    const i0 = Math.round((t - fileStart) * sr)
    if (i0 < 0 || i0 + win > samples.length) return -120
    let sum = 0
    for (let i = i0; i < i0 + win; i++) sum += samples[i] * samples[i]
    return 10 * Math.log10(sum / win + 1e-12)
  }
  // Bezugspegel: laute Stellen im Bereich (90. Perzentil)
  const levels: number[] = []
  for (let t = Math.max(from, fileStart); t < Math.min(to, fileEnd) - 0.01; t += 0.01) levels.push(db(t))
  const fallback = { in: Math.max(from, fileStart), out: Math.min(to, fileEnd), pickup: false }
  if (levels.length < 10) return fallback
  levels.sort((a, b) => a - b)
  const ref = levels[Math.floor(levels.length * 0.9)]
  if (ref < -55) return fallback
  const thr = Math.max(ref - 22, -55)

  // Auftakt: Stimme, die kurz vor dem Bereich NACH einer Pause einsetzt. Rappt man im
  // Vorzähler-Takt durchgehend mit (zum Reinkommen beim Punch-in), zählt das nicht.
  let inT = fallback.in
  let pickup = false
  const lo = Math.max(from - maxPre, fileStart)
  let run = -1 // Beginn der lauten Strecke direkt vor dem Bereich
  let quiet = 0
  for (let t = from - 0.01; t >= lo; t -= 0.01) {
    if (db(t) >= thr) {
      run = t
      quiet = 0
    } else if ((quiet += 0.01) >= GAP && run >= 0) break
  }
  if (run >= 0 && quiet >= GAP) {
    inT = Math.max(lo, run - 0.06)
    pickup = true
  }
  // Ausklingen: ein Wort, das über das Ende hinausgeht und dann aufhört.
  // Läuft die Stimme durch (man rappt weiter), bleibt das Ende beim Bereich.
  let outT = fallback.out
  let last = -1
  quiet = 0
  let ended = false
  for (let t = to; t < Math.min(to + maxPost, fileEnd - 0.01); t += 0.01) {
    if (db(t) >= thr) {
      last = t
      quiet = 0
    } else if ((quiet += 0.01) >= GAP) {
      ended = true
      break
    }
  }
  if (ended && last >= 0) outT = Math.min(last + 0.08, fileEnd)
  return { in: inT, out: Math.max(outT, inT + 0.05), pickup }
}

/** Anzahl Werte der Mini-Wellenform: 12 pro Sekunde (für die Spur-Ansicht), mindestens 72 */
export function peakCount(seconds: number) {
  return Math.max(72, Math.min(4000, Math.round(seconds * 12)))
}

/** Mini-Wellenform: `n` Werte 0..255 (Wurzel-Skala, damit leise Stellen sichtbar bleiben) */
export function makePeaks(samples: Float32Array, sr: number, fileStart: number, from: number, to: number, n = peakCount(to - from)): number[] {
  const i0 = Math.max(0, Math.round((from - fileStart) * sr))
  const i1 = Math.min(samples.length, Math.round((to - fileStart) * sr))
  const out: number[] = []
  const per = Math.max(1, (i1 - i0) / n)
  for (let k = 0; k < n; k++) {
    const a = Math.floor(i0 + k * per)
    const b = Math.min(i1, Math.floor(i0 + (k + 1) * per))
    let m = 0
    for (let i = a; i < b; i += 2) {
      const v = samples[i] < 0 ? -samples[i] : samples[i]
      if (v > m) m = v
    }
    out.push(Math.round(Math.sqrt(Math.min(1, m)) * 255))
  }
  return out
}

export function peakOf(samples: Float32Array): number {
  let m = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] < 0 ? -samples[i] : samples[i]
    if (v > m) m = v
  }
  return m
}
