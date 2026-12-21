/**
 * Prüfstand Vocal-Trennung (Spleeter-Ablauf in TypeScript mit onnxruntime-web in Node).
 *   SEP_DIR=<Ordner mit sherpa-onnx-spleeter-2stems-fp16/, beat.f32, speech.f32> npx tsx scripts/eval-separate.ts
 * beat.f32 / speech.f32: rohe Float32-Stereo-Daten 44,1 kHz (z.B. per ffmpeg -f f32le).
 * Prüft: Rekonstruktion ohne Maske, SI-SDR Instrumental vs. Beat vor/nach der Trennung, Laufzeit.
 */
import { readFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web'
import { removeVocals, SEP_BINS, SEP_FRAMES } from '../src/separate/spleeter'

const dir = process.env.SEP_DIR ?? '.'
let pass = 0
let fail = 0
function check(name: string, ok: boolean, info: string) {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${info}`)
  ok ? pass++ : fail++
}
function readStereo(f: string): [Float32Array, Float32Array] {
  const b = readFileSync(f)
  const all = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
  const n = all.length / 2
  const l = new Float32Array(n)
  const r = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    l[i] = all[2 * i]
    r[i] = all[2 * i + 1]
  }
  return [l, r]
}
function sisdr(est: Float32Array[], ref: Float32Array[]) {
  let er = 0
  let rr = 0
  for (let c = 0; c < 2; c++) for (let i = 0; i < ref[c].length; i++) {
    er += est[c][i] * ref[c][i]
    rr += ref[c][i] * ref[c][i]
  }
  const a = er / rr
  let s = 0
  let e = 0
  for (let c = 0; c < 2; c++) for (let i = 0; i < ref[c].length; i++) {
    const t = a * ref[c][i]
    s += t * t
    e += (est[c][i] - t) ** 2
  }
  return 10 * Math.log10(s / e)
}

async function main() {
  ort.env.wasm.numThreads = 1
  const [bl, br] = readStereo(`${dir}/beat.f32`)
  const [sl, sr] = readStereo(`${dir}/speech.f32`)
  const n = Math.min(bl.length, sl.length, 44100 * 30)
  let eb = 0
  let es = 0
  for (let i = 0; i < n; i++) {
    eb += bl[i] ** 2 + br[i] ** 2
    es += sl[i] ** 2 + sr[i] ** 2
  }
  const k = Math.sqrt(eb / es) * 0.7
  const ml = new Float32Array(n)
  const mr = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    ml[i] = bl[i] + sl[i] * k
    mr[i] = br[i] + sr[i] * k
  }
  const beat = [bl.subarray(0, n), br.subarray(0, n)]

  // 1. Rekonstruktion: Maske 0 → Ausgabe = Eingabe
  const zero = await removeVocals(ml, mr, async (x) => ({ vocals: new Float32Array(x.length), accompaniment: x }))
  let err = 0
  for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(zero.left[i] - ml[i]), Math.abs(zero.right[i] - mr[i]))
  check('Rekonstruktion ohne Maske', err < 1e-4, `max. Fehler ${err.toExponential(2)}`)

  // 2. Echte Netze
  const opts = { executionProviders: ['wasm'] }
  const v = await ort.InferenceSession.create(`${dir}/sherpa-onnx-spleeter-2stems-fp16/vocals.fp16.onnx`, opts)
  const a = await ort.InferenceSession.create(`${dir}/sherpa-onnx-spleeter-2stems-fp16/accompaniment.fp16.onnx`, opts)
  const run1 = async (s: ort.InferenceSession, input: Float32Array) => {
    const out = await s.run({ x: new ort.Tensor('float32', input, [2, 1, SEP_FRAMES, SEP_BINS]) })
    return (out.y.data as Float32Array).slice()
  }
  const t0 = performance.now()
  const res = await removeVocals(ml, mr, async (x) => ({ vocals: await run1(v, x), accompaniment: await run1(a, x) }))
  const ms = performance.now() - t0
  const before = sisdr([ml, mr], beat)
  const after = sisdr([res.left, res.right], beat)
  check('Stimme entfernt (SI-SDR besser um ≥ 5 dB)', after - before >= 5, `vorher ${before.toFixed(1)} dB → nachher ${after.toFixed(1)} dB`)
  check('Laufzeit', true, `${(ms / 1000).toFixed(1)} s für ${(n / 44100).toFixed(0)} s Audio (WASM, 1 Thread)`)
  console.log(`\n${pass}/${pass + fail} bestanden`)
  if (fail) process.exit(1)
}
void main()
