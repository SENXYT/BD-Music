/** Brücke zum Export-Worker */
import type { EncodeRequest, EncodeResponse } from './worker'

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (d: Uint8Array) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }>()

function getWorker() {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<EncodeResponse>) => {
    const m = e.data
    const job = pending.get(m.id)
    if (!job) return
    if (m.type === 'progress') return job.onProgress?.(m.p)
    pending.delete(m.id)
    if (m.type === 'done') job.resolve(m.data)
    else job.reject(new Error(m.message))
  }
  worker.onerror = (e) => {
    const err = new Error(`Kodieren abgestürzt: ${e.message || 'unbekannter Fehler'}`)
    pending.forEach((j) => j.reject(err))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

/** Kanäle als WAV/MP3 kodieren. Die Kanäle werden an den Worker übergeben (danach nicht mehr benutzen). */
export function encodeAudio(
  channels: Float32Array[],
  sampleRate: number,
  format: 'wav' | 'mp3',
  onProgress?: (p: number) => void,
  bitrate: EncodeRequest['bitrate'] = 256,
): Promise<Blob> {
  const id = ++seq
  return new Promise<Uint8Array>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    const req: EncodeRequest = { id, channels, sampleRate, format, bitrate }
    getWorker().postMessage(req, channels.map((c) => c.buffer))
  }).then((d) => new Blob([d as BlobPart], { type: format === 'mp3' ? 'audio/mpeg' : 'audio/wav' }))
}
