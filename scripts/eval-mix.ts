/**
 * Prüfstand Phase 5/6: Lautheit (LUFS), Limiter, Autotune, Tempo-Strecken und die
 * eigenen Effekte aus dem AudioWorklet (Kompressor, De-Esser, Limiter).
 *   npx tsx scripts/eval-mix.ts
 */
import { autotune, detectPitch, nearestNote, type Scale } from '../src/dsp/autotune'
import { finalizeMaster, integratedLoudness, peakOf } from '../src/dsp/loudness'
import { timeStretch } from '../src/dsp/stretch'
import { MIX_WORKLET } from '../src/mix/worklet'

const SR = 48000
let pass = 0
let fail = 0
function check(name: string, ok: boolean, info: string) {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'OK  ' : 'FEHL'} ${name.padEnd(44)} ${info}`)
}
const db = (x: number) => 20 * Math.log10(x + 1e-12)
let seed = 1
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2147483648 - 1
}
function rms(x: Float32Array, a = 0, b = x.length) {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}

// ---------- Lautheit
{
  const n = SR * 5
  const A = Math.pow(10, -23 / 20)
  const l = new Float32Array(n)
  for (let i = 0; i < n; i++) l[i] = A * Math.sin((2 * Math.PI * 1000 * i) / SR)
  const L = integratedLoudness([l, Float32Array.from(l)], SR)
  check('LUFS: 1 kHz Sinus -23 dBFS stereo', Math.abs(L + 23) < 0.1, `${L.toFixed(2)} LUFS (soll -23,0)`)
  const L44 = integratedLoudness([l.subarray(0, 44100 * 4), l.subarray(0, 44100 * 4)], 44100)
  check('LUFS: andere Abtastrate (44,1 kHz)', Math.abs(L44 + 23) < 0.2, `${L44.toFixed(2)} LUFS`)
}

// Musik-ähnliches Testsignal: Kick + Rauschen mit Hüllkurve
function fakeSong(seconds: number, level: number): Float32Array[] {
  const n = SR * seconds
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const beat = SR / 2
  for (let i = 0; i < n; i++) {
    const t = (i % beat) / SR
    const kick = Math.sin(2 * Math.PI * (55 + 120 * Math.exp(-t * 30)) * t) * Math.exp(-t * 8)
    const hat = rnd() * Math.exp(-((i % (beat / 2)) / SR) * 60) * 0.3
    const pad = Math.sin((2 * Math.PI * 220 * i) / SR) * 0.15
    L[i] = level * (kick + hat + pad)
    R[i] = level * (kick * 0.95 + hat * 0.8 + pad)
  }
  return [L, R]
}

// ---------- Master: Ziel-Lautheit + Limiter
for (const target of [-14, -10]) {
  const song = fakeSong(12, 0.3)
  const r = finalizeMaster(song, SR, target)
  const pk = db(peakOf(r.channels))
  check(`Master auf ${target} LUFS`, Math.abs(r.info.lufs - target) < 0.6, `${r.info.lufs.toFixed(2)} LUFS, Gain ${r.info.gainDb.toFixed(1)} dB`)
  check(`Master ${target}: Spitze <= -1 dBFS`, pk <= -0.99, `${pk.toFixed(2)} dBFS, Limiter ${r.info.limiterDb.toFixed(1)} dB`)
}
{
  const song = fakeSong(6, 1.4)
  const r = finalizeMaster(song, SR, null)
  const pk = db(peakOf(r.channels))
  check('Master AUS: nur Schutz vor Übersteuern', pk <= -0.29 && Math.abs(r.info.gainDb) < 0.01, `${pk.toFixed(2)} dBFS`)
}

// ---------- Autotune
function voice(segments: { f: number; dur: number; vib?: number }[], noiseDur: number) {
  const parts: number[] = []
  let phase = 0
  for (const s of segments) {
    const n = Math.round(s.dur * SR)
    for (let i = 0; i < n; i++) {
      const t = i / SR
      const f = s.f * Math.pow(2, ((s.vib ?? 0) * Math.sin(2 * Math.PI * 5.5 * t)) / 1200)
      phase += (2 * Math.PI * f) / SR
      let v = 0
      for (let k = 1; k <= 12; k++) v += Math.sin(k * phase) / k
      const env = Math.min(1, i / (0.02 * SR), (n - i) / (0.02 * SR))
      parts.push(0.25 * v * env)
    }
    for (let i = 0; i < 0.08 * SR; i++) parts.push(0)
  }
  for (let i = 0; i < noiseDur * SR; i++) parts.push(rnd() * 0.15)
  return Float32Array.from(parts)
}
const cents = (f: number, sc: Scale) => {
  const m = 69 + 12 * Math.log2(f / 440)
  return (m - nearestNote(m, sc)) * 100
}
{
  const sc: Scale = { tonic: 9, mode: 'minor' } // A-Moll
  // A3 +40 Cent, C4 −35 Cent, E4 mit Vibrato ±25 Cent und +30 Cent daneben
  const A = 220 * Math.pow(2, 40 / 1200)
  const C = 261.63 * Math.pow(2, -35 / 1200)
  const E = 329.63 * Math.pow(2, 30 / 1200)
  const x = voice([{ f: A, dur: 0.7 }, { f: C, dur: 0.7 }, { f: E, dur: 0.9, vib: 25 }], 0.3)
  const before = detectPitch(x, SR)
  const voicedBefore = Array.from(before.f0).filter((v) => v > 0)
  const devBefore = voicedBefore.map((f) => Math.abs(cents(f, sc)))
  const med = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]
  check('Tonhöhe erkannt (vorher)', voicedBefore.length > 150 && med(devBefore) > 25, `${voicedBefore.length} Punkte, Abweichung ${med(devBefore).toFixed(0)} Cent`)

  const t0 = performance.now()
  const hard = autotune(x, SR, sc, 'hard')
  const ms = performance.now() - t0
  const after = detectPitch(hard, SR)
  const vAfter = Array.from(after.f0).filter((v) => v > 0)
  const devHard = vAfter.map((f) => Math.abs(cents(f, sc)))
  check('Autotune HART trifft die Töne', med(devHard) < 6, `Abweichung ${med(devHard).toFixed(1)} Cent (${ms.toFixed(0)} ms für ${(x.length / SR).toFixed(1)} s)`)
  const noiseA = x.length - Math.round(0.3 * SR)
  const nr = rms(hard, noiseA) / rms(x, noiseA)
  check('Autotune: Rauschen (S-Laute) bleibt', nr > 0.85 && nr < 1.15, `Pegel ${db(nr).toFixed(2)} dB`)
  const lv = rms(hard, 0, noiseA) / rms(x, 0, noiseA)
  check('Autotune: Lautstärke bleibt gleich', lv > 0.85 && lv < 1.15, `${db(lv).toFixed(2)} dB`)

  const soft = autotune(x, SR, sc, 'soft')
  const s = detectPitch(soft, SR)
  // Vibrato-Teil (3. Ton) ab ~1,7 s
  const iVib = Math.round((1.75 * SR) / s.hop)
  const jVib = Math.round((2.3 * SR) / s.hop)
  const vib = Array.from(s.f0.subarray(iVib, jVib)).filter((v) => v > 0).map((f) => cents(f, sc))
  const mean = vib.reduce((a, b) => a + b, 0) / Math.max(1, vib.length)
  const sd = Math.sqrt(vib.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, vib.length))
  check('Autotune SANFT lässt Vibrato drin', sd > 8 && Math.abs(mean) < 15, `Vibrato ±${sd.toFixed(0)} Cent, Mitte ${mean.toFixed(0)} Cent`)
  const okNum = hard.every((v) => isFinite(v)) && soft.every((v) => isFinite(v))
  check('Autotune: keine kaputten Werte', okNum, '')
}

// ---------- Tempo strecken
{
  const n = SR * 4
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR)
  for (const rate of [0.8, 1.1]) {
    const t0 = performance.now()
    const [y] = timeStretch([x], SR, rate)
    const ms = performance.now() - t0
    const want = Math.ceil(n / rate)
    // Tonhöhe über Nulldurchgänge im mittleren Teil
    let zc = 0
    const a = Math.round(y.length * 0.25)
    const b = Math.round(y.length * 0.75)
    for (let i = a + 1; i < b; i++) if (y[i - 1] < 0 && y[i] >= 0) zc++
    const f = zc / ((b - a) / SR)
    check(`Tempo ${Math.round(rate * 100)} %: Länge + Tonhöhe`, y.length === want && Math.abs(f - 440) < 3, `${(y.length / SR).toFixed(2)} s, ${f.toFixed(1)} Hz, ${ms.toFixed(0)} ms`)
    const lv = rms(y, a, b) / 0.3536
    check(`Tempo ${Math.round(rate * 100)} %: Pegel`, lv > 0.85 && lv < 1.15, `${db(lv).toFixed(2)} dB`)
  }
}

// ---------- Worklet-Effekte (in Node nachgebaut)
type Proc = { process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean }
const procs: Record<string, { new (): Proc; parameterDescriptors: { name: string; defaultValue: number }[] }> = {}
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', MIX_WORKLET)(
  class {
    port = { postMessage() {}, onmessage: null }
  },
  (name: string, cls: never) => (procs[name] = cls),
  SR,
)
function runProc(name: string, input: Float32Array, params: Record<string, number>) {
  const P = procs[name]
  const proc = new P()
  const pv: Record<string, Float32Array> = {}
  for (const d of P.parameterDescriptors) pv[d.name] = new Float32Array([params[d.name] ?? d.defaultValue])
  const out = new Float32Array(input.length)
  for (let o = 0; o + 128 <= input.length; o += 128) {
    const oi = [new Float32Array(128)]
    proc.process([[input.subarray(o, o + 128)]], [oi], pv)
    out.set(oi[0], o)
  }
  return out
}
{
  const n = SR * 2
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = 0.7 * Math.sin((2 * Math.PI * 300 * i) / SR)
  const y = runProc('ss-comp', x, { threshold: -20, ratio: 4, attack: 0.005, release: 0.1, knee: 0, makeup: 0 })
  const pk = db(peakOf([y.subarray(SR)]))
  const want = -20 + (db(0.7) + 20) / 4
  check('Kompressor: Pegel nach Kennlinie', Math.abs(pk - want) < 1, `${pk.toFixed(1)} dB (soll ${want.toFixed(1)})`)
  const y2 = runProc('ss-comp', x, { threshold: 0, ratio: 1, makeup: 0 })
  check('Kompressor aus: unverändert', Math.abs(db(rms(y2) / rms(x))) < 0.01, '')

  // Vokal (tiefer Ton) mit S-Lauten (helles Rauschen) dazwischen
  const v = new Float32Array(n)
  let hp = 0
  let prev = 0
  const sIdx: [number, number] = [Math.round(0.8 * SR), Math.round(1.1 * SR)]
  for (let i = 0; i < n; i++) {
    const inS = i >= sIdx[0] && i < sIdx[1]
    let s = (inS ? 0.15 : 1) * (0.3 * Math.sin((2 * Math.PI * 220 * i) / SR) + 0.1 * Math.sin((2 * Math.PI * 660 * i) / SR))
    if (inS) {
      const r = rnd()
      hp = 0.9 * (hp + r - prev) // grober Hochpass → helles Rauschen
      prev = r
      s += 0.35 * hp
    }
    v[i] = s
  }
  const d = runProc('ss-deess', v, { amount: 0.6, freq: 6000 })
  const sRed = db(rms(d, sIdx[0] + 2000, sIdx[1]) / rms(v, sIdx[0] + 2000, sIdx[1]))
  const vowel = db(rms(d, Math.round(0.2 * SR), Math.round(0.7 * SR)) / rms(v, Math.round(0.2 * SR), Math.round(0.7 * SR)))
  check('De-Esser: S-Laute leiser', sRed < -3, `${sRed.toFixed(1)} dB`)
  check('De-Esser: Vokale unverändert', Math.abs(vowel) < 0.3, `${vowel.toFixed(2)} dB`)
  const d0 = runProc('ss-deess', v, { amount: 0 })
  check('De-Esser aus: Pegel gleich', Math.abs(db(rms(d0) / rms(v))) < 0.1, `${db(rms(d0) / rms(v)).toFixed(2)} dB`)

  const loud = new Float32Array(n)
  for (let i = 0; i < n; i++) loud[i] = 2 * Math.sin((2 * Math.PI * 100 * i) / SR)
  const l = runProc('ss-limit', loud, { ceiling: -1, release: 0.08 })
  check('Limiter (Wiedergabe): keine Übersteuerung', db(peakOf([l])) <= -0.99, `${db(peakOf([l])).toFixed(2)} dBFS`)
}

console.log(`\n${pass}/${pass + fail} bestanden`)
process.exit(fail ? 1 : 0)
