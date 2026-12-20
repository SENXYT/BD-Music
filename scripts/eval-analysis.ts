/**
 * Prüft die Beat-Analyse gegen synthetische Test-Beats mit bekannter Wahrheit.
 *   python3 scripts/gen_test_beats.py <ordner>
 *   npx tsx scripts/eval-analysis.ts <ordner>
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

const dir = process.argv[2]
;(globalThis as { __ANALYSIS_DEBUG?: boolean }).__ANALYSIS_DEBUG = !!process.env.DEBUG
let pass = 0
let total = 0
for (const f of readdirSync(dir).filter((n) => n.endsWith('.wav')).sort()) {
  const truth = JSON.parse(readFileSync(join(dir, f.replace('.wav', '.json')), 'utf8'))
  const { x, sr } = readWav(join(dir, f))
  // CUT=<Sekunden>: Anfang abschneiden (wie ein Zuschnitt mitten im Takt); Struktur wird dann nicht geprüft
  const cut = Number(process.env.CUT ?? 0)
  if (cut > 0) {
    const bar = (60 / truth.bpm) * truth.beatsPerBar
    let fd = truth.firstDownbeat - cut
    while (fd < -0.06) fd += bar
    truth.firstDownbeat = Math.round(fd * 1000) / 1000
  }
  const y = resample(x.subarray(Math.round(cut * sr)), sr, ANALYSIS_SR)
  const t0 = performance.now()
  const feat = computeFeatures(y, ANALYSIS_SR)
  const r = analyzeFeatures(feat)
  const ms = performance.now() - t0
  const bpmOk = Math.abs(r.bpm - truth.bpm) < 0.5
  const bpmOctave = Math.abs(r.bpm * 2 - truth.bpm) < 1 || Math.abs(r.bpm / 2 - truth.bpm) < 0.5
  const dbErr = r.firstDownbeat - truth.firstDownbeat
  const dbOk = Math.abs(dbErr) < 0.05
  const keyOk = r.key.label === truth.key
  const meterOk = r.beatsPerBar === truth.beatsPerBar
  const barsOk = Math.abs(r.barCount - truth.barCount) <= 1
  const secT = truth.sections.map((s: any) => `${s.kind[0].toUpperCase()}${s.startBar}`).join(' ')
  const secR = r.sections.map((s) => `${s.kind[0].toUpperCase()}${s.startBar}`).join(' ')
  const entryOk = r.entryBar === truth.entryBar
  const checks = cut > 0 ? [bpmOk, dbOk, keyOk, meterOk] : [bpmOk, dbOk, keyOk, meterOk, barsOk, entryOk, secT === secR]
  total += checks.length
  pass += checks.filter(Boolean).length
  const mark = (ok: boolean) => (ok ? 'ok ' : 'XX ')
  console.log(`\n${truth.name}  (${(ms / 1000).toFixed(2)} s)`)
  console.log(`  ${mark(bpmOk)}BPM ${r.bpm} (soll ${truth.bpm})${!bpmOk && bpmOctave ? ' [Oktave]' : ''}  conf ${r.confidence.tempo.toFixed(2)}`)
  console.log(`  ${mark(dbOk)}Takt 1 ${r.firstDownbeat.toFixed(3)} s (soll ${truth.firstDownbeat}, Fehler ${(dbErr * 1000).toFixed(0)} ms)  conf ${r.confidence.downbeat.toFixed(2)}`)
  console.log(`  ${mark(keyOk)}Tonart ${r.key.label} (soll ${truth.key})  conf ${r.key.confidence.toFixed(2)}`)
  console.log(`  ${mark(meterOk)}Taktart ${r.beatsPerBar}/4   ${mark(barsOk)}Takte ${r.barCount} (soll ${truth.barCount})   ${mark(entryOk)}Einstieg T.${r.entryBar} (soll ${truth.entryBar})`)
  console.log(`  ${mark(secT === secR)}Struktur ${secR}\n      soll ${secT}`)
}
console.log(`\nGesamt: ${pass}/${total} Prüfungen bestanden`)
