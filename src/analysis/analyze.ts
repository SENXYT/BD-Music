/**
 * Beat-Analyse: Tempo, Beat-Raster, Takt 1, Taktart, Tonart, Struktur.
 * Reines TypeScript ohne DOM – läuft im Web Worker und in Node (Tests).
 *
 * Zeiten sind relativ zum Anfang des übergebenen Signals (= Zuschnitt-Start).
 */
import type { AnalysisOverrides, BeatSection as Section } from '../storage/types'
import { FFT, chromaMap, cosine, hann, interp, mean, median, melFilterbank, pearson, smooth, std } from './dsp'
import { detectSections } from './structure'

export const ANALYSIS_SR = 22050
/** Untergrenze der Mel-Bänder in dB für Kick/Snare-Hinweise (Vollaussteuerung ≈ +54 dB):
 *  Einsätze aus fast völliger Stille (z.B. Ausläufer im Bassband) sollen nicht als riesige
 *  Sprünge zählen. Für das Timing (Gesamt-Onset) bleibt die tiefe Grenze −80 dB. */
const DB_FLOOR = -10
const N_FFT = 2048
const HOP = 512
const MEL_BANDS = 64

export interface Features {
  sr: number
  fps: number
  duration: number
  nFrames: number
  onset: Float64Array
  lowOnset: Float64Array
  midOnset: Float64Array
  /** Flux > 5 kHz (Hi-Hats) */
  highOnset: Float64Array
  energyDb: Float64Array
  lowDb: Float64Array
  /** 400–4000 Hz: Melodien, Stimmen, Akkorde */
  midDb: Float64Array
  highDb: Float64Array
  /** nFrames × 12, Betragssummen pro Tonklasse */
  chroma: Float32Array
  /** nFrames × 12, nur Bassbereich (30–250 Hz) */
  bassChroma: Float32Array
  /** nFrames × BANDS, Klangfarbe: Pegel (dB) in 8 groben Mel-Bändern (30 Hz – 8 kHz) */
  bandsDb: Float32Array
}

/** Anzahl der groben Bänder in `bandsDb` */
export const BANDS = 8

export type { SectionKind, BeatSection as Section, AnalysisOverrides } from '../storage/types'

export interface KeyResult {
  tonic: number
  mode: 'major' | 'minor'
  label: string
  confidence: number
}

export interface RawAnalysis {
  bpm: number
  detectedBpm: number
  beatPeriod: number
  /** erster Schlag des Rasters (Sekunden, relativ) */
  firstBeat: number
  /** Beginn von Takt 1 (Sekunden, relativ, kann minimal negativ sein) */
  firstDownbeat: number
  beatsPerBar: 3 | 4
  barCount: number
  key: KeyResult
  sections: Section[]
  entryBar: number
  confidence: { tempo: number; downbeat: number }
}

// ---------------------------------------------------------------- Merkmale

export function computeFeatures(x: Float32Array, sr: number, onProgress?: (p: number) => void): Features {
  // auf Spitze 1 normalisieren
  let peak = 0
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]))
  const g = peak > 0 ? 1 / peak : 1

  const nFrames = Math.floor(x.length / HOP) + 1
  const fft = new FFT(N_FFT)
  const win = hann(N_FFT)
  const mel = melFilterbank(N_FFT, sr, MEL_BANDS, 30, Math.min(8000, sr / 2))
  const nBins = N_FFT / 2 + 1
  const binHz = sr / N_FFT
  const lowBins = Math.floor(150 / binHz)
  const highBin = Math.ceil(5000 / binHz)
  const midLoBin = Math.ceil(400 / binHz)
  const midHiBin = Math.ceil(4000 / binHz)
  const lowBands = mel.map((m, i) => (m.center < 150 ? i : -1)).filter((i) => i >= 0)
  const midBands = mel.map((m, i) => (m.center >= 1500 && m.center <= 5000 ? i : -1)).filter((i) => i >= 0)
  const highBands = mel.map((m, i) => (m.center > 5000 ? i : -1)).filter((i) => i >= 0)

  const onset = new Float64Array(nFrames)
  const lowOnset = new Float64Array(nFrames)
  const midOnset = new Float64Array(nFrames)
  const highOnset = new Float64Array(nFrames)
  const energyDb = new Float64Array(nFrames)
  const lowDb = new Float64Array(nFrames)
  const midDb = new Float64Array(nFrames)
  const highDb = new Float64Array(nFrames)
  const chroma = new Float32Array(nFrames * 12)
  const bassChroma = new Float32Array(nFrames * 12)
  const bandsDb = new Float32Array(nFrames * BANDS)
  const groupP = new Float64Array(BANDS)
  const perGroup = MEL_BANDS / BANDS

  const re = new Float64Array(N_FFT)
  const im = new Float64Array(N_FFT)
  const power = new Float64Array(nBins)
  let prev = new Float64Array(MEL_BANDS).fill(-80)
  let cur = new Float64Array(MEL_BANDS)
  const half = N_FFT / 2

  for (let t = 0; t < nFrames; t++) {
    const center = t * HOP
    for (let i = 0; i < N_FFT; i++) {
      const idx = center - half + i
      re[i] = idx >= 0 && idx < x.length ? x[idx] * g * win[i] : 0
      im[i] = 0
    }
    fft.transform(re, im)
    let lowP = 0
    let midP = 0
    let highP = 0
    for (let k = 0; k < nBins; k++) {
      const p = re[k] * re[k] + im[k] * im[k]
      power[k] = p
      if (k > 0 && k <= lowBins) lowP += p
      if (k >= midLoBin && k < midHiBin) midP += p
      if (k >= highBin) highP += p
    }
    let total = 0
    groupP.fill(0)
    for (let b = 0; b < MEL_BANDS; b++) {
      const f = mel[b]
      let s = 0
      for (let j = 0; j < f.w.length; j++) s += power[f.start + j] * f.w[j]
      total += s
      groupP[Math.floor(b / perGroup)] += s
      cur[b] = Math.max(-80, 10 * Math.log10(s + 1e-10))
    }
    for (let k = 0; k < BANDS; k++) bandsDb[t * BANDS + k] = 10 * Math.log10(groupP[k] + 1e-10)
    let flux = 0
    for (let b = 0; b < MEL_BANDS; b++) flux += Math.max(0, cur[b] - prev[b])
    onset[t] = t === 0 ? 0 : flux / MEL_BANDS
    let lf = 0
    for (const b of lowBands) lf += Math.max(0, Math.max(DB_FLOOR, cur[b]) - Math.max(DB_FLOOR, prev[b]))
    lowOnset[t] = t === 0 ? 0 : lf / Math.max(1, lowBands.length)
    let mf = 0
    for (const b of midBands) mf += Math.max(0, Math.max(DB_FLOOR, cur[b]) - Math.max(DB_FLOOR, prev[b]))
    midOnset[t] = t === 0 ? 0 : mf / Math.max(1, midBands.length)
    let hf = 0
    for (const b of highBands) hf += Math.max(0, cur[b] - prev[b])
    highOnset[t] = t === 0 ? 0 : hf / Math.max(1, highBands.length)
    energyDb[t] = 10 * Math.log10(total + 1e-10)
    lowDb[t] = 10 * Math.log10(lowP + 1e-10)
    midDb[t] = 10 * Math.log10(midP + 1e-10)
    highDb[t] = 10 * Math.log10(highP + 1e-10)
    const tmp = prev
    prev = cur
    cur = tmp
    if (onProgress && t % 500 === 0) onProgress(t / nFrames)
  }

  tonalFeatures(x, g, sr, nFrames, chroma, bassChroma)

  return {
    sr,
    fps: sr / HOP,
    duration: x.length / sr,
    nFrames,
    onset,
    lowOnset,
    midOnset,
    highOnset,
    energyDb,
    lowDb,
    midDb,
    highDb,
    chroma,
    bassChroma,
    bandsDb,
  }
}

/**
 * Chroma (60–1300 Hz) und Bass-Chroma (30–250 Hz) aus einem um Faktor 4
 * heruntergerechneten Signal: 2048er-FFT bei ~5,5 kHz ergibt ~2,7 Hz Auflösung –
 * nötig, weil Halbtöne im Bass nur wenige Hz auseinanderliegen.
 */
function tonalFeatures(
  x: Float32Array,
  g: number,
  sr: number,
  nFrames: number,
  chroma: Float32Array,
  bassChroma: Float32Array,
) {
  const D = 4
  const lsr = sr / D
  // Tiefpass (gefenstertes Sinc, 1,3 kHz) vor dem Heruntertakten
  const taps = 63
  const fc = 1300 / sr
  const h = new Float64Array(taps)
  let hs = 0
  for (let i = 0; i < taps; i++) {
    const m = i - (taps - 1) / 2
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m)
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)))
    hs += h[i]
  }
  const n = Math.floor(x.length / D)
  const y = new Float64Array(n)
  const half = (taps - 1) / 2
  for (let i = 0; i < n; i++) {
    const c = i * D
    let acc = 0
    for (let k = 0; k < taps; k++) {
      const idx = c + k - half
      if (idx >= 0 && idx < x.length) acc += x[idx] * h[k]
    }
    y[i] = (acc / hs) * g
  }
  const fft = new FFT(N_FFT)
  const win = hann(N_FFT)
  const nBins = N_FFT / 2 + 1
  const cmap = chromaMap(N_FFT, lsr, 60, 1300)
  const bmap = chromaMap(N_FFT, lsr, 30, 250)
  const re = new Float64Array(N_FFT)
  const im = new Float64Array(N_FFT)
  const hop = HOP / D
  for (let t = 0; t < nFrames; t++) {
    const center = t * hop
    for (let i = 0; i < N_FFT; i++) {
      const idx = center - N_FFT / 2 + i
      re[i] = idx >= 0 && idx < n ? y[idx] * win[i] : 0
      im[i] = 0
    }
    fft.transform(re, im)
    for (let k = 1; k < nBins; k++) {
      const pc = cmap[k]
      const bc = bmap[k]
      if (pc < 0 && bc < 0) continue
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k])
      if (pc >= 0) chroma[t * 12 + pc] += mag
      if (bc >= 0) bassChroma[t * 12 + bc] += mag
    }
  }
}

// ---------------------------------------------------------------- Tempo

function autocorr(env: Float64Array, maxLag: number): Float64Array {
  const m = mean(env)
  const x = env.map((v) => v - m)
  const ac = new Float64Array(maxLag + 1)
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0
    for (let i = lag; i < x.length; i++) s += x[i] * x[i - lag]
    ac[lag] = s
  }
  const a0 = ac[0] || 1
  for (let i = 0; i <= maxLag; i++) ac[i] /= a0
  return ac
}

/** Grobe Tempo-Schätzung über Autokorrelation mit Vorliebe für ~100 BPM. */
export function estimateTempo(f: Features): { bpm: number; strength: number } {
  const env = smooth(f.onset, 1)
  const maxLag = Math.ceil(f.fps * 4 * (60 / 50))
  const ac = autocorr(env, Math.min(maxLag, env.length - 1))
  let best = 0
  let bestBpm = 100
  for (let bpm = 55; bpm <= 200; bpm += 0.25) {
    const lag = (60 * f.fps) / bpm
    if (4 * lag >= ac.length) continue
    const s = interp(ac, lag) + 0.5 * interp(ac, 2 * lag) + 0.25 * interp(ac, 4 * lag)
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.9) ** 2)
    const v = s * prior
    if (v > best) {
      best = v
      bestBpm = bpm
    }
  }
  return { bpm: bestBpm, strength: best }
}

function gridScore(env: Float64Array, fps: number, period: number, phase: number, dur: number): number {
  let s = 0
  let n = 0
  for (let t = phase; t < dur; t += period) {
    s += interp(env, t * fps)
    n++
  }
  return n ? s / n : 0
}

/** Starres Beat-Raster: beste Periode + Phase in der Nähe des Schätzwerts. */
export function fitGrid(f: Features, bpm: number, fixedPeriod = false) {
  const env = smooth(f.onset, 1)
  const dur = f.duration
  const p0 = 60 / bpm
  // Mel-Flux mit 2048er-Fenster meldet Anschläge im Mittel ~1 Frame zu früh (an Test-Beats gemessen)
  const lagFix = -1 / f.fps
  let best = { period: p0, phase: 0, score: -Infinity }
  const search = (periods: number[], phases: (p: number) => number[]) => {
    for (const p of periods) {
      for (const ph of phases(p)) {
        if (ph < 0) continue
        const s = gridScore(env, f.fps, p, ph, dur)
        if (s > best.score) best = { period: p, phase: ph, score: s }
      }
    }
  }
  const range = (a: number, b: number, step: number) => {
    const out: number[] = []
    for (let v = a; v <= b + 1e-12; v += step) out.push(v)
    return out
  }
  const coarsePeriods = fixedPeriod ? [p0] : range(p0 * 0.985, p0 * 1.015, p0 * 0.0005)
  search(coarsePeriods, (p) => range(0, p - p / 48, p / 48))
  const c = best
  const finePeriods = fixedPeriod ? [p0] : range(c.period * 0.999, c.period * 1.001, c.period * 0.00005)
  search(finePeriods, (p) => range(Math.max(0, c.phase - p / 48), c.phase + p / 48, p / 480))

  // Gesamtstärke relativ zum Mittelwert der Hüllkurve
  const strength = best.score / (mean(env) || 1)
  return { period: best.period, phase: Math.max(0, best.phase - lagFix), strength }
}

// ---------------------------------------------------------------- Tonart

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

export function keyLabel(tonic: number, mode: 'major' | 'minor') {
  return NOTE_NAMES[tonic] + (mode === 'minor' ? 'm' : '')
}

/**
 * Tonart über Chroma-Profile. Paralleles Dur/Moll ist oft mehrdeutig – darum zählt
 * zusätzlich der Basston am Anfang jeder 4-Takt-Phrase, und Moll bekommt (Rap-typisch)
 * einen kleinen Bonus.
 */
export function estimateKey(f: Features, phraseBars: [number, number][] = []): KeyResult {
  const total = new Float64Array(12)
  const eMed = median(Array.from(f.energyDb))
  for (let t = 0; t < f.nFrames; t++) {
    if (f.energyDb[t] < eMed - 20) continue
    let mx = 0
    for (let c = 0; c < 12; c++) mx = Math.max(mx, f.chroma[t * 12 + c])
    if (mx <= 0) continue
    for (let c = 0; c < 12; c++) total[c] += f.chroma[t * 12 + c] / mx
  }
  const bassStart = new Float64Array(12)
  for (const [a, b] of phraseBars) {
    const f0 = Math.max(0, Math.floor(a * f.fps))
    const f1 = Math.min(f.nFrames, Math.floor(b * f.fps))
    for (let t = f0; t < f1; t++) {
      let sum = 0
      let mx = 0
      for (let c = 0; c < 12; c++) {
        sum += f.bassChroma[t * 12 + c]
        mx = Math.max(mx, f.bassChroma[t * 12 + c])
      }
      if (sum <= 0) continue
      // Gewicht nach „Tonhaftigkeit“: klarer Basston zählt viel, Kick-Schläge (breitbandig) kaum
      const w = (mx / sum) ** 4
      for (let c = 0; c < 12; c++) bassStart[c] += (w * f.bassChroma[t * 12 + c]) / sum
    }
  }
  const bMax = Math.max(...bassStart) || 1
  for (let c = 0; c < 12; c++) bassStart[c] /= bMax
  dbg('bass', NOTE_NAMES.map((n, i) => `${n}:${bassStart[i].toFixed(2)}`).join(' '))
  const tm = Math.max(...total) || 1
  dbg('chroma', NOTE_NAMES.map((n, i) => `${n}:${(total[i] / tm).toFixed(2)}`).join(' '))

  const scores: { tonic: number; mode: 'major' | 'minor'; r: number }[] = []
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const [mode, prof] of [
      ['major', KK_MAJOR],
      ['minor', KK_MINOR],
    ] as const) {
      const rot = Array.from({ length: 12 }, (_, i) => prof[(i - tonic + 12) % 12])
      const r = pearson(total, rot) + 0.3 * bassStart[tonic] + (mode === 'minor' ? 0.04 : 0)
      scores.push({ tonic, mode, r })
    }
  }
  scores.sort((a, b) => b.r - a.r)
  dbg('key', scores.slice(0, 4).map((x) => `${keyLabel(x.tonic, x.mode)}:${x.r.toFixed(3)}`).join(' '))
  const b = scores[0]
  const conf = Math.max(0, Math.min(1, (b.r - scores[1].r) * 4 + 0.3))
  return { tonic: b.tonic, mode: b.mode, label: keyLabel(b.tonic, b.mode), confidence: conf }
}

// ---------------------------------------------------------------- Takt 1

function windowMax(a: Float64Array, center: number, r: number) {
  let m = 0
  for (let i = Math.max(0, center - r); i <= Math.min(a.length - 1, center + r); i++) m = Math.max(m, a[i])
  return m
}

function frameMean(a: Float64Array, t0: number, t1: number, fps: number) {
  const a0 = Math.max(0, Math.floor(t0 * fps))
  const a1 = Math.min(a.length, Math.max(a0 + 1, Math.floor(t1 * fps)))
  return mean(a, a0, a1)
}

function chromaMean(f: Features, t0: number, t1: number): Float64Array {
  const out = new Float64Array(12)
  const a0 = Math.max(0, Math.floor(t0 * f.fps))
  const a1 = Math.min(f.nFrames, Math.max(a0 + 1, Math.floor(t1 * f.fps)))
  for (let t = a0; t < a1; t++) for (let c = 0; c < 12; c++) out[c] += f.chroma[t * 12 + c]
  return out
}

interface BeatCues {
  kick: number[]
  mid: number[]
  harm: number[]
  energy: number[]
}

function beatCues(f: Features, beats: number[], period: number): BeatCues {
  const r = 2
  const kick: number[] = []
  const mid: number[] = []
  const harm: number[] = []
  const energy: number[] = []
  let prevChroma: Float64Array | null = null
  for (const b of beats) {
    const fr = Math.round(b * f.fps)
    kick.push(windowMax(f.lowOnset, fr, r))
    mid.push(windowMax(f.midOnset, fr, r))
    const ch = chromaMean(f, b, b + period)
    harm.push(prevChroma ? 1 - cosine(prevChroma, ch) : 0)
    prevChroma = ch
    energy.push(frameMean(f.energyDb, b, b + period, f.fps))
  }
  return { kick, mid, harm, energy }
}

function phaseMeans(v: number[], m: number, offset = 0): number[] {
  const sums = new Array(m).fill(0)
  const cnt = new Array(m).fill(0)
  v.forEach((x, i) => {
    const p = (((i - offset) % m) + m) % m
    sums[p] += x
    cnt[p]++
  })
  return sums.map((s, i) => (cnt[i] ? s / cnt[i] : 0))
}

function zs(v: number[]): number[] {
  const m = mean(v)
  const s = std(v) || 1
  return v.map((x) => (x - m) / s)
}

/** Bewertet für Taktart m jede mögliche Lage von Takt 1. */
function downbeatScores(c: BeatCues, m: number): number[] {
  const kick = zs(phaseMeans(c.kick, m))
  const harm = zs(phaseMeans(c.harm, m))
  // Energiesprung über einen Takt: Abschnitte beginnen auf Takt 1
  const jump = c.energy.map((_, i) => {
    if (i < m || i + m > c.energy.length) return 0
    return Math.max(0, mean(c.energy, i, i + m) - mean(c.energy, i - m, i))
  })
  const jz = zs(phaseMeans(jump, m))
  let back = new Array(m).fill(0)
  if (m === 4) {
    const mid = phaseMeans(c.mid, 4)
    back = zs([0, 1, 2, 3].map((p) => mid[(p + 1) % 4] + mid[(p + 3) % 4] - mid[p] - mid[(p + 2) % 4]))
  }
  return kick.map((_, p) => 1.0 * kick[p] + 1.0 * harm[p] + 0.8 * jz[p] + 0.4 * back[p])
}

// ---------------------------------------------------------------- Gesamt

export function snapBpm(bpm: number) {
  const r = Math.round(bpm)
  return Math.abs(bpm - r) < 0.12 ? r : Math.round(bpm * 10) / 10
}

/**
 * Halbtempo-Falle (Trap): Kick/Snare klingen wie 70 BPM, Produzenten zählen aber 140.
 * Erkennungszeichen: Hi-Hats auf den 16tel-Zwischenpositionen fast so stark wie auf den 8teln.
 */
function resolveHalfTime(f: Features, bpm: number): number {
  if (bpm >= 82) return bpm
  const g = fitGrid(f, bpm)
  const hi = smooth(f.highOnset, 1)
  let on = 0
  let off = 0
  for (let t = g.phase; t < f.duration - g.period; t += g.period) {
    on += interp(hi, t * f.fps) + interp(hi, (t + g.period / 2) * f.fps)
    off += interp(hi, (t + g.period / 4) * f.fps) + interp(hi, (t + (3 * g.period) / 4) * f.fps)
  }
  dbg('halftime', { bpm, ratio: off / (on || 1) })
  return on > 0 && off / on > 0.6 ? bpm * 2 : bpm
}

function dbg(...a: unknown[]) {
  if ((globalThis as { __ANALYSIS_DEBUG?: boolean }).__ANALYSIS_DEBUG) console.log('   ·', ...a)
}

/**
 * Taktindizes (0-basiert), an denen 4-Takt-Phrasen beginnen. Abschnitte beginnen auf
 * Phrasenanfängen; ein angeschnittener erster Abschnitt (Länge kein Vielfaches von 4)
 * wird von seinem Ende her eingeteilt.
 */
function phraseStarts(sections: Section[], barCount: number): number[] {
  if (!sections.length) return Array.from({ length: Math.ceil(barCount / 4) }, (_, i) => i * 4)
  const out: number[] = []
  sections.forEach((sec, idx) => {
    const a = sec.startBar - 1
    const b = Math.min(barCount, sec.endBar - 1)
    if (idx === 0 && sections.length > 1 && (b - a) % 4 !== 0) {
      for (let i = b - 4; i >= a; i -= 4) out.push(i)
    } else {
      for (let i = a; i < b; i += 4) out.push(i)
    }
  })
  return out.sort((x, y) => x - y)
}

/** Abschnitte der automatischen Analyse (in Sekunden) auf ein anderes Takt-Raster übertragen. */
function mapSections(auto: RawAnalysis, firstDownbeat: number, barLen: number, barCount: number): Section[] {
  if (barCount <= 0) return []
  const autoLen = auto.beatPeriod * auto.beatsPerBar
  const toBar = (autoBar: number) => {
    const t = auto.firstDownbeat + (autoBar - 1) * autoLen
    return Math.max(1, Math.min(barCount + 1, Math.round((t - firstDownbeat) / barLen) + 1))
  }
  const out: Section[] = []
  auto.sections.forEach((sec, i) => {
    const startBar = i === 0 ? 1 : toBar(sec.startBar)
    const endBar = i === auto.sections.length - 1 ? barCount + 1 : toBar(sec.endBar)
    if (endBar > startBar) out.push({ ...sec, startBar, endBar })
  })
  // lückenlos halten
  for (let i = 1; i < out.length; i++) out[i].startBar = out[i - 1].endBar
  return out
}

export function analyzeFeatures(f: Features, o: AnalysisOverrides = {}): RawAnalysis {
  const est = estimateTempo(f)
  const base = resolveHalfTime(f, est.bpm)
  const factor = o.tempoFactor ?? 1
  let grid = fitGrid(f, base * factor)
  const detectedBpm = snapBpm(60 / fitGrid(f, base).period)
  let bpm = snapBpm(60 / grid.period)
  // Auf glatte BPM eingerastet → Phase mit exakter Periode neu bestimmen
  if (Number.isInteger(bpm)) grid = fitGrid(f, bpm, true)
  const period = 60 / bpm
  let firstBeat = grid.phase % period
  // ein Schlag kurz vor 0 (Zuschnitt minimal zu spät) zählt als Schlag bei ~0
  if (firstBeat > period - 0.06) firstBeat -= period

  const beats: number[] = []
  for (let t = firstBeat; t < f.duration; t += period) beats.push(t)
  const cues = beatCues(f, beats, period)

  // Taktart
  const s4 = downbeatScores(cues, 4)
  const s3 = downbeatScores(cues, 3)
  const best4 = Math.max(...s4)
  const best3 = Math.max(...s3)
  const autoMeter: 3 | 4 = best3 > best4 * 1.35 && best3 > 1.2 ? 3 : 4
  dbg('downbeat s4', s4.map((v) => v.toFixed(2)), 's3', s3.map((v) => v.toFixed(2)))
  const m = o.beatsPerBar ?? autoMeter
  const sc = m === 4 ? s4 : s3
  let phase = sc.indexOf(Math.max(...sc))
  const sorted = [...sc].sort((a, b) => b - a)
  const dbConf = Math.max(0, Math.min(1, (sorted[0] - sorted[1]) / 2))
  phase = (((phase + (o.downbeatShift ?? 0)) % m) + m) % m

  const barLen = period * m
  let firstDownbeat = beats[phase] ?? firstBeat
  // frühestmöglichen Takt 1 nehmen (Auftakt vor Takt 1 ignorieren)
  while (firstDownbeat - barLen >= -0.06) firstDownbeat -= barLen
  const barCount = Math.max(0, Math.floor((f.duration - firstDownbeat + 0.25 * barLen) / barLen))
  const bars = Array.from({ length: barCount }, (_, i) => firstDownbeat + i * barLen)

  // Korrekturen (½×/2×, Takt 1 verschieben, Taktart) ändern nur das Raster. Tonart und
  // Abschnitte kommen immer aus der automatischen Analyse; die Abschnitte werden nur auf
  // das neue Raster übertragen (sonst zerfällt z.B. bei 2× alles in viele Parts ohne Hook).
  const hasOverrides = (o.tempoFactor ?? 1) !== 1 || o.beatsPerBar !== undefined || (o.downbeatShift ?? 0) !== 0
  let sections: Section[] = []
  let key: KeyResult
  if (hasOverrides) {
    const auto = analyzeFeatures(f)
    key = auto.key
    sections = mapSections(auto, firstDownbeat, barLen, barCount)
  } else {
    if (barCount > 0) {
      sections = detectSections(f, bars, barLen, dbg)
    }
    key = estimateKey(f, phraseStarts(sections, barCount).map((i) => [bars[i], bars[i] + barLen] as [number, number]))
  }
  const intro = sections[0]?.kind === 'intro' ? sections[0] : null
  const entryBar = intro ? intro.endBar : 1

  return {
    bpm,
    detectedBpm,
    beatPeriod: period,
    firstBeat,
    firstDownbeat,
    beatsPerBar: m,
    barCount,
    key,
    sections,
    entryBar,
    confidence: { tempo: Math.max(0, Math.min(1, (grid.strength - 1) / 2)), downbeat: dbConf },
  }
}
