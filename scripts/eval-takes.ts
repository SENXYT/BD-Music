/**
 * Prüfstand für Takes: npx tsx scripts/eval-takes.ts
 * - Auftakt/Ausklingen (detectBounds) mit künstlicher „Stimme“
 * - Welche Takes zu hören sind (resolveClips): Punch-in, Vorhören, Stumm, Aufnahme-Ausschnitt
 */
import { addTake, detectBounds, emptyRecording, resolveClips, setTakeUsed } from '../src/recording/takes'
import type { Take } from '../src/storage/types'

let ok = 0
let fail = 0
function check(name: string, cond: boolean, info = '') {
  if (cond) ok++
  else fail++
  console.log(`${cond ? 'OK  ' : 'FEHL'} ${name}${info ? '  ' + info : ''}`)
}
const near = (a: number, b: number, tol = 0.03) => Math.abs(a - b) <= tol

// ---- detectBounds
const sr = 48000
function voice(dur: number, spans: [number, number][]) {
  const s = new Float32Array(Math.round(dur * sr))
  for (const [a, b] of spans) for (let i = Math.round(a * sr); i < Math.round(b * sr); i++) s[i] = 0.3 * Math.sin((2 * Math.PI * 200 * i) / sr)
  let x = 1
  for (let i = 0; i < s.length; i++) {
    x = (x * 16807) % 2147483647 // fester Zufall für leises Rauschen
    s[i] += (x / 2147483647 - 0.5) * 0.0005
  }
  return s
}
const beat = 0.6
const B = (spans: [number, number][]) => detectBounds(voice(8, spans), sr, 0, 3, 6, 2 * beat, beat)
let r = B([[3.02, 5.9]])
check('ohne Auftakt: Bereich bleibt', near(r.in, 3) && near(r.out, 6) && !r.pickup, `${r.in.toFixed(2)}–${r.out.toFixed(2)}`)
r = B([[2.55, 2.8], [3.0, 5.9]])
check('Auftakt nach Pause wird mitgenommen', r.pickup && near(r.in, 2.49), `in ${r.in.toFixed(2)}`)
r = B([[0.5, 5.9]])
check('im Vorzähler durchgerappt: kein Auftakt', !r.pickup && near(r.in, 3), `in ${r.in.toFixed(2)}`)
r = B([[3.0, 6.25]])
check('Wort klingt nach dem Ende aus', near(r.out, 6.33), `out ${r.out.toFixed(2)}`)
r = B([[3.0, 7.5]])
check('rappt über das Ende weiter: Ende bleibt', near(r.out, 6), `out ${r.out.toFixed(2)}`)
r = detectBounds(new Float32Array(8 * sr), sr, 0, 3, 6, 1.2, 0.6)
check('Stille: Bereich bleibt', near(r.in, 3) && near(r.out, 6))

// ---- resolveClips
const T = (id: string, inT: number, outT: number, usedAt: number | null, lane: Take['lane'] = 'main'): Take => ({
  id, fileId: 'f' + id, lane, no: 1, createdAt: 0, start: inT - 1, duration: outT - inT + 2, in: inT, out: outT,
  fromBar: 0, toBar: 0, usedAt, peaks: [], peak: 0.5, latency: 0,
})
const spans = (c: { takeId: string; from: number; to: number }[]) => c.map((x) => `${x.takeId}:${x.from}-${x.to}`).sort().join(' ')

let rec = { ...emptyRecording(), takes: [T('a', 10, 30, 1), T('b', 15, 20, 2)] }
check('Punch-in: neuer Take liegt oben', spans(resolveClips(rec)) === 'a:10-15 a:20-30 b:15-20', spans(resolveClips(rec)))
check('Vorhören: alter Take kommt nach oben', spans(resolveClips(rec, { preview: 'a' })) === 'a:10-30')
check('Aufnahme: Bereich der eigenen Spur stumm', spans(resolveClips(rec, { exclude: { lane: 'main', from: 12, to: 25 } })) === 'a:10-12 a:25-30')
check('Aufnahme: andere Spur bleibt hörbar', spans(resolveClips(rec, { exclude: { lane: 'double', from: 12, to: 25 } })) === 'a:10-15 a:20-30 b:15-20')
rec = { ...rec, muted: ['main'] }
check('Spur stumm: nichts zu hören', resolveClips(rec).length === 0)
check('Spur stumm, aber Vorhören geht', spans(resolveClips(rec, { preview: 'b' })) === 'b:15-20')

rec = addTake({ ...emptyRecording(), takes: [T('a', 10, 20, 1), T('c', 0, 50, 1, 'double')] }, T('n', 9, 21, Date.now()))
check('neuer Take verdeckt alten ganz: alter abgewählt', rec.takes.find((t) => t.id === 'a')!.usedAt === null)
check('andere Spur bleibt gewählt', rec.takes.find((t) => t.id === 'c')!.usedAt !== null)
rec = setTakeUsed(rec, 'a', true)
check('alten wieder wählen: liegt oben', spans(resolveClips(rec).filter((c) => c.lane === 'main')) === 'a:10-20 n:20-21 n:9-10')

console.log(`\n${ok}/${ok + fail} richtig`)
if (fail) process.exit(1)
