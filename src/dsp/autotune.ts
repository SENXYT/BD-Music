/**
 * Autotune: Tonhöhe der Stimme erkennen und auf den nächsten Ton der Tonart ziehen.
 *
 * 1. Tonhöhe (YIN) auf einem verkleinerten Signal (~11–12 kHz), alle ~8 ms.
 * 2. Ziel = nächster Ton der Tonleiter (Dur/Moll aus der Beat-Analyse, sonst alle 12 Töne).
 *    „Hart“ springt sofort auf den Ton (Trap-/Robot-Effekt), „Sanft“ zieht langsam hin
 *    und lässt Vibrato und Gleiten drin.
 * 3. Verschieben per TD-PSOLA: kurze Stücke (2 Perioden) werden im neuen Abstand wieder
 *    übereinandergelegt. Die Klangfarbe (Formanten) bleibt so ungefähr erhalten.
 *
 * Läuft im Worker (src/dsp/worker.ts). Prüfstand: scripts/eval-mix.ts
 */

export type ScaleMode = 'major' | 'minor' | 'chromatic'
export interface Scale {
  /** Grundton 0 = C … 11 = H */
  tonic: number
  mode: ScaleMode
}

const STEPS: Record<ScaleMode, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
}

export interface PitchTrack {
  /** Abstand der Messpunkte in Samples (Original-Rate) */
  hop: number
  /** Grundfrequenz je Messpunkt in Hz, 0 = stimmlos/Pause */
  f0: Float32Array
}

/** Zweifacher Biquad-Tiefpass (gegen Aliasing vor dem Verkleinern) */
function lowpass(x: Float32Array, sr: number, fc: number): Float32Array {
  const w = (2 * Math.PI * fc) / sr
  const cs = Math.cos(w)
  const al = Math.sin(w) / (2 * Math.SQRT1_2)
  const a0 = 1 + al
  const b0 = (1 - cs) / 2 / a0
  const b1 = (1 - cs) / a0
  const b2 = b0
  const a1 = (-2 * cs) / a0
  const a2 = (1 - al) / a0
  const out = new Float32Array(x.length)
  let s1 = 0, s2 = 0, t1 = 0, t2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    const y = b0 * v + s1
    s1 = b1 * v - a1 * y + s2
    s2 = b2 * v - a2 * y
    const z = b0 * y + t1
    t1 = b1 * y - a1 * z + t2
    t2 = b2 * y - a2 * z
    out[i] = z
  }
  return out
}

/** Tonhöhe mit YIN. Bereich 70–1000 Hz. */
export function detectPitch(x: Float32Array, sr: number): PitchTrack {
  const D = Math.max(1, Math.round(sr / 11500))
  const srd = sr / D
  const filtered = D > 1 ? lowpass(x, sr, srd * 0.42) : x
  const n = Math.floor(filtered.length / D)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) y[i] = filtered[i * D]

  const W = Math.round(0.032 * srd)
  const tauMin = Math.max(2, Math.floor(srd / 1000))
  const tauMax = Math.ceil(srd / 70)
  const hopD = Math.max(1, Math.round(0.008 * srd))
  const frames = Math.max(0, Math.floor((n - W - tauMax) / hopD) + 1)
  const f0 = new Float32Array(frames)
  const rms = new Float32Array(frames)
  const d = new Float64Array(tauMax + 2)
  let maxRms = 0
  for (let f = 0; f < frames; f++) {
    const o = f * hopD
    let e = 0
    for (let j = 0; j < W; j++) e += y[o + j] * y[o + j]
    rms[f] = Math.sqrt(e / W)
    if (rms[f] > maxRms) maxRms = rms[f]
  }
  const gate = Math.max(maxRms * 0.03, 1e-4)
  for (let f = 0; f < frames; f++) {
    if (rms[f] < gate) continue
    const o = f * hopD
    // Differenzfunktion
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0
      for (let j = 0; j < W; j++) {
        const v = y[o + j] - y[o + j + tau]
        s += v * v
      }
      d[tau] = s
    }
    // kumulativ normiert (CMNDF)
    let run = 0
    let best = -1
    let bestVal = 1
    let globalTau = -1
    let globalVal = Infinity
    for (let tau = 1; tau <= tauMax; tau++) {
      run += d[tau]
      d[tau] = run > 0 ? (d[tau] * tau) / run : 1
    }
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < globalVal) {
        globalVal = d[tau]
        globalTau = tau
      }
      if (best < 0 && d[tau] < 0.15) {
        // bis zum lokalen Minimum weiter
        let t = tau
        while (t + 1 <= tauMax && d[t + 1] < d[t]) t++
        best = t
        bestVal = d[t]
      }
    }
    if (best < 0) {
      if (globalVal > 0.3) continue
      best = globalTau
      bestVal = globalVal
    }
    if (bestVal > 0.3) continue
    // parabolische Feinbestimmung
    let tauF = best
    if (best > 1 && best < tauMax) {
      const a = d[best - 1], b = d[best], c = d[best + 1]
      const den = a - 2 * b + c
      if (Math.abs(den) > 1e-12) tauF = best + (0.5 * (a - c)) / den
    }
    f0[f] = srd / tauF
  }
  cleanTrack(f0)
  return { hop: hopD * D, f0 }
}

/** Ausreißer glätten: Median über 5 Punkte, Oktavsprünge, vereinzelte Punkte weg */
function cleanTrack(f0: Float32Array) {
  const n = f0.length
  const src = Float32Array.from(f0)
  for (let i = 0; i < n; i++) {
    if (!src[i]) continue
    const win: number[] = []
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < n && src[k]) win.push(src[k])
    win.sort((a, b) => a - b)
    const med = win[Math.floor(win.length / 2)]
    let v = src[i]
    const r = v / med
    if (r > 1.8 && r < 2.2) v /= 2
    else if (r < 0.56 && r > 0.45) v *= 2
    f0[i] = v
  }
  // stimmhafte Stücke kürzer als 3 Punkte entfernen
  let i = 0
  while (i < n) {
    if (!f0[i]) {
      i++
      continue
    }
    let j = i
    while (j < n && f0[j]) j++
    if (j - i < 3) for (let k = i; k < j; k++) f0[k] = 0
    i = j
  }
}

const midiOf = (f: number) => 69 + 12 * Math.log2(f / 440)

/** Nächster Ton der Tonleiter (als MIDI-Zahl, auch Halbtöne dazwischen sind möglich) */
export function nearestNote(midi: number, scale: Scale): number {
  const steps = STEPS[scale.mode]
  let best = Math.round(midi)
  let bestD = Infinity
  for (let m = Math.floor(midi) - 2; m <= Math.ceil(midi) + 2; m++) {
    const pc = (((m - scale.tonic) % 12) + 12) % 12
    if (!steps.includes(pc)) continue
    const dd = Math.abs(m - midi)
    if (dd < bestD) {
      bestD = dd
      best = m
    }
  }
  return best
}

/**
 * Korrektur in Halbtönen je Messpunkt. „Hart“: sofort und voll; „Sanft“: geglättet
 * (Vibrato bleibt), 80 % Stärke.
 */
export function corrections(track: PitchTrack, sr: number, scale: Scale, strength: 'soft' | 'hard'): Float32Array {
  const { f0 } = track
  const n = f0.length
  const c = new Float32Array(n)
  const dt = track.hop / sr
  let prev = NaN
  for (let i = 0; i < n; i++) {
    if (!f0[i]) {
      prev = NaN
      continue
    }
    const m = midiOf(f0[i])
    let target = nearestNote(m, scale)
    // Hysterese: nahe am bisherigen Ton bleiben, damit es nicht zwischen zwei Tönen flattert
    if (!isNaN(prev) && Math.abs(m - prev) < 0.65) target = prev
    prev = target
    c[i] = target - m
  }
  const tau = strength === 'hard' ? 0.006 : 0.07
  const amount = strength === 'hard' ? 1 : 0.8
  const a = Math.exp(-dt / tau)
  const out = new Float32Array(n)
  let s = 0
  for (let i = 0; i < n; i++) {
    // Pausen: Korrektur langsam auf 0 (kein Sprung beim nächsten Einsatz bei „sanft“)
    const want = f0[i] ? c[i] * amount : 0
    if (f0[i] && i > 0 && !f0[i - 1] && strength === 'hard') s = want
    else s = a * s + (1 - a) * want
    out[i] = s
  }
  return out
}

/**
 * Tonhöhe verschieben (TD-PSOLA). `semis[i]` gilt am Messpunkt i·hop. Stimmlose Stellen
 * werden unverändert übernommen.
 */
export function psola(x: Float32Array, sr: number, track: PitchTrack, semis: Float32Array): Float32Array {
  const n = x.length
  const { hop, f0 } = track
  const frames = f0.length
  const frameAt = (t: number) => Math.min(frames - 1, Math.max(0, Math.round(t / hop)))
  const semiAt = (t: number) => {
    const p = t / hop
    const i = Math.floor(p)
    if (i < 0) return semis[0] ?? 0
    if (i >= frames - 1) return semis[frames - 1] ?? 0
    const fr = p - i
    return semis[i] * (1 - fr) + semis[i + 1] * fr
  }
  // Analyse-Marken: im Abstand der lokalen Periode
  const marks: number[] = []
  const periods: number[] = []
  const unvoicedP = Math.round(0.006 * sr)
  let t = 0
  while (t < n) {
    const f = f0[frameAt(t)]
    const P = f ? Math.round(sr / f) : unvoicedP
    marks.push(t)
    periods.push(f ? P : 0)
    t += P
  }
  const out = new Float32Array(n)
  const wsum = new Float32Array(n)
  const addGrain = (center: number, src: number, P: number) => {
    for (let j = -P; j <= P; j++) {
      const o = center + j
      const s = src + j
      if (o < 0 || o >= n || s < 0 || s >= n) continue
      const w = 0.5 + 0.5 * Math.cos((Math.PI * j) / P)
      out[o] += x[s] * w
      wsum[o] += w
    }
  }
  let ts = 0
  let k = 0
  while (ts < n) {
    while (k + 1 < marks.length && Math.abs(marks[k + 1] - ts) <= Math.abs(marks[k] - ts)) k++
    const P = periods[k]
    if (P > 0) {
      const ratio = Math.pow(2, semiAt(marks[k]) / 12)
      addGrain(Math.round(ts), marks[k], P)
      ts += P / ratio
    } else {
      // stimmlos: Stück an gleicher Stelle übernehmen
      const c = Math.round(ts)
      addGrain(c, c, unvoicedP)
      ts += unvoicedP
    }
  }
  for (let i = 0; i < n; i++) out[i] = wsum[i] > 0.05 ? out[i] / wsum[i] : x[i]
  return out
}

/** Ganze Kette: Take-Samples → gestimmte Samples */
export function autotune(x: Float32Array, sr: number, scale: Scale, strength: 'soft' | 'hard'): Float32Array {
  const track = detectPitch(x, sr)
  if (!track.f0.some((v) => v > 0)) return Float32Array.from(x)
  const semis = corrections(track, sr, scale, strength)
  return psola(x, sr, track, semis)
}
