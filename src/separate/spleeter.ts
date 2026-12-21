/**
 * Vocal-Trennung mit Spleeter (Deezer, MIT-Lizenz) als ONNX-Modell (aus sherpa-onnx).
 *
 * Ablauf:
 *  1. Spektrum (STFT 4096/1024, Hann) beider Kanäle, Betrag der unteren 1024 Bänder (bis 11 kHz)
 *  2. Abschnitte von 512 Frames (~12 s) durch die zwei Netze: Stimme + Begleitung
 *  3. Weiche Maske Stimme = V² / (V² + B²); Abschnitte überlappen 64 Frames und werden überblendet
 *  4. Instrumental = Original × (1 − Maske). Über 11 kHz bleibt das Original (Hi-Hats bleiben brillant).
 *
 * Läuft im Worker. Speicher sparsam: das Spektrum wird pro Abschnitt neu berechnet,
 * die Maske als 8-Bit-Wert gemerkt.
 */
import { FFT } from '../analysis/dsp'

export const SEP_RATE = 44100
const N = 4096
const H = 1024
export const SEP_BINS = 1024
export const SEP_FRAMES = 512
const OVL = 64
const STEP = SEP_FRAMES - OVL
const EPS = 1e-10

/** Netze ausführen: Eingabe [2, 1, 512, 1024] (Kanal, 1, Frame, Band) → Betrags-Schätzungen gleicher Form */
export type RunModels = (input: Float32Array) => Promise<{ vocals: Float32Array; accompaniment: Float32Array }>

class Stft {
  private fft = new FFT(N)
  private win = new Float64Array(N)
  private re = new Float64Array(N)
  private im = new Float64Array(N)
  private left: Float32Array
  private right: Float32Array
  constructor(left: Float32Array, right: Float32Array) {
    this.left = left
    this.right = right
    for (let j = 0; j < N; j++) this.win[j] = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / N)
  }

  get window() {
    return this.win
  }

  /**
   * Spektrum von Frame `f` (beide Kanäle mit einer komplexen FFT: links = Real-, rechts = Imaginärteil).
   * Ergebnis in lr/li/rr/ri für die Bänder 0..N/2.
   */
  frame(f: number, lr: Float64Array, li: Float64Array, rr: Float64Array, ri: Float64Array) {
    const { re, im, win, left, right } = this
    const off = f * H - (N - H)
    const n = left.length
    for (let j = 0; j < N; j++) {
      const s = off + j
      if (s >= 0 && s < n) {
        re[j] = left[s] * win[j]
        im[j] = right[s] * win[j]
      } else {
        re[j] = 0
        im[j] = 0
      }
    }
    this.fft.transform(re, im)
    for (let k = 0; k <= N / 2; k++) {
      const m = (N - k) & (N - 1)
      // Z[k] = L[k] + i R[k];  L = (Z[k] + conj Z[N-k]) / 2,  R = (Z[k] - conj Z[N-k]) / 2i
      lr[k] = (re[k] + re[m]) / 2
      li[k] = (im[k] - im[m]) / 2
      rr[k] = (im[k] + im[m]) / 2
      ri[k] = (re[m] - re[k]) / 2
    }
  }

  /** Inverse für beide Kanäle (Hermitesch ergänzt), Ergebnis mit Fenster in outL/outR (Länge N) */
  inverse(lr: Float64Array, li: Float64Array, rr: Float64Array, ri: Float64Array, outL: Float64Array, outR: Float64Array) {
    const { re, im, win } = this
    // Z = L + iR;  für die Inverse: FFT(conj Z) und wieder konjugieren
    for (let k = 0; k <= N / 2; k++) {
      re[k] = lr[k] - ri[k]
      im[k] = -(li[k] + rr[k])
    }
    for (let k = N / 2 + 1; k < N; k++) {
      const m = N - k
      // L[k] = conj L[m], R[k] = conj R[m]  →  Z[k] = (lr - i li) + i (rr - i ri) = (lr + ri) + i (rr - li)
      re[k] = lr[m] + ri[m]
      im[k] = -(rr[m] - li[m])
    }
    this.fft.transform(re, im)
    for (let j = 0; j < N; j++) {
      outL[j] = (re[j] / N) * win[j]
      outR[j] = (-im[j] / N) * win[j]
    }
  }
}

/**
 * Stimme entfernen. `left`/`right` bei 44,1 kHz. Liefert das Instrumental (gleiche Länge).
 * `onProgress` bekommt 0..1.
 */
export async function removeVocals(
  left: Float32Array,
  right: Float32Array,
  run: RunModels,
  onProgress?: (f: number) => void,
): Promise<{ left: Float32Array; right: Float32Array }> {
  const n = left.length
  const F = Math.floor((n + N - H) / H) + 1
  const stft = new Stft(left, right)
  const half = N / 2 + 1
  const lr = new Float64Array(half)
  const li = new Float64Array(half)
  const rr = new Float64Array(half)
  const ri = new Float64Array(half)

  // ---- 1+2+3: Maske pro Frame/Band/Kanal (8 Bit)
  const mask = new Uint8Array(2 * F * SEP_BINS)
  const segs: number[] = []
  for (let a = 0; a < F; a += STEP) {
    segs.push(a)
    if (a + SEP_FRAMES >= F) break
  }
  const plane = SEP_FRAMES * SEP_BINS
  let tail: Float32Array | null = null
  for (let si = 0; si < segs.length; si++) {
    const a = segs[si]
    const last = si === segs.length - 1
    const input = new Float32Array(2 * plane)
    const frames = Math.min(SEP_FRAMES, F - a)
    for (let t = 0; t < frames; t++) {
      stft.frame(a + t, lr, li, rr, ri)
      const o = t * SEP_BINS
      for (let k = 0; k < SEP_BINS; k++) {
        input[o + k] = Math.hypot(lr[k], li[k])
        input[plane + o + k] = Math.hypot(rr[k], ri[k])
      }
    }
    const { vocals: v, accompaniment: b } = await run(input)
    const nextTail = last ? null : new Float32Array(2 * OVL * SEP_BINS)
    for (let c = 0; c < 2; c++) {
      for (let t = 0; t < frames; t++) {
        const f = a + t
        const o = c * plane + t * SEP_BINS
        const r = (t + 0.5) / OVL
        for (let k = 0; k < SEP_BINS; k++) {
          const vv = v[o + k] * v[o + k]
          const bb = b[o + k] * b[o + k]
          let m = (vv + EPS / 2) / (vv + bb + EPS)
          if (tail && t < OVL) {
            const p = tail[(c * OVL + t) * SEP_BINS + k]
            m = p * (1 - r) + m * r
          }
          if (nextTail && t >= STEP) nextTail[(c * OVL + t - STEP) * SEP_BINS + k] = m
          else mask[(c * F + f) * SEP_BINS + k] = Math.round(m * 255)
        }
      }
    }
    tail = nextTail
    onProgress?.(((si + 1) / segs.length) * 0.92)
  }

  // ---- 4: Instrumental zurückrechnen (Overlap-Add, Summe der Fenster² = 1,5)
  const outL = new Float32Array(n)
  const outR = new Float32Array(n)
  const fl = new Float64Array(N)
  const fr = new Float64Array(N)
  const norm = 1 / 1.5
  for (let f = 0; f < F; f++) {
    stft.frame(f, lr, li, rr, ri)
    const ml = f * SEP_BINS
    const mr = (F + f) * SEP_BINS
    for (let k = 0; k < SEP_BINS; k++) {
      const gl = 1 - mask[ml + k] / 255
      const gr = 1 - mask[mr + k] / 255
      lr[k] *= gl
      li[k] *= gl
      rr[k] *= gr
      ri[k] *= gr
    }
    stft.inverse(lr, li, rr, ri, fl, fr)
    const off = f * H - (N - H)
    const j0 = Math.max(0, -off)
    const j1 = Math.min(N, n - off)
    for (let j = j0; j < j1; j++) {
      outL[off + j] += fl[j] * norm
      outR[off + j] += fr[j] * norm
    }
    if ((f & 511) === 0) onProgress?.(0.92 + (f / F) * 0.08)
  }
  onProgress?.(1)
  return { left: outL, right: outR }
}
