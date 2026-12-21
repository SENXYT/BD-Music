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
  await mic.startCapture()
  await new Promise((r) => window.setTimeout(r, (t0 - ctx.currentTime + CLICKS * GAP + MAX_DELAY) * 1000 + 100))
  const cap = await mic.stopCapture()
  out.disconnect()

  const s = cap.samples
  const sr = cap.sampleRate
  const delays: number[] = []
  for (const t of times) {
    const f = Math.round((t - cap.startTime) * sr)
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

/**
 * Mitklatschen (für Bluetooth): Die App spielt 4 Klicks zum Einzählen und dann 12 Klicks.
 * Man klatscht im Kopfhörer-Takt mit. Die Abweichung zwischen Klick und Klatscher im Mikro
 * ist die Verzögerung, die bei Aufnahmen abgezogen wird.
 */
export const CLAP_COUNT_IN = 4
export const CLAP_CLICKS = 12
export const CLAP_GAP = 60 / 90

export async function measureByClapping(mic: Mic, onBeat?: (i: number) => void): Promise<LatencyResult> {
  const ctx = audioContext()
  if (ctx.state === 'suspended') await ctx.resume()
  await mic.open()
  const t0 = ctx.currentTime + 0.5
  const out = ctx.createGain()
  out.gain.value = 0.8
  out.connect(ctx.destination)
  const total = CLAP_COUNT_IN + CLAP_CLICKS
  const times: number[] = []
  for (let i = 0; i < total; i++) {
    const t = t0 + i * CLAP_GAP
    times.push(t)
    const o = ctx.createOscillator()
    // Einzählen tiefer, Mitklatschen hoch
    o.frequency.value = i < CLAP_COUNT_IN ? 880 : 1760
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(1, t + 0.002)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + 0.07)
  }
  await mic.startCapture()
  // Anzeige: welcher Schlag gerade (nur fürs Auge, nicht genau)
  const timer = onBeat
    ? window.setInterval(() => onBeat(Math.floor((ctx.currentTime - t0) / CLAP_GAP)), 40)
    : 0
  await new Promise((r) => window.setTimeout(r, (t0 - ctx.currentTime + total * CLAP_GAP + 0.6) * 1000))
  if (timer) window.clearInterval(timer)
  const cap = await mic.stopCapture()
  out.disconnect()

  const onsets = findOnsets(cap.samples, cap.sampleRate).map((x) => cap.startTime + x)
  const delays: number[] = []
  // ab dem 2. Mitklatsch-Klick (der erste ist oft zu spät)
  for (let i = CLAP_COUNT_IN + 1; i < total; i++) {
    const t = times[i]
    let best: number | null = null
    for (const o of onsets) if (o > t - 0.15 && o < t + 0.5 && (best === null || Math.abs(o - t) < Math.abs(best - t))) best = o
    if (best !== null) delays.push(best - t)
  }
  if (delays.length < 6) throw new Error('Zu wenige Klatscher gehört. Lauter klatschen, Handy-Mikro frei lassen und nochmal.')
  delays.sort((a, b) => a - b)
  const med = delays[Math.floor(delays.length / 2)]
  const good = delays.filter((d) => Math.abs(d - med) < 0.04)
  if (good.length < 6) throw new Error('Klatscher zu ungleichmäßig. In Ruhe genau zum Klick klatschen und nochmal.')
  const avg = good.reduce((a, b) => a + b, 0) / good.length
  // App-Weg: Rest-Verzögerung, kann auch leicht negativ sein
  return { seconds: Math.max(mic.native ? -0.1 : 0, Math.min(0.6, avg)), hits: good.length }
}

/** Einsätze (laute, kurze Anstiege) in Sekunden ab Aufnahme-Beginn */
export function findOnsets(x: Float32Array, sr: number): number[] {
  const hop = Math.max(1, Math.round(0.0025 * sr))
  const n = Math.floor(x.length / hop)
  const env = new Float32Array(n)
  let top = 0
  for (let i = 0; i < n; i++) {
    let m = 0
    for (let k = i * hop; k < (i + 1) * hop; k++) {
      const v = x[k] < 0 ? -x[k] : x[k]
      if (v > m) m = v
    }
    env[i] = m
    if (m > top) top = m
  }
  if (top < 0.02) return []
  // Grundrauschen: 20 %-Quantil
  const sorted = Array.from(env).sort((a, b) => a - b)
  const noise = sorted[Math.floor(sorted.length * 0.2)] ?? 0
  const thr = Math.max(noise * 5, top * 0.2, 0.01)
  const out: number[] = []
  let quiet = 0
  const needQuiet = Math.round(0.12 / 0.0025)
  for (let i = 0; i < n; i++) {
    if (env[i] >= thr) {
      if (quiet >= needQuiet || out.length === 0) {
        // genauer Beginn: erstes Sample über 30 % der Spitze in den nächsten 10 ms
        let peak = 0
        for (let k = i; k < Math.min(n, i + 4); k++) peak = Math.max(peak, env[k])
        let s0 = Math.max(0, (i - 1) * hop)
        const s1 = Math.min(x.length, (i + 4) * hop)
        while (s0 < s1 && Math.abs(x[s0]) < peak * 0.3) s0++
        out.push(s0 / sr)
      }
      quiet = 0
    } else if (env[i] < thr * 0.5) quiet++
  }
  return out
}

/** Schätzung ohne Messung: was der Browser über Aus- und Eingang meldet. */
export function estimateLatency(mic: Mic | null): number {
  // App-Aufnahme: Aus- und Eingang sind schon eingerechnet
  if (mic?.native) return 0
  const ctx = audioContext()
  const outL = (ctx.baseLatency || 0) + ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)
  const inL = mic?.reportedInputLatency || 0.01
  return Math.min(0.5, Math.max(0.02, outL + inL))
}
