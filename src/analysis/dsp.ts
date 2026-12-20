/**
 * Grundbausteine der Signalverarbeitung (ohne DOM, läuft im Worker und in Node).
 */

/** Iterative Radix-2-FFT (in-place) für Länge n = 2^k. */
export class FFT {
  readonly n: number
  private rev: Uint32Array
  private cos: Float64Array
  private sin: Float64Array

  constructor(n: number) {
    if (n & (n - 1)) throw new Error('FFT-Länge muss eine Zweierpotenz sein')
    this.n = n
    const bits = Math.log2(n)
    this.rev = new Uint32Array(n)
    for (let i = 0; i < n; i++) {
      let r = 0
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
      this.rev[i] = r
    }
    this.cos = new Float64Array(n / 2)
    this.sin = new Float64Array(n / 2)
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n)
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n)
    }
  }

  transform(re: Float64Array, im: Float64Array) {
    const n = this.n
    for (let i = 0; i < n; i++) {
      const j = this.rev[i]
      if (j > i) {
        let t = re[i]
        re[i] = re[j]
        re[j] = t
        t = im[i]
        im[i] = im[j]
        im[j] = t
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1
      const step = n / size
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step]
          const wi = this.sin[k * step]
          const a = start + k
          const b = a + half
          const xr = re[b] * wr - im[b] * wi
          const xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr
          im[b] = im[a] - xi
          re[a] += xr
          im[a] += xi
        }
      }
    }
  }
}

export function hann(n: number): Float64Array {
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
  return w
}

const hzToMel = (f: number) => 2595 * Math.log10(1 + f / 700)
const melToHz = (m: number) => 700 * (10 ** (m / 2595) - 1)

/** Dreiecks-Mel-Filterbank: liefert pro Band [Startbin, Gewichte]. */
export function melFilterbank(nFft: number, sr: number, bands: number, fMin: number, fMax: number) {
  const nBins = nFft / 2 + 1
  const binHz = sr / nFft
  const mMin = hzToMel(fMin)
  const mMax = hzToMel(fMax)
  const centers: number[] = []
  for (let i = 0; i < bands + 2; i++) centers.push(melToHz(mMin + ((mMax - mMin) * i) / (bands + 1)))
  const filters: { start: number; w: Float64Array; center: number }[] = []
  for (let b = 0; b < bands; b++) {
    const lo = centers[b]
    const c = centers[b + 1]
    const hi = centers[b + 2]
    const start = Math.max(0, Math.floor(lo / binHz))
    const end = Math.min(nBins - 1, Math.ceil(hi / binHz))
    const w = new Float64Array(end - start + 1)
    for (let k = start; k <= end; k++) {
      const f = k * binHz
      let v = 0
      if (f > lo && f <= c) v = (f - lo) / (c - lo)
      else if (f > c && f < hi) v = (hi - f) / (hi - c)
      w[k - start] = v
    }
    filters.push({ start, w, center: c })
  }
  return filters
}

/** Zuordnung FFT-Bin → Tonklasse (0 = C) für den Chroma-Bereich, -1 = ignorieren. */
export function chromaMap(nFft: number, sr: number, fMin = 60, fMax = 2100): Int8Array {
  const nBins = nFft / 2 + 1
  const map = new Int8Array(nBins).fill(-1)
  for (let k = 1; k < nBins; k++) {
    const f = (k * sr) / nFft
    if (f < fMin || f > fMax) continue
    const midi = 69 + 12 * Math.log2(f / 440)
    map[k] = ((Math.round(midi) % 12) + 12) % 12
  }
  return map
}

export function mean(a: ArrayLike<number>, from = 0, to = a.length): number {
  let s = 0
  for (let i = from; i < to; i++) s += a[i]
  return to > from ? s / (to - from) : 0
}

export function std(a: ArrayLike<number>): number {
  const m = mean(a)
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2
  return Math.sqrt(s / Math.max(1, a.length))
}

export function median(a: number[]): number {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Lineare Interpolation in einem Array an Position x (Index). */
export function interp(a: ArrayLike<number>, x: number): number {
  if (x <= 0) return a[0] ?? 0
  const i = Math.floor(x)
  if (i >= a.length - 1) return a[a.length - 1] ?? 0
  const f = x - i
  return a[i] * (1 - f) + a[i + 1] * f
}

/** Gauß-Glättung (Kernbreite sigma in Samples). */
export function smooth(a: Float64Array, sigma: number): Float64Array {
  const r = Math.ceil(sigma * 3)
  const k: number[] = []
  let ks = 0
  for (let i = -r; i <= r; i++) {
    const v = Math.exp((-0.5 * i * i) / (sigma * sigma))
    k.push(v)
    ks += v
  }
  const out = new Float64Array(a.length)
  for (let i = 0; i < a.length; i++) {
    let s = 0
    for (let j = -r; j <= r; j++) {
      const idx = Math.min(a.length - 1, Math.max(0, i + j))
      s += a[idx] * k[j + r]
    }
    out[i] = s / ks
  }
  return out
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i]
    aa += a[i] * a[i]
    bb += b[i] * b[i]
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0
}

export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const ma = mean(a)
  const mb = mean(b)
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - ma
    const y = b[i] - mb
    ab += x * y
    aa += x * x
    bb += y * y
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0
}
