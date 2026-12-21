/**
 * Song offline berechnen (schneller als Echtzeit): Beat + Takes durch dasselbe Mischpult
 * wie bei der Wiedergabe, danach Lautheit/Limiter im Worker.
 */
import type { VocalClip } from '../audio/engine'
import { masterChannels } from '../dsp/client'
import type { MasterInfo } from '../dsp/loudness'
import type { MixSettings, VocalLane, VocalTrack } from '../storage/types'
import { MixGraph } from './graph'

export const EXPORT_RATE = 44100
const FADE = 0.006

export interface RenderJob {
  beat: AudioBuffer | null
  /** Songzeit-Bereich (Zuschnitt) */
  range: { start: number; end: number }
  clips: VocalClip[]
  mix: MixSettings
  bpm: number | null
  /** Gesangs-Spuren (Art je Spur für die Effekt-Vorgaben) */
  tracks: VocalTrack[]
  /** Was mit soll: Beat und welche Spuren */
  include: { beat: boolean; lanes: VocalLane[] }
  /** Nachklang (Hall/Echo) nach dem Ende in Sekunden */
  tail?: number
  sampleRate?: number
}

/** Mix berechnen, ohne Master-Lautheit (roh, aber mit allen Effekten) */
export async function renderMix(job: RenderJob): Promise<AudioBuffer> {
  const sr = job.sampleRate ?? EXPORT_RATE
  const { start, end } = job.range
  const tail = job.tail ?? 1
  const len = Math.max(1, Math.ceil((end - start + tail) * sr))
  const off = new OfflineAudioContext(2, len, sr)
  const g = await MixGraph.create(off, false)
  g.update(job.mix, job.bpm, job.tracks)
  g.out.connect(off.destination)

  if (job.include.beat && job.beat) {
    const src = off.createBufferSource()
    src.buffer = job.beat
    src.connect(g.beatIn)
    src.start(0, start, end - start)
  }
  for (const c of job.clips) {
    if (!job.include.lanes.includes(c.lane)) continue
    const s = Math.max(c.from, start)
    const e = Math.min(c.to, end, c.start + c.buffer.duration)
    if (e - s < 0.02) continue
    const t0 = s - start
    const t1 = e - start
    const node = off.createBufferSource()
    node.buffer = c.buffer
    const env = off.createGain()
    env.gain.setValueAtTime(0, t0)
    env.gain.linearRampToValueAtTime(c.gain, t0 + FADE)
    env.gain.setValueAtTime(c.gain, Math.max(t0 + FADE, t1 - FADE))
    env.gain.linearRampToValueAtTime(0, t1)
    node.connect(env).connect(g.laneInput(c.lane))
    node.start(t0, s - c.start, e - s)
  }
  return off.startRendering()
}

/** Mix berechnen und auf Ziel-Lautheit bringen. Liefert die Kanäle (Float32) + Messwerte. */
export async function renderMaster(job: RenderJob, target: number | null): Promise<{ channels: Float32Array[]; sampleRate: number; info: MasterInfo }> {
  const buf = await renderMix(job)
  const chans: Float32Array[] = []
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c).slice())
  const r = await masterChannels(chans, buf.sampleRate, target)
  return { channels: r.channels, sampleRate: buf.sampleRate, info: r.info }
}
