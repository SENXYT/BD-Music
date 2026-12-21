import { MixGraph } from '../mix/graph'
import { defaultMix } from '../mix/presets'
import type { MixSettings, VocalLane, VocalTrack } from '../storage/types'

/** Gemeinsamer AudioContext für die ganze App. */
let ctx: AudioContext | null = null

export function audioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext({ latencyHint: 'interactive' })
  return ctx
}

export async function decodeAudio(blob: Blob): Promise<AudioBuffer> {
  const data = await blob.arrayBuffer()
  try {
    return await audioContext().decodeAudioData(data)
  } catch {
    throw new Error('Diese Datei kann nicht gelesen werden. Unterstützt: mp3, wav, m4a/aac, ogg.')
  }
}

/** Spitzenwerte (0..1) für die Wellenform, Mono-Mix, `buckets` Stück. */
export function computePeaks(buffer: AudioBuffer, buckets = 4000): Float32Array {
  const out = new Float32Array(buckets)
  const len = buffer.length
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  const per = len / buckets
  let globalMax = 0
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor(b * per)
    const e = Math.min(len, Math.floor((b + 1) * per))
    let m = 0
    // jeden 4. Sample prüfen reicht für die Anzeige
    for (let i = s; i < e; i += 4) {
      for (const c of chans) {
        const v = c[i] < 0 ? -c[i] : c[i]
        if (v > m) m = v
      }
    }
    out[b] = m
    if (m > globalMax) globalMax = m
  }
  if (globalMax > 0) for (let b = 0; b < buckets; b++) out[b] /= globalMax
  return out
}

/** Eine Gesangs-Spur zum Mitspielen (Ausschnitt aus einem Take). Zeiten = Songzeit. */
export interface VocalClip {
  buffer: AudioBuffer
  /** Songzeit des ersten Samples im Buffer */
  start: number
  /** hörbarer Bereich */
  from: number
  to: number
  /** Spur (bestimmt die Effekte im Mischpult) */
  lane: VocalLane
  /** Pegel-Angleichung des Takes vor den Effekten */
  gain: number
  /** Ein-/Ausblenden (Songzeiten des ganzen Takes, Längen in Sekunden) */
  fade?: { in: number; out: number; fadeIn: number; fadeOut: number }
}

/**
 * Lautstärke-Verlauf eines Clips einplanen: Songzeit [s, e] läuft ab AudioContext-Zeit t0.
 * Kurze Blende (6 ms) an jeder Schnittkante gegen Knackser, dazu Ein-/Ausblenden des Takes.
 */
export function scheduleClipGain(param: AudioParam, t0: number, s: number, e: number, c: VocalClip) {
  const f = c.fade
  const level = (x: number) => {
    let v = 1
    if (f && f.fadeIn > 0) v = Math.min(v, (x - f.in) / f.fadeIn)
    if (f && f.fadeOut > 0) v = Math.min(v, (f.out - x) / f.fadeOut)
    return c.gain * Math.max(0, Math.min(1, v))
  }
  const pts = [s + FADE, e - FADE]
  if (f && f.fadeIn > 0) pts.push(f.in + f.fadeIn)
  if (f && f.fadeOut > 0) pts.push(f.out - f.fadeOut)
  const inner = pts.filter((x) => x > s && x < e).sort((a, b) => a - b)
  param.setValueAtTime(0, t0)
  for (const x of inner) param.linearRampToValueAtTime(level(x), t0 + (x - s))
  param.linearRampToValueAtTime(0, t0 + (e - s))
}

/** Vorlauf beim Starten: Beat, Klick, Spuren und Aufnahme beginnen exakt zur gleichen AudioContext-Zeit. */
const LEAD = 0.04
/** kurze Blende an Spur-Grenzen gegen Knackser */
const FADE = 0.006

/**
 * Beat-Wiedergabe über Web Audio. Spielt nur innerhalb des Zuschnitts
 * (`range`), optional in Schleife. Dazu: Klick (Metronom) und Vorzähler auf dem
 * Beat-Raster und die ausgewählten Gesangs-Takes. Beat und Takes laufen durch das
 * Mischpult (`MixGraph`), der Klick nicht.
 *
 * Tempo (zum Üben): Mit `setTempo` spielt statt des Beats eine gestreckte Fassung
 * (gleiche Tonhöhe). Songzeiten bleiben gleich, sie laufen nur langsamer/schneller.
 * Takes sind dann stumm.
 */
export class BeatPlayer {
  private buffer: AudioBuffer | null = null
  private src: AudioBufferSourceNode | null = null
  private startCtxTime = 0
  private startOffset = 0
  private pausedAt = 0
  private playToken = 0
  playing = false
  loop = false
  range = { start: 0, end: 0 }
  onStateChange?: () => void
  /** Klick (Metronom) auf dem Beat-Raster, zum Prüfen der Analyse */
  clickOn = false
  /** Lautstärke von Klick und Vorzähler (1 = normal) */
  clickVolume = 1
  /** Vorzähler: bis zu dieser Songzeit klickt es auch ohne KLICK */
  countInUntil = -Infinity
  private clickGrid: { firstDownbeat: number; period: number; beatsPerBar: number } | null = null
  private timer = 0
  private clickUntil = 0
  private clickNodes: { o: OscillatorNode; end: number }[] = []
  private vocals: VocalClip[] = []
  private vocalNodes = new Set<AudioBufferSourceNode>()
  /** AudioContext-Zeit, zu der die nächste Schleifenrunde beginnt */
  private nextPass = 0
  private mix: MixGraph | null = null
  private mixReady: Promise<MixGraph> | null = null
  private mixSettings: MixSettings = defaultMix()
  private mixBpm: number | null = null
  private mixTracks: VocalTrack[] = []
  private beatAudible = true
  private tempo: { rate: number; buffer: AudioBuffer; origin: number } | null = null

  load(buffer: AudioBuffer, range?: { start: number; end: number }) {
    this.stopSource()
    this.buffer = buffer
    this.tempo = null
    this.range = range ?? { start: 0, end: buffer.duration }
    this.pausedAt = this.range.start
    this.playing = false
    this.onStateChange?.()
  }

  /**
   * Anderes Audio für den Beat (z.B. Instrumental aus der Vocal-Trennung), gleiche Zeitachse.
   * Position und Zuschnitt bleiben, Tempo wird zurückgesetzt.
   */
  swapBuffer(buffer: AudioBuffer) {
    if (this.buffer === buffer) return
    const t = this.currentTime
    this.buffer = buffer
    this.tempo = null
    if (this.playing) void this.play(t)
    else this.onStateChange?.()
  }

  get duration() {
    return this.buffer?.duration ?? 0
  }

  /** Wiedergabe-Tempo (1 = original) */
  get rate() {
    return this.tempo?.rate ?? 1
  }

  /** Mischpult der Wiedergabe (null, bis zum ersten Abspielen) */
  get mixGraph() {
    return this.mix
  }

  /** Zuordnung AudioContext-Zeit ↔ Songzeit der laufenden Wiedergabe (für die Aufnahme). */
  get clock() {
    return { ctxTime: this.startCtxTime, songTime: this.startOffset }
  }

  get currentTime(): number {
    if (!this.playing) return this.pausedAt
    const ctx = audioContext()
    const elapsed = (ctx.currentTime - this.startCtxTime) * this.rate
    let t = this.startOffset + elapsed
    if (this.loop) {
      const { start, end } = this.range
      const len = end - start
      if (t >= end && len > 0) t = start + ((t - start) % len)
    }
    return Math.min(t, this.range.end)
  }

  /** Mischpult anlegen (einmal) und an den Lautsprecher hängen */
  ensureMix(): Promise<MixGraph> {
    if (!this.mixReady) {
      const ctx = audioContext()
      this.mixReady = MixGraph.create(ctx, true).then((g) => {
        g.out.connect(ctx.destination)
        g.update(this.mixSettings, this.mixBpm, this.mixTracks)
        g.setBeatAudible(this.beatAudible)
        this.mix = g
        return g
      })
    }
    return this.mixReady
  }

  /** Mix-Einstellungen übernehmen (wirkt sofort, auch während der Wiedergabe) */
  setMix(m: MixSettings, bpm: number | null, tracks: VocalTrack[]) {
    this.mixSettings = m
    this.mixBpm = bpm
    this.mixTracks = tracks
    this.mix?.update(m, bpm, tracks)
  }

  /** Beat hörbar oder stumm (Stumm/Solo im Studio). Die Zeit läuft trotzdem weiter. */
  setBeatAudible(on: boolean) {
    this.beatAudible = on
    this.mix?.setBeatAudible(on)
  }

  get beatIsAudible() {
    return this.beatAudible
  }

  /**
   * Tempo zum Üben: `buffer` = auf 1/rate gestreckter Beat ab Songzeit `origin`
   * (Buffer-Zeit = (Songzeit − origin) / rate). rate 1 = normal.
   */
  setTempo(rate: number, buffer: AudioBuffer | null, origin = 0) {
    const t = this.currentTime
    this.tempo = rate !== 1 && buffer ? { rate, buffer, origin } : null
    if (this.playing) void this.play(t)
    else this.onStateChange?.()
  }

  /**
   * Abspielen ab Songzeit `from`. Mit `preRoll` darf `from` vor dem Zuschnitt liegen
   * (Vorzähler vor dem ersten Takt): bis zum Zuschnitt ist dann nur der Klick zu hören.
   */
  async play(from?: number, opts: { preRoll?: boolean } = {}) {
    if (!this.buffer) return
    const token = ++this.playToken
    const ctx = audioContext()
    if (ctx.state === 'suspended') await ctx.resume()
    const mix = await this.ensureMix()
    if (token !== this.playToken || !this.buffer) return
    this.stopSource()
    const { start, end } = this.range
    let offset = from ?? this.pausedAt
    if (offset >= end - 0.01 || (offset < start && !opts.preRoll)) offset = start

    const rate = this.rate
    const buf = this.tempo ? this.tempo.buffer : this.buffer
    const origin = this.tempo ? this.tempo.origin : 0
    const when = ctx.currentTime + LEAD
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(mix.beatIn)
    const beatAt = when + Math.max(0, start - offset) / rate
    const bufOffset = Math.max(offset, start)
    if (this.loop) {
      src.loop = true
      src.loopStart = (start - origin) / rate
      src.loopEnd = (end - origin) / rate
      src.start(beatAt, (bufOffset - origin) / rate)
    } else {
      src.start(beatAt, (bufOffset - origin) / rate, (end - bufOffset) / rate)
    }
    src.onended = () => {
      if (this.src !== src) return
      this.src = null
      this.stopExtras()
      this.playing = false
      this.pausedAt = this.range.start
      this.onStateChange?.()
    }
    this.src = src
    this.startCtxTime = when
    this.startOffset = offset
    this.playing = true
    this.clickUntil = 0
    this.schedulePass(when, offset, end)
    this.nextPass = when + (end - offset) / rate
    this.tick()
    this.timer = window.setInterval(() => this.tick(), 40)
    this.onStateChange?.()
  }

  /** Raster für den Klick setzen (null = keins) und Klick an/aus. */
  setClick(on: boolean, grid: { firstDownbeat: number; period: number; beatsPerBar: number } | null) {
    this.clickGrid = grid
    this.clickOn = on && !!grid
    this.stopClickNodes()
    this.clickUntil = 0
    if (this.playing) this.tick()
    this.onStateChange?.()
  }

  /** Gesangs-Spuren setzen. Läuft die Wiedergabe, werden sie sofort neu eingeplant. */
  setVocals(clips: VocalClip[]) {
    this.vocals = clips
    if (!this.playing) return
    this.stopVocalNodes()
    const ctx = audioContext()
    const at = ctx.currentTime + 0.02
    const song = this.startOffset + (at - this.startCtxTime) * this.rate
    const { start, end } = this.range
    if (this.loop && song >= end && end > start) {
      // mitten in einer späteren Schleifenrunde
      this.schedulePass(at, start + ((song - start) % (end - start)), end)
    } else {
      this.schedulePass(at, song, end)
    }
  }

  /** Läuft alle 40 ms während der Wiedergabe: Klicks und nächste Schleifenrunde einplanen. */
  private tick() {
    if (!this.playing) return
    const ctx = audioContext()
    if (this.loop && ctx.currentTime + 0.3 >= this.nextPass) {
      const { start, end } = this.range
      this.schedulePass(this.nextPass, start, end)
      this.nextPass += (end - start) / this.rate
    }
    this.scheduleClicks()
  }

  /** Gesangs-Clips für einen Durchgang einplanen: Songzeit [a, b) beginnt bei AudioContext-Zeit `at`. */
  private schedulePass(at: number, a: number, b: number) {
    if (!this.vocals.length || !this.mix || this.rate !== 1) return
    const ctx = audioContext()
    for (const c of this.vocals) {
      const s = Math.max(c.from, a)
      const e = Math.min(c.to, b, c.start + c.buffer.duration)
      if (e - s < 0.02) continue
      const t0 = at + (s - a)
      const node = ctx.createBufferSource()
      node.buffer = c.buffer
      const g = ctx.createGain()
      scheduleClipGain(g.gain, t0, s, e, c)
      node.connect(g).connect(this.mix.laneInput(c.lane))
      node.start(t0, s - c.start, e - s)
      node.onended = () => {
        this.vocalNodes.delete(node)
        node.disconnect()
        g.disconnect()
      }
      this.vocalNodes.add(node)
    }
  }

  /** Plant die Klicks der nächsten ~150 ms (Songzeit → AudioContext-Zeit, auch über die Schleife). */
  private scheduleClicks() {
    const g = this.clickGrid
    if (!this.playing || !g) return
    if (!this.clickOn && !(this.countInUntil > this.startOffset)) return
    const ctx = audioContext()
    const rate = this.rate
    const now = ctx.currentTime
    const from = Math.max(now, this.clickUntil)
    const horizon = now + 0.15
    if (from >= horizon) return
    const { start, end } = this.range
    const floor = Math.min(start, this.startOffset)
    // Songzeit am Fensterbeginn
    let s0 = this.startOffset + (from - this.startCtxTime) * rate
    if (this.loop && s0 >= end && end > start) s0 = start + ((s0 - start) % (end - start))
    const segs: [number, number, number][] = [] // [ctxStart, ctxEnd, songStart]
    const untilEnd = (end - s0) / rate
    if (horizon - from <= untilEnd) segs.push([from, horizon, s0])
    else {
      segs.push([from, from + Math.max(0, untilEnd), s0])
      if (this.loop) segs.push([from + Math.max(0, untilEnd), horizon, start])
    }
    this.clickNodes = this.clickNodes.filter((c) => c.end > now)
    for (const [ca, cb, sa] of segs) {
      const sb = sa + (cb - ca) * rate
      const k0 = Math.ceil((sa - g.firstDownbeat) / g.period - 1e-9)
      const k1 = Math.floor((sb - g.firstDownbeat) / g.period - 1e-9)
      for (let k = k0; k <= k1; k++) {
        const tb = g.firstDownbeat + k * g.period
        if (tb < floor - 1e-6 || tb < this.startOffset - 1e-6 || tb >= end) continue
        const countIn = tb < this.countInUntil - 1e-6
        if (!this.clickOn && !countIn) continue
        const ct = ca + (tb - sa) / rate
        if (ct < from - 1e-6) continue
        const accent = ((k % g.beatsPerBar) + g.beatsPerBar) % g.beatsPerBar === 0
        const o = ctx.createOscillator()
        const env = ctx.createGain()
        o.frequency.value = accent ? 1760 : 1100
        // Vorzähler etwas lauter, damit man ihn sicher hört
        const vol = (accent ? 0.5 : 0.3) * (countIn ? 1.3 : 1) * this.clickVolume
        env.gain.setValueAtTime(vol, ct)
        env.gain.exponentialRampToValueAtTime(0.001, ct + 0.05)
        o.connect(env).connect(ctx.destination)
        o.start(ct)
        o.stop(ct + 0.06)
        this.clickNodes.push({ o, end: ct + 0.06 })
      }
    }
    this.clickUntil = horizon
  }

  pause() {
    this.playToken++
    if (!this.playing) return
    this.pausedAt = Math.max(this.range.start, this.currentTime)
    this.stopSource()
    this.playing = false
    this.onStateChange?.()
  }

  toggle() {
    if (this.playing) this.pause()
    else void this.play()
  }

  seek(t: number) {
    const clamped = Math.max(this.range.start, Math.min(t, this.range.end))
    if (this.playing) void this.play(clamped)
    else {
      this.pausedAt = clamped
      this.onStateChange?.()
    }
  }

  setRange(start: number, end: number) {
    this.range = { start, end }
    const t = this.currentTime
    if (this.playing) void this.play(t)
    else {
      this.pausedAt = Math.max(start, Math.min(this.pausedAt, end))
      this.onStateChange?.()
    }
  }

  setLoop(on: boolean) {
    this.loop = on
    if (this.playing) void this.play(this.currentTime)
    else this.onStateChange?.()
  }

  dispose() {
    this.playToken++
    this.stopSource()
    this.buffer = null
    this.tempo = null
    this.playing = false
  }

  private stopClickNodes() {
    for (const { o } of this.clickNodes) {
      try {
        o.stop()
      } catch {
        /* schon fertig */
      }
      o.disconnect()
    }
    this.clickNodes = []
  }

  private stopVocalNodes() {
    for (const n of this.vocalNodes) {
      n.onended = null
      try {
        n.stop()
      } catch {
        /* schon fertig */
      }
      n.disconnect()
    }
    this.vocalNodes.clear()
  }

  /** Klick, Spuren und Zeitgeber stoppen (Beat läuft ggf. weiter). */
  private stopExtras() {
    window.clearInterval(this.timer)
    this.timer = 0
    this.stopClickNodes()
    this.stopVocalNodes()
  }

  private stopSource() {
    this.stopExtras()
    if (this.src) {
      const s = this.src
      this.src = null
      try {
        s.stop()
      } catch {
        /* schon gestoppt */
      }
      s.disconnect()
    }
  }
}

export function formatTime(t: number, withTenths = true): string {
  if (!isFinite(t) || t < 0) t = 0
  const m = Math.floor(t / 60)
  const s = t - m * 60
  const ss = withTenths ? s.toFixed(1).padStart(4, '0') : Math.floor(s).toString().padStart(2, '0')
  return `${m.toString().padStart(2, '0')}:${ss}`
}
