/**
 * Mikrofon: öffnen, Pegel messen, Samples aufnehmen.
 *
 * Zwei Wege:
 *  - App (Android): eigenes Plugin mit AudioRecord (`native/recorder.ts`). Android bleibt im
 *    Musik-Modus, Bluetooth-Kopfhörer klingen normal.
 *  - Browser: AudioWorklet im gemeinsamen AudioContext. Jedes Stück kommt mit seiner
 *    AudioContext-Frame-Nummer, dadurch weiß die App sample-genau, welche Stelle im Beat lief.
 * Beide liefern die AudioContext-Zeit des ersten Samples (`startTime`).
 */
import { audioContext } from '../audio/engine'
import { NativeRecorder, nativeRecorderAvailable } from '../native/recorder'

// Der Worklet-Code läuft im Audio-Thread. Als Text eingebettet, damit er ohne
// extra Datei auch in der Android-App sicher geladen wird.
const WORKLET = `
class RecProc extends AudioWorkletProcessor {
  constructor() {
    super()
    this.rec = false
    this.buf = new Float32Array(8192)
    this.n = 0
    this.bufFrame = 0
    this.peak = 0
    this.count = 0
    this.port.onmessage = (e) => {
      if (e.data === 'start') { this.rec = true; this.n = 0 }
      else if (e.data === 'stop') { this.flush(); this.rec = false; this.port.postMessage({ t: 'stopped' }) }
    }
  }
  flush() {
    if (!this.n) return
    const out = this.buf.slice(0, this.n)
    this.port.postMessage({ t: 'data', frame: this.bufFrame, data: out }, [out.buffer])
    this.n = 0
  }
  process(inputs) {
    const inp = inputs[0]
    const len = 128
    const a = inp && inp[0]
    const b = inp && inp.length > 1 ? inp[1] : null
    let peak = this.peak
    if (this.rec && this.n + len > this.buf.length) this.flush()
    if (this.rec && this.n === 0) this.bufFrame = currentFrame
    for (let i = 0; i < len; i++) {
      // ohne Eingang (Mikro noch nicht bereit) Stille schreiben, damit die Zeit stimmt
      const x = a ? (b ? (a[i] + b[i]) * 0.5 : a[i]) : 0
      const ax = x < 0 ? -x : x
      if (ax > peak) peak = ax
      if (this.rec) this.buf[this.n++] = x
    }
    this.peak = peak
    this.count += len
    if (this.count >= 2048) {
      this.port.postMessage({ t: 'level', peak: this.peak })
      this.peak = 0
      this.count = 0
    }
    if (this.rec && this.n >= 4096) this.flush()
    return true
  }
}
registerProcessor('rec-proc', RecProc)
`

let workletLoaded: Promise<void> | null = null

function loadWorklet(ctx: AudioContext) {
  if (!workletLoaded) {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
    workletLoaded = ctx.audioWorklet.addModule(url).catch((e) => {
      workletLoaded = null
      throw e
    })
  }
  return workletLoaded
}

export interface Captured {
  /** AudioContext-Zeit (Sekunden) des ersten Samples */
  startTime: number
  sampleRate: number
  samples: Float32Array
}

export function micAvailable(): boolean {
  return nativeRecorderAvailable() || (!!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined')
}

export class Mic {
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private node: AudioWorkletNode | null = null
  private sink: GainNode | null = null
  private chunks: { frame: number; data: Float32Array }[] = []
  private stopWait: (() => void) | null = null
  /** Spitzenpegel der letzten ~40 ms, 0..1 */
  level = 0
  /** Höchster Pegel seit `resetClip()` */
  maxLevel = 0
  recording = false
  /** Android-Aufnahme (null = Browser-Weg) */
  private nat: NativeRecorder | null = nativeRecorderAvailable() ? new NativeRecorder() : null

  get isOpen() {
    return !!this.node || !!this.nat?.open
  }

  /** Nimmt die App selbst auf (Musik-Modus, Android)? */
  get native() {
    return !!this.nat
  }

  /** Läuft der Ton über Bluetooth? (nur in der App bekannt, nach dem Öffnen) */
  get bluetooth() {
    return !!this.nat?.bluetooth
  }

  /** Mikrofon öffnen (fragt beim ersten Mal nach der Berechtigung). */
  async open() {
    if (this.isOpen) return
    if (this.nat) {
      const ctx = audioContext()
      if (ctx.state === 'suspended') await ctx.resume()
      await this.nat.openMic((peak) => {
        this.level = peak
        if (peak > this.maxLevel) this.maxLevel = peak
      })
      return
    }
    if (!micAvailable()) throw new Error('Dieses Gerät/dieser Browser kann nicht aufnehmen.')
    const ctx = audioContext()
    if (ctx.state === 'suspended') await ctx.resume()
    await loadWorklet(ctx)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Rohsignal: keine Telefon-Filter, die Stimme klingt sonst dumpf und pumpt
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      })
    } catch (e) {
      const name = (e as Error).name
      if (name === 'NotAllowedError' || name === 'SecurityError')
        throw new Error(
          'Kein Zugriff aufs Mikrofon. Erlaube ihn in den Android-Einstellungen: Apps → Song-Studio → Berechtigungen → Mikrofon.',
        )
      if (name === 'NotFoundError') throw new Error('Kein Mikrofon gefunden.')
      throw new Error(`Mikrofon geht nicht: ${(e as Error).message}`)
    }
    this.stream = stream
    this.source = ctx.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(ctx, 'rec-proc', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    node.port.onmessage = (e) => {
      const m = e.data
      if (m.t === 'level') {
        this.level = m.peak
        if (m.peak > this.maxLevel) this.maxLevel = m.peak
      } else if (m.t === 'data') {
        this.chunks.push({ frame: m.frame, data: m.data })
      } else if (m.t === 'stopped') {
        this.stopWait?.()
      }
    }
    // Stumm an den Ausgang hängen, sonst rechnet der Browser den Knoten evtl. nicht
    this.sink = ctx.createGain()
    this.sink.gain.value = 0
    this.source.connect(node)
    node.connect(this.sink).connect(ctx.destination)
    this.node = node
    // Hört das Mikro von selbst auf (anderes Programm, Kabel ab), Zustand zurücksetzen
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.close())
  }

  /** Grobe Eingangs-Latenz, die der Browser meldet (Sekunden). In der App schon eingerechnet. */
  get reportedInputLatency(): number {
    if (this.nat) return 0
    const s = this.stream?.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined
    return typeof s?.latency === 'number' ? s.latency : 0
  }

  resetClip() {
    this.maxLevel = 0
  }

  async startCapture() {
    if (this.nat) {
      this.recording = true
      await this.nat.start()
      return
    }
    if (!this.node) throw new Error('Mikrofon ist nicht offen.')
    this.chunks = []
    this.recording = true
    this.node.port.postMessage('start')
  }

  /** Aufnahme beenden; liefert alle Samples ab dem ersten Frame. */
  async stopCapture(): Promise<Captured> {
    const ctx = audioContext()
    if (this.nat) {
      this.recording = false
      const c = await this.nat.stop()
      return { startTime: c.startTime, sampleRate: c.sampleRate, samples: c.samples }
    }
    if (this.node && this.recording) {
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 500)
        this.stopWait = () => {
          window.clearTimeout(t)
          resolve()
        }
        this.node!.port.postMessage('stop')
      })
    }
    this.stopWait = null
    this.recording = false
    const chunks = this.chunks
    this.chunks = []
    if (!chunks.length) return { startTime: ctx.currentTime, sampleRate: ctx.sampleRate, samples: new Float32Array(0) }
    const first = chunks[0].frame
    const last = chunks[chunks.length - 1]
    const total = last.frame - first + last.data.length
    const out = new Float32Array(total)
    for (const c of chunks) out.set(c.data, c.frame - first)
    return { startTime: first / ctx.sampleRate, sampleRate: ctx.sampleRate, samples: out }
  }

  close() {
    if (this.nat?.open) void this.nat.close()
    this.recording = false
    this.chunks = []
    this.stopWait?.()
    this.node?.port.close()
    this.node?.disconnect()
    this.source?.disconnect()
    this.sink?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.node = null
    this.source = null
    this.sink = null
    this.stream = null
    this.level = 0
  }
}
