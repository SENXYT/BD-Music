/**
 * Brücke zwischen App und Analyse-Worker.
 * Schneidet den Zuschnitt aus, macht Mono 22050 Hz daraus und lässt den Worker rechnen.
 */
import type { AnalysisOverrides, BeatAnalysis } from '../storage/types'
import type { RawAnalysis } from './analyze'
import type { WorkerRequest, WorkerResponse } from './worker'
import { STRUCTURE_VERSION } from './flow'

const SR = 22050

export interface AnalysisJob {
  fileId: string
  trimStart: number
  trimEnd: number
}

let worker: Worker | null = null
let seq = 0
const pending = new Map<
  number,
  { resolve: (r: RawAnalysis | null) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }
>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const m = e.data
    const job = pending.get(m.id)
    if (!job) return
    if (m.type === 'progress') {
      job.onProgress?.(m.p)
      return
    }
    pending.delete(m.id)
    if (m.type === 'result') job.resolve(m.result)
    else if (m.type === 'nocache') job.resolve(null)
    else job.reject(new Error(m.message))
  }
  worker.onerror = (e) => {
    const err = new Error(`Analyse abgestürzt: ${e.message || 'unbekannter Fehler'}`)
    pending.forEach((j) => j.reject(err))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

type Req = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never

function send(req: Req, onProgress?: (p: number) => void, transfer: Transferable[] = []) {
  const id = ++seq
  return new Promise<RawAnalysis | null>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    getWorker().postMessage({ ...req, id }, transfer)
  })
}

/** Zuschnitt als Mono-Signal mit 22050 Hz (Umrechnung macht der Browser). */
async function renderMono(buffer: AudioBuffer, start: number, end: number): Promise<Float32Array> {
  const len = Math.max(1, Math.ceil((end - start) * SR))
  const off = new OfflineAudioContext(1, len, SR)
  const src = off.createBufferSource()
  src.buffer = buffer
  src.connect(off.destination)
  src.start(0, start, end - start)
  const out = await off.startRendering()
  return out.getChannelData(0)
}

const jobKey = (j: AnalysisJob) => `${j.fileId}:${j.trimStart.toFixed(3)}:${j.trimEnd.toFixed(3)}`

function toStored(r: RawAnalysis, job: AnalysisJob, overrides: AnalysisOverrides): BeatAnalysis {
  return {
    v: 1,
    fileId: job.fileId,
    trimStart: job.trimStart,
    trimEnd: job.trimEnd,
    analyzedAt: Date.now(),
    structure: STRUCTURE_VERSION,
    bpm: r.bpm,
    detectedBpm: r.detectedBpm,
    beatPeriod: r.beatPeriod,
    firstDownbeat: job.trimStart + r.firstDownbeat,
    beatsPerBar: r.beatsPerBar,
    barCount: r.barCount,
    key: { label: r.key.label, tonic: r.key.tonic, mode: r.key.mode, confidence: r.key.confidence },
    sections: r.sections,
    entryBar: r.entryBar,
    confidence: r.confidence,
    overrides,
  }
}

/**
 * Analysiert den Zuschnitt. Bei `reuse` werden – wenn möglich – die schon berechneten
 * Merkmale wiederverwendet (für Korrekturen wie ½×/2×: dauert dann nur Millisekunden).
 */
export async function analyzeBeat(
  buffer: AudioBuffer,
  job: AnalysisJob,
  overrides: AnalysisOverrides = {},
  onProgress?: (p: number) => void,
  reuse = false,
): Promise<BeatAnalysis> {
  const key = jobKey(job)
  if (reuse) {
    const quick = await send({ type: 'reanalyze', key, overrides })
    if (quick) return toStored(quick, job, overrides)
  }
  onProgress?.(0)
  const samples = await renderMono(buffer, job.trimStart, job.trimEnd)
  if (samples.length < SR * 4) throw new Error('Der Zuschnitt ist zu kurz für eine Analyse (mindestens 4 Sekunden).')
  const r = await send({ type: 'analyze', key, samples, sr: SR, overrides }, onProgress, [samples.buffer])
  if (!r) throw new Error('Analyse lieferte kein Ergebnis.')
  return toStored(r, job, overrides)
}
