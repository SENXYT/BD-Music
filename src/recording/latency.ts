/**
 * Latenz messen: Die App spielt kurze Klicks über den Lautsprecher und hört sie mit
 * dem Mikrofon wieder. Die Verzögerung (Ausgabe + Eingabe) wird später von jeder
 * Aufnahme abgezogen, damit der Take genau auf dem Beat liegt.
 */
import { audioContext } from '../audio/engine'
import type { Mic } from './mic'

const CLICKS = 8
const GAP = 0.45
/** längste Latenz, nach der gesucht wird (Bluetooth kann 300 ms und mehr haben) */
const MAX_DELAY = 0.4

export interface LatencyResult {
  seconds: number
  /** wie viele Klicks erkannt wurden */
  hits: number
}

export async function measureLatency(mic: Mic): Promise<LatencyResult> {
  const ctx = audioContext()
  if (ctx.state === 'suspended') await ctx.resume()
  await mic.open()
  const sr = ctx.sampleRate
  const t0 = ctx.currentTime + 0.4
  const times: number[] = []
  const out = ctx.createGain()
  out.gain.value = 0.9
  out.connect(ctx.destination)
  for (let i = 0; i < CLICKS; i++) {
    const t = t0 + i * GAP
    times.push(t)
    // kurzer, kräftiger Ton (3 ms), gut im Mikro zu finden
    const o = ctx.createOscillator()
    o.frequency.value = 2500
    o.type = 'square'
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(1, t + 0.0005)
    g.gain.setValueAtTime(1, t + 0.003)
    g.gain.linearRampToValueAtTime(0, t + 0.004)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + 0.01)
  }
  mic.startCapture()
  await new Promise((r) => window.setTimeout(r, (t0 - ctx.currentTime + CLICKS * GAP + MAX_DELAY) * 1000 + 100))
  const cap = await mic.stopCapture()
  out.disconnect()

  const s = cap.samples
  const delays: number[] = []
  for (const t of times) {
    const f = Math.round(t * sr) - cap.firstFrame
    const noiseFrom = Math.max(0, f - Math.round(0.1 * sr))
    if (f <= noiseFrom || f + MAX_DELAY * sr >= s.length) continue
    // Grundrauschen kurz vor dem Klick
    let noise = 0
    for (let i = noiseFrom; i < f; i++) noise = Math.max(noise, Math.abs(s[i]))
    const end = f + Math.round(MAX_DELAY * sr)
    let max = 0
    for (let i = f; i < end; i++) max = Math.max(max, Math.abs(s[i]))
    if (max < 0.02 || max < noise * 4) continue
    const thr = Math.max(noise * 2.5, max * 0.35)
    for (let i = f; i < end; i++) {
      if (Math.abs(s[i]) >= thr) {
        delays.push((i - f) / sr)
        break
      }
    }
  }
  if (delays.length < CLICKS / 2) {
    throw new Error(
      'Klicks nicht gehört. Kopfhörer abziehen (auch Bluetooth trennen), Lautstärke hoch, leise sein und nochmal messen.',
    )
  }
  delays.sort((a, b) => a - b)
  const med = delays[Math.floor(delays.length / 2)]
  // nur Werte nahe am Median zählen (Ausreißer durch Geräusche weg)
  const good = delays.filter((d) => Math.abs(d - med) < 0.004)
  if (good.length < CLICKS / 2) throw new Error('Messung ungenau (Störgeräusche?). Bitte nochmal in Ruhe messen.')
  const avg = good.reduce((a, b) => a + b, 0) / good.length
  return { seconds: avg, hits: good.length }
}

/** Schätzung ohne Messung: was der Browser über Aus- und Eingang meldet. */
export function estimateLatency(mic: Mic | null): number {
  const ctx = audioContext()
  const outL = (ctx.baseLatency || 0) + ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)
  const inL = mic?.reportedInputLatency || 0.01
  return Math.min(0.5, Math.max(0.02, outL + inL))
}
