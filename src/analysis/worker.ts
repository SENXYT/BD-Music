/**
 * Web Worker für die Beat-Analyse: die Rechnung läuft im Hintergrund,
 * die Oberfläche bleibt flüssig.
 *
 * Nachrichten:
 *  - analyze:   Merkmale berechnen (teuer), zwischenspeichern, auswerten
 *  - reanalyze: nur auswerten mit neuen Korrekturen (schnell, nutzt Zwischenspeicher)
 */
import { analyzeFeatures, computeFeatures, type AnalysisOverrides, type Features } from './analyze'

export type WorkerRequest =
  | { type: 'analyze'; id: number; key: string; samples: Float32Array; sr: number; overrides: AnalysisOverrides }
  | { type: 'reanalyze'; id: number; key: string; overrides: AnalysisOverrides }

export type WorkerResponse =
  | { type: 'progress'; id: number; p: number }
  | { type: 'result'; id: number; result: ReturnType<typeof analyzeFeatures> }
  | { type: 'nocache'; id: number }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as {
  postMessage(m: WorkerResponse): void
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null
}

let cache: { key: string; features: Features } | null = null

scope.onmessage = (e) => {
  const msg = e.data
  try {
    if (msg.type === 'analyze') {
      let last = 0
      const features = computeFeatures(msg.samples, msg.sr, (p) => {
        if (p - last >= 0.02 || p >= 1) {
          last = p
          scope.postMessage({ type: 'progress', id: msg.id, p })
        }
      })
      cache = { key: msg.key, features }
      scope.postMessage({ type: 'result', id: msg.id, result: analyzeFeatures(features, msg.overrides) })
    } else if (msg.type === 'reanalyze') {
      if (!cache || cache.key !== msg.key) {
        scope.postMessage({ type: 'nocache', id: msg.id })
        return
      }
      scope.postMessage({ type: 'result', id: msg.id, result: analyzeFeatures(cache.features, msg.overrides) })
    }
  } catch (err) {
    scope.postMessage({ type: 'error', id: msg.id, message: (err as Error).message || String(err) })
  }
}
