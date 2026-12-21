/**
 * Brücke zum Android-Aufnahme-Plugin (`RecorderPlugin.java`).
 *
 * Das Plugin nimmt mit AudioRecord auf (Musik-Modus, Bluetooth bleibt in guter Qualität) und
 * meldet die Systemzeit des ersten Samples. Hier wird diese Zeit in AudioContext-Zeit
 * umgerechnet, also in die Uhr, nach der der Beat läuft:
 *   Systemzeit ─(Uhr-Abgleich über die Brücke)→ performance.now() ─(getOutputTimestamp)→ AudioContext
 * getOutputTimestamp sagt, welche Stelle gerade aus dem Lautsprecher/Kopfhörer kommt. Damit ist die
 * Ausgabe-Verzögerung schon drin; was übrig bleibt, misst „Mitklatschen“.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { audioContext } from '../audio/engine'

interface RecorderApi {
  now(): Promise<{ ms: number }>
  open(): Promise<{ sampleRate: number; source: string; bluetooth: boolean }>
  start(): Promise<void>
  stop(): Promise<{ uri: string; sampleRate: number; frames: number; firstMs: number; exact: boolean }>
  discard(o: { uri: string }): Promise<void>
  close(): Promise<void>
  addListener(ev: 'level', cb: (d: { peak: number }) => void): Promise<PluginListenerHandle>
}

const Recorder = registerPlugin<RecorderApi>('Recorder')

/** Gibt es den Android-Aufnahme-Weg? (nur in der App) */
export function nativeRecorderAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Recorder')
}

// ---- Uhr-Abgleich: Systemzeit (ms) − performance.now()
let clockOffset: number | null = null
let clockRtt = Infinity

/** Mehrmals fragen, die schnellste Antwort zählt (Fehler ≤ halbe Laufzeit). */
export async function syncClock(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    const a = performance.now()
    const { ms } = await Recorder.now()
    const b = performance.now()
    if (b - a < clockRtt) {
      clockRtt = b - a
      clockOffset = ms - (a + b) / 2
    }
  }
}

/** AudioContext-Zeit (Sekunden), die zu einer Systemzeit (ms) gehört – „was gerade zu hören war“ */
function ctxTimeOfSystemMs(ms: number): number {
  const ctx = audioContext()
  const perf = ms - (clockOffset ?? 0)
  const ts = ctx.getOutputTimestamp?.()
  if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.performanceTime > 0) {
    return ts.contextTime + (perf - ts.performanceTime) / 1000
  }
  // Ersatz: aktuelle Zeit + gemeldete Ausgabe-Verzögerung
  const out = (ctx.baseLatency || 0) + ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)
  return ctx.currentTime - out + (perf - performance.now()) / 1000
}

function wavToFloat(buf: ArrayBuffer): Float32Array {
  const v = new DataView(buf)
  // „data“-Block suchen (Kopf ist normalerweise 44 Byte)
  let pos = 12
  while (pos + 8 <= buf.byteLength) {
    const id = String.fromCharCode(v.getUint8(pos), v.getUint8(pos + 1), v.getUint8(pos + 2), v.getUint8(pos + 3))
    const size = v.getUint32(pos + 4, true)
    if (id === 'data') {
      const n = Math.floor(Math.min(size, buf.byteLength - pos - 8) / 2)
      const pcm = new Int16Array(buf, pos + 8, n)
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) out[i] = pcm[i] / 32768
      return out
    }
    pos += 8 + size + (size & 1)
  }
  return new Float32Array(0)
}

export interface NativeCapture {
  samples: Float32Array
  sampleRate: number
  /** AudioContext-Zeit des ersten Samples */
  startTime: number
  exact: boolean
}

export class NativeRecorder {
  private levelHandle: PluginListenerHandle | null = null
  open = false
  bluetooth = false
  source = ''
  sampleRate = 48000

  async openMic(onLevel: (peak: number) => void) {
    if (this.open) return
    const r = await Recorder.open()
    this.sampleRate = r.sampleRate
    this.bluetooth = r.bluetooth
    this.source = r.source
    this.levelHandle = await Recorder.addListener('level', (d) => onLevel(d.peak))
    this.open = true
    if (clockOffset === null || clockRtt > 4) await syncClock()
  }

  async start() {
    await Recorder.start()
  }

  async stop(): Promise<NativeCapture> {
    const r = await Recorder.stop()
    // Uhr nochmal abgleichen (schnellere Antwort = genauer)
    await syncClock(4).catch(() => {})
    const startTime = ctxTimeOfSystemMs(r.firstMs)
    let samples: Float32Array = new Float32Array(0)
    if (r.frames > 0) {
      const res = await fetch(Capacitor.convertFileSrc(r.uri))
      samples = wavToFloat(await res.arrayBuffer())
    }
    void Recorder.discard({ uri: r.uri }).catch(() => {})
    return { samples, sampleRate: r.sampleRate, startTime, exact: r.exact }
  }

  async close() {
    this.open = false
    await this.levelHandle?.remove().catch(() => {})
    this.levelHandle = null
    await Recorder.close().catch(() => {})
  }
}
