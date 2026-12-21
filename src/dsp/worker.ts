/**
 * Hintergrund-Rechner für teure Audio-Aufgaben (Autotune, Tempo strecken, Lautheit),
 * damit die Oberfläche flüssig bleibt.
 */
import { autotune, type Scale } from './autotune'
import { finalizeMaster } from './loudness'
import { timeStretch } from './stretch'

export type DspRequest =
  | { type: 'autotune'; id: number; samples: Float32Array; sr: number; scale: Scale; strength: 'soft' | 'hard' }
  | { type: 'stretch'; id: number; channels: Float32Array[]; sr: number; rate: number }
  | { type: 'master'; id: number; channels: Float32Array[]; sr: number; target: number | null }

export type DspResponse =
  | { type: 'samples'; id: number; channels: Float32Array[]; info?: Record<string, number> }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as {
  postMessage(m: DspResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<DspRequest>) => void) | null
}

scope.onmessage = (e) => {
  const m = e.data
  try {
    if (m.type === 'autotune') {
      const out = autotune(m.samples, m.sr, m.scale, m.strength)
      scope.postMessage({ type: 'samples', id: m.id, channels: [out] }, [out.buffer])
    } else if (m.type === 'stretch') {
      const out = timeStretch(m.channels, m.sr, m.rate).map((c) => Float32Array.from(c))
      scope.postMessage({ type: 'samples', id: m.id, channels: out }, out.map((c) => c.buffer))
    } else if (m.type === 'master') {
      const r = finalizeMaster(m.channels, m.sr, m.target)
      scope.postMessage(
        { type: 'samples', id: m.id, channels: r.channels, info: r.info },
        r.channels.map((c) => c.buffer),
      )
    }
  } catch (err) {
    scope.postMessage({ type: 'error', id: m.id, message: (err as Error).message || String(err) })
  }
}
