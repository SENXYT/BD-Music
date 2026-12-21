/**
 * Mischpult als Web-Audio-Graph. Läuft gleich in der Wiedergabe (AudioContext) und beim
 * Export (OfflineAudioContext), damit der Export genauso klingt wie das, was man hört.
 *
 *   Beat  ─ Bass ─ „Platz für Stimme“ ─ Fader ──────────────────────┐
 *   Spur  ─ LowCut ─ EQ ─ De-Esser ─ Kompressor ─ Pan ─ Fader ──────┤→ Master ─ Glue ─ Gain ─ Limiter → Ausgang
 *                                                    └ Hall-Send ─ Hall ───┤
 *                                                    └ Delay-Send ─ Echo ──┘
 *
 * Kein Effekt hat Verzögerung (wichtig: Takes bleiben genau auf dem Beat).
 */
import type { LaneMix, MixSettings, VocalLane, VocalRole, VocalTrack } from '../storage/types'
import { DELAY_NOTES, laneMix } from './presets'
import { loadMixWorklet } from './worklet'

/** Takes werden vor den Effekten auf diesen Spitzenpegel gebracht (Kompressor arbeitet dann gleich) */
export const TAKE_PEAK_TARGET = 0.7

/** Verstärkung für einen Take, damit leise und laute Aufnahmen gleich in die Effekte gehen */
export function takeGain(peak: number): number {
  return Math.min(16, Math.max(0.25, TAKE_PEAK_TARGET / Math.max(peak, 0.01)))
}

interface LaneNodes {
  input: GainNode
  hp: BiquadFilterNode
  low: BiquadFilterNode
  mid: BiquadFilterNode
  high: BiquadFilterNode
  deess: AudioNode
  comp: AudioNode
  pan: StereoPannerNode
  fader: GainNode
  rev: GainNode
  dly: GainNode
}

const dbToGain = (db: number) => Math.pow(10, db / 20)

/** Kompressor-Werte aus dem einen Regler „Kompressor 0..1“ */
export function compParams(amount: number) {
  if (amount < 0.02) return { threshold: 0, ratio: 1, attack: 0.005, release: 0.1, knee: 0, makeup: 0 }
  const threshold = -6 - 22 * amount
  const ratio = 1.5 + 4.5 * amount
  // Spitzen liegen bei ~-3 dB (TAKE_PEAK_TARGET) → etwa die Hälfte der Reduktion wieder aufholen
  const makeup = 0.55 * Math.max(0, -3 - threshold) * (1 - 1 / ratio)
  return { threshold, ratio, attack: 0.006 - 0.004 * amount, release: 0.13 - 0.05 * amount, knee: 6, makeup }
}

/** Raum-Impulsantwort für den Hall (Rauschen mit Abklingen, wird dunkler) */
export function makeImpulse(ctx: BaseAudioContext, size: number): AudioBuffer {
  const sr = ctx.sampleRate
  const rt = 0.6 + size * 2.6
  const pre = 0.012 + size * 0.025
  const len = Math.ceil((pre + rt) * sr)
  const buf = ctx.createBuffer(2, len, sr)
  let seed = 12345
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    let y = 0
    let energy = 0
    const p0 = Math.floor(pre * sr)
    for (let i = p0; i < len; i++) {
      const t = (i - p0) / sr
      const fc = 11000 - (8500 * t) / rt
      const a = 1 - Math.exp((-2 * Math.PI * Math.max(fc, 1500)) / sr)
      y += a * (rnd() - y)
      const env = Math.exp((-6.9 * t) / rt) * Math.min(1, t / 0.004)
      d[i] = y * env
      energy += d[i] * d[i]
    }
    const k = 1 / Math.sqrt(energy || 1)
    for (let i = p0; i < len; i++) d[i] *= k
  }
  return buf
}

export class MixGraph {
  readonly ctx: BaseAudioContext
  readonly beatIn: GainNode
  /** Ausgang (nach dem Master) */
  readonly out: GainNode
  /** Nur Wiedergabe: Pegelmesser am Ausgang */
  readonly meter: AnalyserNode | null
  /** Limiter-Reduktion in dB (nur Wiedergabe) */
  limiterGr = 0
  private readonly live: boolean
  private lanes = new Map<VocalLane, LaneNodes>()
  /** Art je Spur (für die Vorgaben der Vorlage) */
  private roles = new Map<VocalLane, VocalRole>()
  private settings: MixSettings | null = null
  private dyn: (name: string) => AudioNode
  private beatLow: BiquadFilterNode
  private beatMid: BiquadFilterNode
  private beatFader: GainNode
  /** Beat stumm/hörbar (Stumm/Solo im Studio) */
  private beatGate: GainNode
  private masterIn: GainNode
  private glue: AudioNode
  private masterGain: GainNode
  private limiter: AudioNode | null
  private revBus: GainNode
  private conv: ConvolverNode
  private revSize = -1
  private dlyBus: GainNode
  private delay: DelayNode
  private fb: GainNode

  /** Graph bauen (lädt vorher die eigenen Effekte). `live` = Wiedergabe statt Export. */
  static async create(ctx: BaseAudioContext, live: boolean): Promise<MixGraph> {
    const ok = await loadMixWorklet(ctx)
    return new MixGraph(ctx, live, ok)
  }

  private constructor(ctx: BaseAudioContext, live: boolean, worklet: boolean) {
    this.ctx = ctx
    this.live = live
    const dyn = (name: string) => {
      if (!worklet) return ctx.createGain()
      try {
        return new AudioWorkletNode(ctx, name)
      } catch {
        return ctx.createGain()
      }
    }
    this.dyn = dyn

    // Master
    this.masterIn = ctx.createGain()
    this.glue = dyn('ss-comp')
    this.masterGain = ctx.createGain()
    this.out = ctx.createGain()
    this.limiter = live ? dyn('ss-limit') : null
    this.masterIn.connect(this.glue).connect(this.masterGain)
    if (this.limiter) {
      this.masterGain.connect(this.limiter).connect(this.out)
      if (this.limiter instanceof AudioWorkletNode) {
        this.limiter.port.onmessage = (e) => (this.limiterGr = e.data as number)
      }
    } else {
      this.masterGain.connect(this.out)
    }
    this.meter = live ? ctx.createAnalyser() : null
    if (this.meter) {
      this.meter.fftSize = 2048
      this.out.connect(this.meter)
    }

    // Hall
    this.revBus = ctx.createGain()
    const revHp = ctx.createBiquadFilter()
    revHp.type = 'highpass'
    revHp.frequency.value = 250
    this.conv = ctx.createConvolver()
    this.conv.normalize = false
    this.revBus.connect(revHp).connect(this.conv).connect(this.masterIn)

    // Echo (Delay) mit Rückkopplung, die bei jeder Wiederholung dunkler wird
    this.dlyBus = ctx.createGain()
    this.delay = ctx.createDelay(4)
    this.fb = ctx.createGain()
    const fbLp = ctx.createBiquadFilter()
    fbLp.type = 'lowpass'
    fbLp.frequency.value = 3500
    const fbHp = ctx.createBiquadFilter()
    fbHp.type = 'highpass'
    fbHp.frequency.value = 300
    this.dlyBus.connect(this.delay)
    this.delay.connect(fbLp).connect(fbHp).connect(this.fb).connect(this.delay)
    this.delay.connect(this.masterIn)

    // Beat
    this.beatIn = ctx.createGain()
    this.beatLow = ctx.createBiquadFilter()
    this.beatLow.type = 'lowshelf'
    this.beatLow.frequency.value = 110
    this.beatMid = ctx.createBiquadFilter()
    this.beatMid.type = 'peaking'
    this.beatMid.frequency.value = 2500
    this.beatMid.Q.value = 0.8
    this.beatFader = ctx.createGain()
    this.beatGate = ctx.createGain()
    this.beatIn.connect(this.beatLow).connect(this.beatMid).connect(this.beatFader).connect(this.beatGate).connect(this.masterIn)
  }

  /** Eingang einer Gesangs-Spur (wird beim ersten Mal angelegt) */
  laneInput(id: VocalLane): GainNode {
    let n = this.lanes.get(id)
    if (!n) {
      n = this.createLane()
      this.lanes.set(id, n)
      if (this.settings) this.updateLane(n, laneMix(this.settings, { id, role: this.roles.get(id) ?? 'main' }))
    }
    return n.input
  }

  /** Beat hörbar oder stumm (wirkt sofort) */
  setBeatAudible(on: boolean) {
    this.set(this.beatGate.gain, on ? 1 : 0)
  }

  private createLane(): LaneNodes {
    const ctx = this.ctx
    const dyn = this.dyn
    {
      const input = ctx.createGain()
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.Q.value = Math.SQRT1_2
      const low = ctx.createBiquadFilter()
      low.type = 'lowshelf'
      low.frequency.value = 220
      const mid = ctx.createBiquadFilter()
      mid.type = 'peaking'
      mid.frequency.value = 3000
      mid.Q.value = 0.9
      const high = ctx.createBiquadFilter()
      high.type = 'highshelf'
      high.frequency.value = 10000
      const deess = dyn('ss-deess')
      const comp = dyn('ss-comp')
      const pan = ctx.createStereoPanner()
      const fader = ctx.createGain()
      const rev = ctx.createGain()
      const dly = ctx.createGain()
      input.connect(hp).connect(low).connect(mid).connect(high).connect(deess).connect(comp).connect(pan).connect(fader)
      fader.connect(this.masterIn)
      fader.connect(rev).connect(this.revBus)
      fader.connect(dly).connect(this.dlyBus)
      return { input, hp, low, mid, high, deess, comp, pan, fader, rev, dly }
    }
  }

  private set(param: AudioParam, v: number) {
    if (!isFinite(v)) return
    if (this.live) param.setTargetAtTime(v, this.ctx.currentTime, 0.02)
    else param.value = v
  }

  private setDyn(node: AudioNode, values: Record<string, number>) {
    if (!(node instanceof AudioWorkletNode)) return
    for (const [k, v] of Object.entries(values)) {
      const p = node.parameters.get(k)
      if (p) {
        // Kompressor-Werte direkt setzen (k-rate), sonst „gleitet“ die Schwelle hörbar
        if (this.live) p.setValueAtTime(v, this.ctx.currentTime)
        else p.value = v
      }
    }
  }

  /**
   * Alle Regler übernehmen. `bpm` für das Echo im Takt (ohne Analyse 120). `tracks` = Gesangs-Spuren
   * mit ihrer Art (für die Vorgaben der Vorlage, wenn eine Spur noch keine eigenen Werte hat).
   */
  update(m: MixSettings, bpm: number | null, tracks: Pick<VocalTrack, 'id' | 'role'>[] = [], opts: { masterGain?: boolean } = {}) {
    this.settings = m
    for (const t of tracks) this.roles.set(t.id, t.role)
    const b = m.beat
    this.set(this.beatLow.gain, b.low)
    this.set(this.beatMid.gain, -5 * b.space)
    this.set(this.beatFader.gain, dbToGain(b.volume))

    for (const [id, n] of this.lanes) this.updateLane(n, laneMix(m, { id, role: this.roles.get(id) ?? 'main' }))

    if (Math.abs(this.revSize - m.reverbSize) > 0.01) {
      this.revSize = m.reverbSize
      this.conv.buffer = makeImpulse(this.ctx, m.reverbSize)
    }
    const beat = 60 / (bpm && bpm > 30 ? bpm : 120)
    const note = DELAY_NOTES.find((d) => d.id === m.delayNote) ?? DELAY_NOTES[1]
    this.set(this.delay.delayTime, Math.min(3.9, beat * note.beats))
    this.set(this.fb.gain, 0.35)

    // Master: sanfter „Glue“-Kompressor, dann (nur Wiedergabe) Lautheit + Limiter
    this.setDyn(this.glue, { threshold: -10, ratio: 2, attack: 0.01, release: 0.15, knee: 6, makeup: 0 })
    const g = opts.masterGain === false || m.master.target === null ? 0 : m.master.gainDb
    this.set(this.masterGain.gain, dbToGain(this.live ? g : 0))
    if (this.limiter) this.setDyn(this.limiter, { ceiling: -1, release: 0.08 })
  }

  private updateLane(n: LaneNodes, l: LaneMix) {
    const f = l.fx
    this.set(n.hp.frequency, Math.max(20, f.lowCut))
    this.set(n.low.gain, f.low)
    this.set(n.mid.gain, f.mid)
    this.set(n.high.gain, f.high)
    this.setDyn(n.deess, { amount: f.deess, freq: 6000 })
    this.setDyn(n.comp, compParams(f.comp))
    this.set(n.pan.pan, Math.max(-1, Math.min(1, l.pan)))
    this.set(n.fader.gain, dbToGain(l.volume))
    this.set(n.rev.gain, Math.pow(f.reverb, 1.3) * 0.8)
    this.set(n.dly.gain, f.delay * 0.55)
  }

  /** Spitzenpegel am Ausgang (0..1), nur Wiedergabe */
  peak(): number {
    if (!this.meter) return 0
    const a = new Float32Array(this.meter.fftSize)
    this.meter.getFloatTimeDomainData(a)
    let m = 0
    for (let i = 0; i < a.length; i++) {
      const v = a[i] < 0 ? -a[i] : a[i]
      if (v > m) m = v
    }
    return m
  }

  disconnect() {
    this.out.disconnect()
  }
}
