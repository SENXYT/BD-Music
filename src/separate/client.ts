/** Brücke zum Trennungs-Worker */
import { SEP_RATE } from './spleeter'
import type { SepRequest, SepResponse } from './worker'
import type { SepModels } from './models'

let worker: Worker | null = null
let ready: Promise<void> | null = null
let seq = 0
type Job = { resolve: (r: { left: Float32Array; right: Float32Array }) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }
const jobs = new Map<number, Job>()
let readyWait: { resolve: () => void; reject: (e: Error) => void } | null = null

function reset(err: Error) {
  jobs.forEach((j) => j.reject(err))
  jobs.clear()
  readyWait?.reject(err)
  readyWait = null
  worker?.terminate()
  worker = null
  ready = null
}

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<SepResponse>) => {
    const m = e.data
    if (m.type === 'ready') {
      readyWait?.resolve()
      readyWait = null
      return
    }
    if (m.type === 'error' && m.id === 0) {
      readyWait?.reject(new Error(m.message))
      readyWait = null
      ready = null
      return
    }
    const job = jobs.get(m.id)
    if (!job) return
    if (m.type === 'progress') return job.onProgress?.(m.p)
    jobs.delete(m.id)
    if (m.type === 'done') job.resolve({ left: m.left, right: m.right })
    else if (m.type === 'error') job.reject(new Error(m.message))
  }
  worker.onerror = (e) => reset(new Error(`Trennung abgestürzt: ${e.message || 'zu wenig Speicher?'}`))
  return worker
}

/** Modell in den Worker laden (einmal pro App-Start) */
export function prepareModels(load: () => Promise<SepModels>): Promise<void> {
  if (ready) return ready
  ready = (async () => {
    const m = await load()
    const w = getWorker()
    await new Promise<void>((resolve, reject) => {
      readyWait = { resolve, reject }
      const req: SepRequest = { type: 'models', vocals: m.vocals, accompaniment: m.accompaniment }
      w.postMessage(req, [m.vocals, m.accompaniment])
    })
  })()
  ready.catch(() => {
    ready = null
  })
  return ready
}

/** Auf 44,1 kHz Stereo bringen (Spleeter erwartet das) */
async function toSepRate(buffer: AudioBuffer): Promise<[Float32Array, Float32Array]> {
  if (buffer.sampleRate === SEP_RATE && buffer.numberOfChannels === 2) {
    return [buffer.getChannelData(0).slice(), buffer.getChannelData(1).slice()]
  }
  const len = Math.max(1, Math.ceil(buffer.duration * SEP_RATE))
  const off = new OfflineAudioContext(2, len, SEP_RATE)
  const src = off.createBufferSource()
  src.buffer = buffer
  src.connect(off.destination)
  src.start()
  const r = await off.startRendering()
  return [r.getChannelData(0).slice(), r.getChannelData(1).slice()]
}

/** Stimme aus dem Beat entfernen. Liefert die Kanäle des Instrumentals (44,1 kHz, Stereo). */
export async function separateBuffer(
  buffer: AudioBuffer,
  onProgress?: (p: number) => void,
): Promise<{ channels: [Float32Array, Float32Array]; sampleRate: number }> {
  if (!ready) throw new Error('Modell nicht geladen.')
  await ready
  const [left, right] = await toSepRate(buffer)
  const id = ++seq
  const res = await new Promise<{ left: Float32Array; right: Float32Array }>((resolve, reject) => {
    jobs.set(id, { resolve, reject, onProgress })
    const req: SepRequest = { type: 'run', id, left, right }
    getWorker().postMessage(req, [left.buffer, right.buffer])
  })
  return { channels: [res.left, res.right], sampleRate: SEP_RATE }
}
