/** Brücke zum DSP-Worker (Autotune, Tempo, Master). Jede Aufgabe bekommt eine Nummer. */
import type { Scale } from './autotune'
import type { MasterInfo } from './loudness'
import type { DspRequest, DspResponse } from './worker'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (r: { channels: Float32Array[]; info?: Record<string, number> }) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<DspResponse>) => {
    const m = e.data
    const job = pending.get(m.id)
    if (!job) return
    pending.delete(m.id)
    if (m.type === 'samples') job.resolve({ channels: m.channels, info: m.info })
    else job.reject(new Error(m.message))
  }
  worker.onerror = (e) => {
    const err = new Error(`Audio-Rechnung abgestürzt: ${e.message || 'unbekannter Fehler'} (zu wenig Speicher?)`)
    pending.forEach((j) => j.reject(err))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

type Req = DspRequest extends infer R ? (R extends DspRequest ? Omit<R, 'id'> : never) : never

function run(req: Req, transfer: Transferable[]) {
  const id = ++seq
  return new Promise<{ channels: Float32Array[]; info?: Record<string, number> }>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    getWorker().postMessage({ ...req, id }, transfer)
  })
}

/** Autotune auf Mono-Samples (Kopie wird übergeben, das Original bleibt) */
export async function autotuneSamples(samples: Float32Array, sr: number, scale: Scale, strength: 'soft' | 'hard') {
  const copy = Float32Array.from(samples)
  const r = await run({ type: 'autotune', samples: copy, sr, scale, strength }, [copy.buffer])
  return r.channels[0]
}

/** Ausschnitt [from, to) eines Buffers mit `rate` strecken → neuer AudioBuffer */
export async function stretchBuffer(ctx: BaseAudioContext, buffer: AudioBuffer, from: number, to: number, rate: number) {
  const sr = buffer.sampleRate
  const i0 = Math.max(0, Math.floor(from * sr))
  const i1 = Math.min(buffer.length, Math.ceil(to * sr))
  const chans: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c).slice(i0, i1))
  const r = await run({ type: 'stretch', channels: chans, sr, rate }, chans.map((c) => c.buffer))
  const out = ctx.createBuffer(r.channels.length, Math.max(1, r.channels[0].length), sr)
  r.channels.forEach((c, i) => out.getChannelData(i).set(c))
  return { buffer: out, origin: i0 / sr }
}

/** Fertigen Mix auf Ziel-Lautheit bringen (Kanäle werden übergeben und kommen bearbeitet zurück) */
export async function masterChannels(channels: Float32Array[], sr: number, target: number | null) {
  const r = await run({ type: 'master', channels, sr, target }, channels.map((c) => c.buffer))
  return { channels: r.channels, info: r.info as unknown as MasterInfo }
}
