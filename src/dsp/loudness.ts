/**
 * Lautheit messen (LUFS nach ITU-R BS.1770-4 / EBU R128) und den fertigen Mix auf eine
 * Ziel-Lautheit bringen (z.B. -14 LUFS für Streaming), mit Limiter gegen Übersteuern.
 * Läuft beim Export im Worker. Prüfstand: scripts/eval-mix.ts
 */

/** Grenze für Spitzen nach dem Limiter (dBFS) */
export const CEILING_DB = -1

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** K-Bewertung (Vorfilter + Hochpass) für beliebige Abtastraten */
function kFilters(sr: number): [Biquad, Biquad] {
  let K = Math.tan((Math.PI * 1681.974450955533) / sr)
  const Vh = Math.pow(10, 3.999843853973347 / 20)
  const Vb = Math.pow(Vh, 0.4996667741545416)
  let Q = 0.7071752369554196
  let a0 = 1 + K / Q + K * K
  const shelf = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  }
  K = Math.tan((Math.PI * 38.13547087602444) / sr)
  Q = 0.5003270373238773
  a0 = 1 + K / Q + K * K
  const hp = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 }
  return [shelf, hp]
}

/**
 * Integrierte Lautheit in LUFS. Optional mit Verstärkung `gain` (fest) und Verlauf `curve`
 * (pro Sample), ohne das Signal zu kopieren.
 */
export function integratedLoudness(channels: Float32Array[], sr: number, gain = 1, curve?: Float32Array): number {
  const n = channels[0]?.length ?? 0
  const sub = Math.round(sr * 0.1)
  const nSub = Math.floor(n / sub)
  if (nSub < 4) return -Infinity
  const power = new Float64Array(nSub)
  const [f1, f2] = kFilters(sr)
  for (const x of channels) {
    let s1 = 0, s2 = 0, t1 = 0, t2 = 0
    for (let b = 0; b < nSub; b++) {
      let acc = 0
      const end = (b + 1) * sub
      for (let i = b * sub; i < end; i++) {
        const v = x[i] * gain * (curve ? curve[i] : 1)
        const y = f1.b0 * v + s1
        s1 = f1.b1 * v - f1.a1 * y + s2
        s2 = f1.b2 * v - f1.a2 * y
        const z = f2.b0 * y + t1
        t1 = f2.b1 * y - f2.a1 * z + t2
        t2 = f2.b2 * y - f2.a2 * z
        acc += z * z
      }
      power[b] += acc
    }
  }
  // 400-ms-Blöcke, alle 100 ms
  const blocks: number[] = []
  for (let b = 0; b + 4 <= nSub; b++) {
    blocks.push((power[b] + power[b + 1] + power[b + 2] + power[b + 3]) / (4 * sub))
  }
  const lufs = (z: number) => -0.691 + 10 * Math.log10(z + 1e-20)
  const abs = blocks.filter((z) => lufs(z) > -70)
  if (!abs.length) return -Infinity
  const relGate = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10
  const gated = abs.filter((z) => lufs(z) > relGate)
  return lufs(gated.reduce((a, b) => a + b, 0) / gated.length)
}

export function peakOf(channels: Float32Array[]): number {
  let m = 0
  for (const x of channels)
    for (let i = 0; i < x.length; i++) {
      const v = x[i] < 0 ? -x[i] : x[i]
      if (v > m) m = v
    }
  return m
}

/**
 * Verstärkungsverlauf eines Limiters mit Vorausschau (offline: „schaut“ in die Zukunft,
 * dadurch keine Spitze über `ceiling`). Ergebnis pro Sample, mit `gain` multipliziert anwenden.
 */
export function limiterCurve(channels: Float32Array[], sr: number, gain: number, ceilingDb = CEILING_DB): Float32Array {
  const n = channels[0]?.length ?? 0
  const ceil = Math.pow(10, ceilingDb / 20)
  const L = Math.max(1, Math.round(0.0015 * sr))
  const req = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let p = 0
    for (const x of channels) {
      const v = x[i] < 0 ? -x[i] : x[i]
      if (v > p) p = v
    }
    p *= gain
    req[i] = p > ceil ? ceil / p : 1
  }
  // gleitendes Minimum über die nächsten L Samples (Deque)
  const hold = new Float32Array(n)
  const dq = new Int32Array(n)
  let head = 0, tail = 0
  for (let i = n - 1; i >= 0; i--) {
    while (tail > head && req[dq[tail - 1]] >= req[i]) tail--
    dq[tail++] = i
    while (dq[head] > i + L) head++
    hold[i] = req[dq[head]]
  }
  // gleitender Mittelwert über L (weiches Absenken vor der Spitze), dann langsames Loslassen
  const aR = Math.exp(-1 / (0.08 * sr))
  let sum = 0
  let g = 1
  for (let i = 0; i < n; i++) {
    sum += hold[i]
    if (i >= L) sum -= hold[i - L]
    const avg = i >= L - 1 ? sum / L : Math.min(hold[i], sum / (i + 1))
    g = avg < g ? avg : aR * g + (1 - aR) * avg
    req[i] = g
  }
  return req
}

export interface MasterInfo {
  /** Lautheit vor der Anpassung */
  lufsBefore: number
  /** Lautheit danach */
  lufs: number
  /** angewendete Verstärkung (dB) */
  gainDb: number
  /** stärkste Absenkung durch den Limiter (dB) */
  limiterDb: number
  /** Spitzenpegel danach (dBFS) */
  peakDb: number
}

/**
 * Fertigen Mix auf die Ziel-Lautheit bringen (oder nur vor Übersteuern schützen, wenn
 * `target` null ist). Ändert die Kanäle direkt.
 */
export function finalizeMaster(
  channels: Float32Array[],
  sr: number,
  target: number | null,
): { channels: Float32Array[]; info: MasterInfo & Record<string, number> } {
  const before = integratedLoudness(channels, sr)
  let gain = 1
  if (target !== null && isFinite(before)) {
    gain = Math.pow(10, Math.max(-24, Math.min(24, target - before)) / 20)
  }
  let curve = limiterCurve(channels, sr, gain, target === null ? -0.3 : CEILING_DB)
  if (target !== null && isFinite(before)) {
    // Der Limiter nimmt etwas Lautheit weg → bis zu zweimal nachregeln
    for (let k = 0; k < 2; k++) {
      const now = integratedLoudness(channels, sr, gain, curve)
      const miss = target - now
      if (!isFinite(now) || miss < 0.2) break
      gain *= Math.pow(10, Math.min(miss, 4) / 20)
      curve = limiterCurve(channels, sr, gain, CEILING_DB)
    }
  }
  let minG = 1
  for (let i = 0; i < curve.length; i++) if (curve[i] < minG) minG = curve[i]
  for (const x of channels) for (let i = 0; i < x.length; i++) x[i] *= gain * curve[i]
  const after = integratedLoudness(channels, sr)
  const pk = peakOf(channels)
  return {
    channels,
    info: {
      lufsBefore: isFinite(before) ? before : -99,
      lufs: isFinite(after) ? after : -99,
      gainDb: 20 * Math.log10(gain),
      limiterDb: -20 * Math.log10(minG),
      peakDb: 20 * Math.log10(pk + 1e-12),
    },
  }
}
