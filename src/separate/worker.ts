/**
 * Worker für die Vocal-Trennung: ONNX Runtime (WebAssembly, 1 Thread) + Spleeter-Ablauf.
 * Die Modelle bleiben nach dem ersten Mal geladen (schneller beim nächsten Beat).
 */
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { removeVocals, SEP_BINS, SEP_FRAMES } from './spleeter'

export type SepRequest =
  | { type: 'models'; vocals: ArrayBuffer; accompaniment: ArrayBuffer }
  | { type: 'run'; id: number; left: Float32Array; right: Float32Array }

export type SepResponse =
  | { type: 'ready' }
  | { type: 'progress'; id: number; p: number }
  | { type: 'done'; id: number; left: Float32Array; right: Float32Array; ms: number }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as {
  postMessage(m: SepResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<SepRequest>) => void) | null
}

ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false
ort.env.wasm.wasmPaths = { wasm: wasmUrl }

let sessions: Promise<{ v: ort.InferenceSession; a: ort.InferenceSession }> | null = null

async function runOne(s: ort.InferenceSession, input: Float32Array): Promise<Float32Array> {
  const x = new ort.Tensor('float32', input, [2, 1, SEP_FRAMES, SEP_BINS])
  const out = await s.run({ [s.inputNames[0]]: x })
  const y = out[s.outputNames[0]]
  const data = (await y.getData()) as Float32Array
  const copy = data.slice()
  y.dispose()
  return copy
}

scope.onmessage = async (e) => {
  const m = e.data
  if (m.type === 'models') {
    const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
    sessions = Promise.all([
      ort.InferenceSession.create(new Uint8Array(m.vocals), opts),
      ort.InferenceSession.create(new Uint8Array(m.accompaniment), opts),
    ]).then(([v, a]) => ({ v, a }))
    try {
      await sessions
      scope.postMessage({ type: 'ready' })
    } catch (err) {
      sessions = null
      scope.postMessage({ type: 'error', id: 0, message: `Modell lässt sich nicht laden: ${(err as Error).message}` })
    }
    return
  }
  try {
    if (!sessions) throw new Error('Modell nicht geladen')
    const { v, a } = await sessions
    const t0 = performance.now()
    const res = await removeVocals(
      m.left,
      m.right,
      async (input) => ({ vocals: await runOne(v, input), accompaniment: await runOne(a, input) }),
      (p) => scope.postMessage({ type: 'progress', id: m.id, p }),
    )
    scope.postMessage({ type: 'done', id: m.id, left: res.left, right: res.right, ms: performance.now() - t0 }, [
      res.left.buffer,
      res.right.buffer,
    ])
  } catch (err) {
    scope.postMessage({ type: 'error', id: m.id, message: (err as Error).message || String(err) })
  }
}
