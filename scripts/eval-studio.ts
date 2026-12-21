/**
 * Prüfstand für das Studio: npx tsx scripts/eval-studio.ts
 * - Abschnitte selbst einteilen (Grenze verschieben, teilen, zusammenlegen, löschen, Bauplan, bleibt bei Raster-Korrektur)
 * - Klatscher finden (Beat auf anderem Gerät) und Take auf den Taktanfang legen
 * - Spuren: alte Projekte, neue Spur, Stumm/Solo (auch Beat)
 */
import {
  applyManual,
  buildSections,
  clearSections,
  guessPlan,
  insertAt,
  mergeNext,
  moveBoundary,
  removeAt,
  setKind,
  splitAt,
  withSections,
} from '../src/analysis/sections'
import { scheduleClipGain, type VocalClip } from '../src/audio/engine'
import { clapShift, findClap } from '../src/recording/clap'
import { findOnsets } from '../src/recording/latency'
import { addTake, BEAT_ID, emptyRecording, isAudible, newTrack, resolveClips, tracksOf } from '../src/recording/takes'
import type { BeatAnalysis, BeatSection, Recording, Take } from '../src/storage/types'

let ok = 0
let fail = 0
function check(name: string, cond: boolean, info = '') {
  if (cond) ok++
  else fail++
  console.log(`${cond ? 'OK  ' : 'FEHL'} ${name}${info ? '  ' + info : ''}`)
}
const near = (a: number, b: number, tol = 0.003) => Math.abs(a - b) <= tol
const kinds = (s: BeatSection[]) => s.map((x) => `${x.label}:${x.startBar}-${x.endBar - 1}`).join(' ')

// ---- Abschnitte
// 90 BPM, 4/4 → 2,667 s pro Takt; 40 Takte
const base = {
  v: 1,
  fileId: 'f',
  bpm: 90,
  beatPeriod: 60 / 90,
  firstDownbeat: 1.2,
  beatsPerBar: 4,
  barCount: 40,
  key: { tonic: 0, mode: 'minor', label: 'C-MOLL' },
  sections: [
    { kind: 'intro', label: 'INTRO', startBar: 1, endBar: 5 },
    { kind: 'part', label: 'PART 1', startBar: 5, endBar: 21 },
    { kind: 'hook', label: 'HOOK', startBar: 21, endBar: 29 },
    { kind: 'part', label: 'PART 2', startBar: 29, endBar: 41 },
  ],
  entryBar: 5,
} as unknown as BeatAnalysis

let s = moveBoundary(base.sections, 1, -4)
check('Grenze Part 1 → Hook 4 Takte früher', s[1].endBar === 17 && s[2].startBar === 17, kinds(s))
s = moveBoundary(base.sections, 0, -10)
check('Grenze nicht vor den Abschnitt (min. 1 Takt)', s[0].endBar === 2 && s[1].startBar === 2, kinds(s))
s = splitAt(base.sections, 13, 'hook')
let a = withSections(base, s)
check('Part 1 bei Takt 13 teilen → neue Hook', a.sections.length === 5 && a.sections[2].kind === 'hook' && a.sections[2].startBar === 13, kinds(a.sections))
check('Parts werden neu durchgezählt', a.sections[4].label === 'PART 2', kinds(a.sections))
a = withSections(base, mergeNext(base.sections, 2))
check('Hook + Part 2 zusammenlegen', a.sections.length === 3 && a.sections[2].kind === 'hook' && a.sections[2].endBar === 41, kinds(a.sections))
a = withSections(base, setKind(base.sections, 0, 'part'))
check('Intro → Part: Einstieg wird Takt 1', a.entryBar === 1 && a.sections[0].label === 'PART 1' && a.sections[1].label === 'PART 2', kinds(a.sections))
a = withSections(base, setKind(base.sections, 3, 'bridge'))
check('Bridge möglich', a.sections[3].label === 'BRIDGE', kinds(a.sections))
// Eigene Einteilung bleibt nach Korrektur „2×“ (Raster doppelt so schnell → doppelt so viele Takte) zeitlich gleich
const own = withSections(base, moveBoundary(base.sections, 1, -4)) // Hook ab Takt 17
const doubled = { ...base, bpm: 180, beatPeriod: 30 / 90, barCount: 80, sections: [] } as BeatAnalysis
const re = applyManual(doubled, own.manualSections)
const hook = re.sections.find((x) => x.kind === 'hook')
check('Einteilung bleibt bei 2× an derselben Stelle', hook?.startBar === 33 && hook.endBar === 57, hook ? `${hook.startBar}-${hook.endBar - 1}` : 'keine Hook')
check('… und reicht bis zum Ende', re.sections[re.sections.length - 1].endBar === 81, kinds(re.sections))
const shifted = applyManual({ ...base, firstDownbeat: base.firstDownbeat + base.beatPeriod }, own.manualSections)
check('Takt 1 um einen Schlag verschoben: gleiche Takte', shifted.sections.find((x) => x.kind === 'hook')?.startBar === 17, kinds(shifted.sections))

// Löschen, alle löschen, neu einfügen, Schnell einteilen
a = withSections(base, removeAt(base.sections, 2))
check('Hook löschen → Takte gehen an Part 1', a.sections.length === 3 && a.sections[1].endBar === 29 && a.sections[2].label === 'PART 2', kinds(a.sections))
a = withSections(base, removeAt(base.sections, 0))
check('Intro löschen → Part 1 ab Takt 1, Einstieg 1', a.sections[0].kind === 'part' && a.sections[0].startBar === 1 && a.entryBar === 1, kinds(a.sections))
check('letzten Abschnitt nicht löschbar', removeAt(clearSections(40), 0).length === 1)
a = withSections(base, clearSections(40))
check('Alle löschen → ein Part über alles', a.sections.length === 1 && a.sections[0].endBar === 41 && a.manualSections?.length === 1, kinds(a.sections))
a = withSections(a, insertAt(insertAt(a.sections, 9, 'hook'), 17, 'part'))
check('danach Hook ab 9, Part ab 17', kinds(a.sections) === 'PART 1:1-8 HOOK:9-16 PART 2:17-40', kinds(a.sections))
a = withSections(a, insertAt(a.sections, 9, 'bridge'))
check('Einfügen am Anfang eines Abschnitts ändert nur die Art', kinds(a.sections) === 'PART 1:1-8 BRIDGE:9-16 PART 2:17-40', kinds(a.sections))
let q = buildSections(64, { intro: 4, first: 'hook', part: 16, hook: 8, outro: 0 })
check('Bauplan Intro 4, Hook zuerst', kinds(q) === 'INTRO:1-4 HOOK:5-12 PART 1:13-28 HOOK:29-36 PART 2:37-52 HOOK:53-60 OUTRO:61-64', kinds(q))
q = buildSections(70, { intro: 8, first: 'part', part: 16, hook: 8, outro: 4 })
check('Bauplan mit Outro 4, Rest gekürzt', kinds(q) === 'INTRO:1-8 PART 1:9-24 HOOK:25-32 PART 2:33-48 HOOK:49-56 PART 3:57-66 OUTRO:67-70', kinds(q))
q = buildSections(34, { intro: 0, first: 'part', part: 16, hook: 8, outro: 0 })
check('Bauplan ohne Intro, Rest ab halber Länge', kinds(q) === 'PART 1:1-16 HOOK:17-24 PART 2:25-34', kinds(q))
q = buildSections(30, { intro: 0, first: 'part', part: 16, hook: 8, outro: 0 })
check('kurzer Rest wird Outro', kinds(q) === 'PART 1:1-16 HOOK:17-24 OUTRO:25-30', kinds(q))
q = buildSections(3, { intro: 4, first: 'part', part: 16, hook: 8, outro: 8 })
check('Bauplan bei sehr kurzem Beat: ein Part', kinds(q) === 'PART 1:1-3', kinds(q))
const g = guessPlan(buildSections(64, { intro: 8, first: 'hook', part: 12, hook: 4, outro: 0 }))
check('Bauplan aus Einteilung erraten', g.intro === 8 && g.first === 'hook' && g.part === 12 && g.hook === 4, JSON.stringify(g))

// ---- Klatscher
const sr = 48000
let seed = 7
const rnd = () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647 - 0.5
}
function take(opts: { clapAt?: number; clapLevel?: number; voiceFrom?: number; dur?: number; noise?: number }) {
  const dur = opts.dur ?? 6
  const x = new Float32Array(Math.round(dur * sr))
  for (let i = 0; i < x.length; i++) x[i] = rnd() * (opts.noise ?? 0.002)
  if (opts.clapAt !== undefined) {
    // Klatscher: Rauschstoß mit schnellem Abklingen (~12 ms)
    const i0 = Math.round(opts.clapAt * sr)
    for (let k = 0; k < 0.2 * sr && i0 + k < x.length; k++) x[i0 + k] += rnd() * 1.6 * (opts.clapLevel ?? 0.8) * Math.exp(-k / (0.012 * sr))
  }
  if (opts.voiceFrom !== undefined) {
    // „Silben“: 200 Hz mit 20 ms Anstieg, 250 ms lang, alle 330 ms
    for (let t0 = opts.voiceFrom; t0 < dur - 0.3; t0 += 0.33) {
      const i0 = Math.round(t0 * sr)
      for (let k = 0; k < 0.25 * sr; k++) {
        const env = Math.min(1, k / (0.02 * sr)) * Math.min(1, (0.25 * sr - k) / (0.03 * sr))
        x[i0 + k] += 0.35 * env * Math.sin((2 * Math.PI * 200 * k) / sr)
      }
    }
  }
  return x
}
let c = findClap(take({ clapAt: 1.234, voiceFrom: 2.0 }), sr)
check('Klatscher gefunden (genau)', !!c && near(c.at, 1.234, 0.002), c ? `bei ${c.at.toFixed(4)} s` : 'keiner')
check('Ende nach dem Klatscher, vor der Stimme', !!c && c.end > 1.26 && c.end < 2.0, c ? `Ende ${c.end.toFixed(3)} s` : '')
c = findClap(take({ voiceFrom: 0.8 }), sr)
check('nur Stimme: kein Klatscher', c === null, c ? `falsch bei ${c.at.toFixed(3)}` : '')
c = findClap(take({ clapAt: 0.9, clapLevel: 0.3, voiceFrom: 1.6 }), sr)
check('leiser Klatscher vor lauter Stimme', !!c && near(c.at, 0.9, 0.002), c ? `bei ${c.at.toFixed(4)} s` : 'keiner')
c = findClap(take({ clapAt: 1.0, voiceFrom: 1.06 }), sr)
check('sofort weitergerappt: kein sicherer Klatscher', c === null, c ? `bei ${c.at.toFixed(3)}` : '')
c = findClap(take({ noise: 0.0001 }), sr)
check('Stille: nichts', c === null)
c = findClap(take({ clapAt: 2.5, voiceFrom: 3.2, noise: 0.02 }), sr)
check('mit Raum-Rauschen', !!c && near(c.at, 2.5, 0.003), c ? `bei ${c.at.toFixed(4)} s` : 'keiner')

// Verschiebung: Takt 1 bei 1,2 s, Takt = 2,667 s. Beat am anderen Gerät 0,5 s nach der Aufnahme gestartet:
// geklatscht auf Takt 3 (6,533 s Beatzeit) → in der Aufnahme bei 7,033 s
const bl = 4 * (60 / 90)
let sh = clapShift(7.033, 1.2, bl)
check('Klatscher → Taktanfang (Beat später gestartet)', near(7.033 + sh, 1.2 + 2 * bl), `Verschiebung ${sh.toFixed(3)} s`)
sh = clapShift(6.4, 1.2, bl)
check('Klatscher etwas zu früh → derselbe Takt', near(6.4 + sh, 1.2 + 2 * bl), `Verschiebung ${sh.toFixed(3)} s`)
sh = clapShift(0.3, 1.2, bl)
check('vor Takt 1 → Takt 1', near(0.3 + sh, 1.2), `Verschiebung ${sh.toFixed(3)} s`)

// ---- Spuren, Stumm, Solo
const mk = (id: string, lane: string, from: number, to: number, usedAt = 1): Take => ({
  id,
  lane,
  no: 1,
  createdAt: usedAt,
  start: from,
  duration: to - from,
  in: from,
  out: to,
  fromBar: 1,
  toBar: 2,
  usedAt,
  peaks: [],
  peak: 0.5,
  latency: 0,
  fileId: id,
})
let rec: Recording = emptyRecording()
check('neues Projekt: eine Spur HAUPT', tracksOf(rec).map((t) => t.name).join() === 'HAUPT')
rec = addTake(addTake(rec, mk('a', 'main', 0, 4)), mk('b', 'adlib', 1, 2))
check('altes Projekt: Spuren aus den Takes', tracksOf(rec).map((t) => t.id).join() === 'main,adlib')
let tracks = tracksOf(rec)
const d1 = newTrack(tracks, 'double')
tracks = [...tracks, d1]
const d2 = newTrack(tracks, 'double')
check('zweite Double-Spur: eigener Name + ID', d1.id === 'double' && d2.name === 'DOUBLE 2' && d2.id !== 'double', `${d2.name} ${d2.id}`)
tracks = [...tracks, d2]
rec = addTake({ ...rec, tracks }, mk('c', d2.id, 0, 3))
check('Take auf neuer Spur ist zu hören', resolveClips(rec).some((x) => x.lane === d2.id))
rec = { ...rec, muted: [BEAT_ID] }
check('Beat stumm, Stimmen hörbar', !isAudible(rec, BEAT_ID) && isAudible(rec, 'main') && resolveClips(rec).length === 3)
rec = { ...rec, solo: ['adlib'] }
check('Solo Adlib: nur Adlib (Beat aus)', resolveClips(rec).map((x) => x.lane).join() === 'adlib' && !isAudible(rec, BEAT_ID))
rec = { ...rec, solo: ['adlib', BEAT_ID] }
check('Solo Adlib + Beat', isAudible(rec, BEAT_ID) && !isAudible(rec, 'main'))
check('Export/Mix (ignoreMute) bekommt alle', resolveClips(rec, {}, true).length === 3)

// ---- Blenden: Lautstärke-Verlauf eines Clips
type Pt = [number, number]
function gainCurve(s0: number, e0: number, fade?: { in: number; out: number; fadeIn: number; fadeOut: number }): Pt[] {
  const pts: Pt[] = []
  const param = {
    setValueAtTime: (v: number, t: number) => pts.push([t, v]),
    linearRampToValueAtTime: (v: number, t: number) => pts.push([t, v]),
  } as unknown as AudioParam
  scheduleClipGain(param, 10, s0, e0, { gain: 1, fade } as VocalClip)
  return pts
}
const valAt = (pts: Pt[], t: number) => {
  for (let i = 1; i < pts.length; i++) {
    const [ta, va] = pts[i - 1]
    const [tb, vb] = pts[i]
    if (t >= ta && t <= tb) return tb === ta ? vb : va + ((vb - va) * (t - ta)) / (tb - ta)
  }
  return NaN
}
let curve = gainCurve(2, 6)
check('ohne Blende: voll, an den Kanten 0', near(valAt(curve, 12), 1) && near(valAt(curve, 10), 0) && near(valAt(curve, 14), 0))
curve = gainCurve(2, 6, { in: 2, out: 6, fadeIn: 1, fadeOut: 0.5 })
check('Einblenden 1 s: Mitte halb laut', near(valAt(curve, 10.5), 0.5, 0.01) && near(valAt(curve, 11), 1), `${valAt(curve, 10.5).toFixed(3)}`)
check('Ausblenden 0,5 s', near(valAt(curve, 13.75), 0.5, 0.01) && near(valAt(curve, 13.5), 1), `${valAt(curve, 13.75).toFixed(3)}`)
curve = gainCurve(3, 6, { in: 2, out: 6, fadeIn: 2, fadeOut: 0 })
check('Teil-Clip mitten in der Einblende', near(valAt(curve, 10 + 0.5), 0.75, 0.01) && near(valAt(curve, 11), 1), `${valAt(curve, 10.5).toFixed(3)}`)

// ---- Take teilen (wie studio.splitTake): beide Teile hörbar, ohne Lücke
const base2 = mk('s', 'main', 0, 4)
const peaks = Array.from({ length: 80 }, (_, i) => i)
const tk = { ...base2, peaks }
const at = 1.5
const k = Math.round((tk.peaks.length * (at - tk.in)) / (tk.out - tk.in))
const L = { ...tk, out: at, peaks: tk.peaks.slice(0, k) }
const R = { ...tk, id: 's2', in: at, peaks: tk.peaks.slice(k) }
let r2: Recording = { ...emptyRecording(), takes: [L, R] }
let cl = resolveClips(r2)
check('geteilt: zwei Clips, nahtlos', cl.length === 2 && near(cl[0].to, cl[1].from) && cl.every((x) => x.fileId === 's'), cl.map((x) => `${x.from}-${x.to}`).join(' '))
check('Wellenform aufgeteilt', L.peaks.length + R.peaks.length === 80 && R.peaks[0] === k)
r2 = { ...r2, takes: [L] }
cl = resolveClips(r2)
check('rechten Teil gelöscht → nur links', cl.length === 1 && near(cl[0].to, 1.5))

// ---- Mitklatschen: Einsätze finden
function claps(times: number[], dur = 6) {
  const x = new Float32Array(Math.round(dur * sr))
  for (let i = 0; i < x.length; i++) x[i] = rnd() * 0.004
  for (const t of times) {
    const i0 = Math.round(t * sr)
    for (let q = 0; q < 0.15 * sr && i0 + q < x.length; q++) x[i0 + q] += rnd() * 1.4 * Math.exp(-q / (0.01 * sr))
  }
  return x
}
const ct = [0.8, 1.467, 2.13, 2.8, 3.47, 4.12]
const on = findOnsets(claps(ct), sr)
check(
  'Klatscher beim Mitklatschen gefunden',
  on.length === ct.length && on.every((o, i) => near(o, ct[i], 0.002)),
  on.map((o) => o.toFixed(3)).join(' '),
)

console.log(`\n${ok}/${ok + fail} bestanden`)
if (fail) process.exit(1)
