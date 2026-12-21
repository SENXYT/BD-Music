/**
 * Export-Worker: fertige Kanäle als WAV oder MP3 kodieren (MP3 mit LAME als WebAssembly).
 */
import { createMp3Encoder } from 'wasm-media-encoders'
import { encodeWavChannels } from './wav'

export type EncodeRequest = {
  id: number
  channels: Float32Array[]
  sampleRate: number
  format: 'wav' | 'mp3'
  /** MP3: kbit/s */
  bitrate?: 128 | 192 | 256 | 320
}
export type EncodeResponse =
  | { type: 'progress'; id: number; p: number }
  | { type: 'done'; id: number; data: Uint8Array }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as {
  postMessage(m: EncodeResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<EncodeRequest>) => void) | null
}

async function mp3(req: EncodeRequest): Promise<Uint8Array> {
  const enc = await createMp3Encoder()
  const ch = Math.min(2, req.channels.length) as 1 | 2
  enc.configure({ sampleRate: req.sampleRate as 44100, channels: ch, bitrate: req.bitrate ?? 256 })
  const n = req.channels[0].length
  const parts: Uint8Array[] = []
  let total = 0
  const block = 1152 * 64
  let last = 0
  for (let o = 0; o < n; o += block) {
    const data = enc.encode(req.channels.slice(0, ch).map((c) => c.subarray(o, Math.min(n, o + block))))
    if (data.length) {
      parts.push(data.slice())
      total += data.length
    }
    const p = Math.min(1, (o + block) / n)
    if (p - last > 0.02) {
      last = p
      scope.postMessage({ type: 'progress', id: req.id, p })
    }
  }
  const tail = enc.finalize()
  parts.push(tail.slice())
  total += tail.length
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

scope.onmessage = async (e) => {
  const req = e.data
  try {
    const data = req.format === 'mp3' ? await mp3(req) : encodeWavChannels(req.channels, req.sampleRate, 16)
    scope.postMessage({ type: 'done', id: req.id, data }, [data.buffer as ArrayBuffer])
  } catch (err) {
    scope.postMessage({ type: 'error', id: req.id, message: (err as Error).message || String(err) })
  }
}
