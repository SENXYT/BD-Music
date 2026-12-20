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

/**
 * Beat-Wiedergabe über Web Audio. Spielt nur innerhalb des Zuschnitts
 * (`range`), optional in Schleife.
 */
export class BeatPlayer {
  private buffer: AudioBuffer | null = null
  private src: AudioBufferSourceNode | null = null
  private gain: GainNode | null = null
  private startCtxTime = 0
  private startOffset = 0
  private pausedAt = 0
  playing = false
  loop = false
  range = { start: 0, end: 0 }
  onStateChange?: () => void
  /** Klick (Metronom) auf dem Beat-Raster, zum Prüfen der Analyse */
  clickOn = false
  private clickGrid: { firstDownbeat: number; period: number; beatsPerBar: number } | null = null
  private clickTimer = 0
  private clickUntil = 0
  private clickNodes: { o: OscillatorNode; end: number }[] = []

  load(buffer: AudioBuffer, range?: { start: number; end: number }) {
    this.stopSource()
    this.buffer = buffer
    this.range = range ?? { start: 0, end: buffer.duration }
    this.pausedAt = this.range.start
    this.playing = false
    this.onStateChange?.()
  }

  get duration() {
    return this.buffer?.duration ?? 0
  }

  get currentTime(): number {
    if (!this.playing) return this.pausedAt
    const ctx = audioContext()
    const elapsed = ctx.currentTime - this.startCtxTime
    let t = this.startOffset + elapsed
    if (this.loop) {
      const { start, end } = this.range
      const len = end - start
      if (t >= end && len > 0) t = start + ((t - start) % len)
    }
    return Math.min(t, this.range.end)
  }

  async play(from?: number) {
    if (!this.buffer) return
    const ctx = audioContext()
    if (ctx.state === 'suspended') await ctx.resume()
    this.stopSource()
    const { start, end } = this.range
    let offset = from ?? this.pausedAt
    if (offset < start || offset >= end - 0.01) offset = start

    const src = ctx.createBufferSource()
    src.buffer = this.buffer
    if (!this.gain) {
      this.gain = ctx.createGain()
      this.gain.connect(ctx.destination)
    }
    src.connect(this.gain)
    if (this.loop) {
      src.loop = true
      src.loopStart = start
      src.loopEnd = end
      src.start(0, offset)
    } else {
      src.start(0, offset, end - offset)
    }
    src.onended = () => {
      if (this.src !== src) return
      this.src = null
      this.playing = false
      this.pausedAt = this.range.start
      this.onStateChange?.()
    }
    this.src = src
    this.startCtxTime = ctx.currentTime
    this.startOffset = offset
    this.playing = true
    this.startClicks()
    this.onStateChange?.()
  }

  /** Raster für den Klick setzen (null = keins) und Klick an/aus. */
  setClick(on: boolean, grid: { firstDownbeat: number; period: number; beatsPerBar: number } | null) {
    this.clickGrid = grid
    this.clickOn = on && !!grid
    this.stopClicks()
    if (this.playing) this.startClicks()
    this.onStateChange?.()
  }

  private startClicks() {
    this.stopClicks()
    if (!this.clickOn || !this.clickGrid) return
    this.clickUntil = 0
    this.scheduleClicks()
    this.clickTimer = window.setInterval(() => this.scheduleClicks(), 40)
  }

  private stopClicks() {
    window.clearInterval(this.clickTimer)
    this.clickTimer = 0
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

  /** Plant die Klicks der nächsten ~150 ms (Songzeit → AudioContext-Zeit, auch über die Schleife). */
  private scheduleClicks() {
    const g = this.clickGrid
    if (!this.playing || !g) return
    const ctx = audioContext()
    const now = ctx.currentTime
    const from = Math.max(now, this.clickUntil)
    const horizon = now + 0.15
    if (from >= horizon) return
    const { start, end } = this.range
    // Songzeit am Fensterbeginn
    let s0 = this.startOffset + (from - this.startCtxTime)
    if (this.loop && s0 >= end && end > start) s0 = start + ((s0 - start) % (end - start))
    const segs: [number, number, number][] = [] // [ctxStart, ctxEnd, songStart]
    const untilEnd = end - s0
    if (horizon - from <= untilEnd) segs.push([from, horizon, s0])
    else {
      segs.push([from, from + Math.max(0, untilEnd), s0])
      if (this.loop) segs.push([from + Math.max(0, untilEnd), horizon, start])
    }
    this.clickNodes = this.clickNodes.filter((c) => c.end > now)
    for (const [ca, cb, sa] of segs) {
      const sb = sa + (cb - ca)
      const k0 = Math.ceil((sa - g.firstDownbeat) / g.period - 1e-9)
      const k1 = Math.floor((sb - g.firstDownbeat) / g.period - 1e-9)
      for (let k = k0; k <= k1; k++) {
        const tb = g.firstDownbeat + k * g.period
        if (tb < start || tb >= end) continue
        const ct = ca + (tb - sa)
        if (ct < from - 1e-6) continue
        const accent = ((k % g.beatsPerBar) + g.beatsPerBar) % g.beatsPerBar === 0
        const o = ctx.createOscillator()
        const env = ctx.createGain()
        o.frequency.value = accent ? 1760 : 1100
        env.gain.setValueAtTime(accent ? 0.5 : 0.3, ct)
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
    if (!this.playing) return
    this.pausedAt = this.currentTime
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
    this.stopSource()
    this.buffer = null
    this.playing = false
  }

  private stopSource() {
    this.stopClicks()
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
