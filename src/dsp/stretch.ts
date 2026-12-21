/**
 * Tempo ändern ohne Tonhöhe zu ändern (WSOLA): Das Signal wird in kurze, überlappende Stücke
 * zerlegt, die mit anderem Abstand wieder zusammengesetzt werden. Jedes Stück wird ein wenig
 * verschoben, bis es am besten zum vorigen passt (sonst klingt es „flatternd“).
 *
 * Für das Üben mit langsamerem/schnellerem Beat. Prüfstand: scripts/eval-mix.ts
 */

/** `rate` = Geschwindigkeit (0,8 = 80 % → Ergebnis ist 1/0,8 so lang) */
export function timeStretch(channels: Float32Array[], sr: number, rate: number): Float32Array[] {
  const inLen = channels[0]?.length ?? 0
  if (!inLen || Math.abs(rate - 1) < 1e-4) return channels.map((c) => Float32Array.from(c))
  const N = sr > 32000 ? 2048 : 1024
  const Hs = N / 2
  const Ha = Hs * rate
  const tol = Math.round(N / 5)
  const outLen = Math.ceil(inLen / rate) + N
  const out = channels.map(() => new Float32Array(outLen))
  const win = new Float32Array(N)
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)

  // Mono-Mischung für die Suche
  const mono = new Float32Array(inLen)
  for (const c of channels) for (let i = 0; i < inLen; i++) mono[i] += c[i] / channels.length

  const corrLen = Hs
  const corr = (a: number, b: number, step: number) => {
    // a = Fortsetzung des vorigen Stücks, b = Kandidat
    let s = 0
    for (let j = 0; j < corrLen; j += step) {
      const ia = a + j
      const ib = b + j
      if (ia < 0 || ib < 0 || ia >= inLen || ib >= inLen) continue
      s += mono[ia] * mono[ib]
    }
    return s
  }

  let prev = 0
  const frames = Math.ceil((inLen + N) / Ha)
  for (let k = 0; k < frames; k++) {
    const nominal = Math.round(k * Ha)
    let pos = nominal
    if (k > 0) {
      const natural = prev + Hs
      let best = nominal
      let bestC = -Infinity
      // grob suchen, dann fein
      for (let d = -tol; d <= tol; d += 8) {
        const c = corr(natural, nominal + d, 4)
        if (c > bestC) {
          bestC = c
          best = nominal + d
        }
      }
      const coarse = best
      for (let d = -8; d <= 8; d++) {
        const c = corr(natural, coarse + d, 2)
        if (c > bestC) {
          bestC = c
          best = coarse + d
        }
      }
      pos = best
    }
    const o = k * Hs
    for (let ch = 0; ch < channels.length; ch++) {
      const src = channels[ch]
      const dst = out[ch]
      for (let j = 0; j < N; j++) {
        const s = pos + j
        const d = o + j
        if (s < 0 || s >= inLen || d >= outLen) continue
        dst[d] += src[s] * win[j]
      }
    }
    prev = pos
    if (nominal > inLen) break
  }
  const len = Math.ceil(inLen / rate)
  return out.map((c) => c.subarray(0, len))
}
