/**
 * Prüfstand Struktur-Erkennung (Intro/Part/Hook/Bridge/Outro) mit vielen Test-Beats.
 *   python3 scripts/gen_real_beats.py <ordner> 40 1
 *   npx tsx scripts/eval-structure.ts <ordner> [weitere Ordner …]
 *
 * Verglichen wird in Sekunden (unabhängig davon, ob das Tempo halb/doppelt erkannt wurde):
 *  - Grenzen: Treffer, wenn höchstens einen halben Takt daneben
 *  - Arten: Anteil der Zeit mit richtiger Art
 *  - perfekt: gleiche Abschnitte, alle Grenzen getroffen, alle Arten richtig
 * DEBUG=1 zeigt Zwischenwerte, ONLY=<name> prüft nur einen Beat.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ANALYSIS_SR, analyzeFeatures, computeFeatures } from '../src/analysis/analyze'

function readWav(path: string): { x: Float32Array; sr: number } {
  const b = readFileSync(path)
  let off = 12
  let sr = 44100
  let ch = 1
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4)
    const size = b.readUInt32LE(off + 4)
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10)
      sr = b.readUInt32LE(off + 12)
    }
    if (id === 'data') {
      const n = size / 2 / ch
      const x = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        let s = 0
        for (let c = 0; c < ch; c++) s += b.readInt16LE(off + 8 + (i * ch + c) * 2)
        x[i] = s / ch / 32768
      }
      return { x, sr }
    }
    off += 8 + size
  }
  throw new Error('keine Daten')
}

function resample(x: Float32Array, sr: number, to: number): Float32Array {
  if (sr === to) return x
  const ratio = sr / to
  const n = Math.floor(x.length / ratio)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio)
    const b = Math.min(x.length, Math.floor((i + 1) * ratio))
    let s = 0
    for (let j = a; j < b; j++) s += x[j]
    out[i] = s / Math.max(1, b - a)
  }
  return out
}

interface Sec {
  kind: string
  start: number
  end: number
}

const kindAt = (secs: Sec[], t: number) => secs.find((s) => t >= s.start && t < s.end)?.kind ?? '-'
const short = (secs: Sec[], bar: number, t0: number) =>
  secs.map((s) => `${s.kind[0].toUpperCase()}${Math.round((s.start - t0) / bar) + 1}`).join(' ')

;(globalThis as { __ANALYSIS_DEBUG?: boolean }).__ANALYSIS_DEBUG = !!process.env.DEBUG
const dirs = process.argv.slice(2)
let nBeats = 0
let perfect = 0
let hit = 0
let nTrue = 0
let nFound = 0
let correctT = 0
let totalT = 0
let tempoOk = 0
const byContrast: Record<string, { n: number; perfect: number; acc: number }> = {}
const fails: string[] = []

for (const dir of dirs) {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.wav')).sort()) {
    if (process.env.ONLY && !f.includes(process.env.ONLY)) continue
    const truth = JSON.parse(readFileSync(join(dir, f.replace('.wav', '.json')), 'utf8'))
    const { x, sr } = readWav(join(dir, f))
    const y = resample(x, sr, ANALYSIS_SR)
    const r = analyzeFeatures(computeFeatures(y, ANALYSIS_SR))
    const tBar = (60 / truth.bpm) * truth.beatsPerBar
    const rBar = r.beatPeriod * r.beatsPerBar
    const T: Sec[] = truth.sections.map((s: { kind: string; startBar: number; endBar: number }) => ({
      kind: s.kind,
      start: truth.firstDownbeat + (s.startBar - 1) * tBar,
      end: truth.firstDownbeat + (s.endBar - 1) * tBar,
    }))
    const R: Sec[] = r.sections.map((s) => ({
      kind: s.kind,
      start: r.firstDownbeat + (s.startBar - 1) * rBar,
      end: r.firstDownbeat + (s.endBar - 1) * rBar,
    }))
    const endT = T[T.length - 1].end
    // Grenzen (ohne Anfang)
    const tb = T.slice(1).map((s) => s.start)
    const rb = R.slice(1).map((s) => s.start).filter((t) => t < endT - tBar / 2)
    const tol = tBar / 2 + 0.02
    const hits = tb.filter((t) => rb.some((u) => Math.abs(u - t) <= tol)).length
    const falsePos = rb.filter((u) => !tb.some((t) => Math.abs(u - t) <= tol)).length
    // Arten über die Zeit
    let ok = 0
    let tot = 0
    for (let t = T[0].start + 0.05; t < endT; t += 0.1) {
      tot++
      if (kindAt(T, t) === kindAt(R, t)) ok++
    }
    const isPerfect =
      hits === tb.length && falsePos === 0 && T.length === R.filter((s) => s.start < endT - tBar / 2).length &&
      T.every((s) => kindAt(R, (s.start + s.end) / 2) === s.kind)
    const bpmOk = Math.abs(r.bpm - truth.bpm) < 0.6
    nBeats++
    if (bpmOk) tempoOk++
    if (isPerfect) perfect++
    hit += hits
    nTrue += tb.length
    nFound += rb.length
    correctT += ok
    totalT += tot
    const c = (byContrast[truth.contrast ?? '-'] ??= { n: 0, perfect: 0, acc: 0 })
    c.n++
    c.perfect += isPerfect ? 1 : 0
    c.acc += ok / tot
    const line = `${isPerfect ? 'ok' : 'XX'} ${truth.name.padEnd(22)} ${String(truth.bpm).padStart(3)}${bpmOk ? ' ' : `→${r.bpm}`} ${String(
      truth.contrast ?? '',
    ).padEnd(8)} Grenzen ${hits}/${tb.length} +${falsePos}  Arten ${((100 * ok) / tot).toFixed(0).padStart(3)} %`
    console.log(line)
    if (!isPerfect || process.env.ALL) {
      console.log(`     erkannt ${short(R, tBar, truth.firstDownbeat)}`)
      console.log(`     soll    ${short(T, tBar, truth.firstDownbeat)}   ${truth.traits ? JSON.stringify(truth.traits) : ''}`)
      fails.push(truth.name)
    }
  }
}
const pct = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(1)} %`
console.log(`\nBeats: ${nBeats}   Tempo richtig: ${tempoOk}   PERFEKT: ${perfect} (${pct(perfect, nBeats)})`)
console.log(`Grenzen gefunden: ${pct(hit, nTrue)}   Genauigkeit: ${pct(hit, nFound)}   Arten richtig (Zeit): ${pct(correctT, totalT)}`)
for (const [k, v] of Object.entries(byContrast)) console.log(`  Unterschied ${k.padEnd(8)} ${v.n} Beats, perfekt ${v.perfect}, Arten ${(100 * v.acc / v.n).toFixed(1)} %`)
