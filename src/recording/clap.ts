/**
 * Klatscher finden: Wer den Beat auf einem anderen Gerät hört (Beat hier stumm), klatscht vor
 * dem Rappen einmal auf die EINS. Die App sucht den Klatscher in der Aufnahme und legt den Take
 * so, dass der Klatscher genau auf einem Taktanfang liegt – dann passt die Aufnahme zum Beat.
 *
 * Ein Klatscher ist das erste laute Ereignis der Aufnahme: steigt sehr schnell an (< 6 ms) und ist
 * nach ~90 ms fast verklungen. Silben klingen länger (der Vokal danach), darum gelten sie nicht.
 */

export interface Clap {
  /** Sekunden ab Dateianfang: Beginn des Klatschers */
  at: number
  /** Sekunden ab Dateianfang: ab hier ist es nach dem Klatscher wieder leise */
  end: number
}

const HOP = 0.0025

/** Hüllkurve (Spitzenwert je 2,5 ms) */
function envelope(x: Float32Array, sr: number): Float32Array {
  const hop = Math.max(1, Math.round(HOP * sr))
  const n = Math.floor(x.length / hop)
  const env = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let m = 0
    const a = i * hop
    for (let k = a; k < a + hop; k++) {
      const v = x[k] < 0 ? -x[k] : x[k]
      if (v > m) m = v
    }
    env[i] = m
  }
  return env
}

export function findClap(samples: Float32Array, sr: number): Clap | null {
  const env = envelope(samples, sr)
  if (env.length < 40) return null
  let top = 0
  for (let i = 0; i < env.length; i++) if (env[i] > top) top = env[i]
  if (top < 0.02) return null
  // erstes Ereignis, das mindestens ein Viertel so laut ist wie das Lauteste der Aufnahme
  const loud = Math.max(0.02, top * 0.25)
  let i = 0
  while (i < env.length && env[i] < loud) i++
  if (i >= env.length) return null
  // Spitze des Ereignisses (innerhalb von 10 ms)
  let p = i
  for (let k = i; k < Math.min(env.length, i + 4); k++) if (env[k] > env[p]) p = k
  const peak = env[p]
  // Vorher leise? (50 ms vor dem Anstieg höchstens ein Viertel der Spitze)
  const pre = Math.round(0.05 / HOP)
  let before = 0
  for (let k = Math.max(0, i - pre); k < Math.max(0, i - 2); k++) before = Math.max(before, env[k])
  if (before > peak * 0.25) return null
  // Schnell verklungen? 90–140 ms nach der Spitze unter 12 % der Spitze
  const a = p + Math.round(0.09 / HOP)
  const b = p + Math.round(0.14 / HOP)
  if (b >= env.length) return null
  let tail = 0
  for (let k = a; k < b; k++) tail = Math.max(tail, env[k])
  if (tail > peak * 0.12) return null
  // genauer Beginn: erstes Sample über 30 % der Spitze
  const hop = Math.max(1, Math.round(HOP * sr))
  const thr = peak * 0.3
  let s0 = Math.max(0, (i - 2) * hop)
  const s1 = Math.min(samples.length, (p + 1) * hop)
  while (s0 < s1 && Math.abs(samples[s0]) < thr) s0++
  // Ende: ab hier 120 ms lang leise (unter 10 % der Spitze)
  const quiet = Math.round(0.12 / HOP)
  let e = p
  let run = 0
  for (let k = p; k < env.length; k++) {
    if (env[k] < peak * 0.1) {
      if (++run >= quiet) {
        e = k - quiet + 1
        break
      }
    } else run = 0
    e = k
  }
  return { at: s0 / sr, end: (e + 1) * HOP }
}

/**
 * Verschiebung (Sekunden), damit der Klatscher auf einem Taktanfang liegt.
 * `clapSong` = Songzeit des Klatschers, wie die App ihn aufgenommen hat. Meist startet man den
 * Beat am anderen Gerät kurz NACH der Aufnahme – dann liegt der Klatscher in Wahrheit etwas früher.
 * Darum wird der Taktanfang gewählt, der `clapSong − 0,4 s` am nächsten liegt.
 */
export function clapShift(clapSong: number, firstDownbeat: number, barLen: number, expectedDelay = 0.4): number {
  const k = Math.round((clapSong - expectedDelay - firstDownbeat) / barLen)
  const target = firstDownbeat + Math.max(0, k) * barLen
  return target - clapSong
}
