/**
 * Eigene Dynamik-Effekte als AudioWorklet: Kompressor, De-Esser, Limiter.
 *
 * Warum selbst gebaut? Der eingebaute DynamicsCompressorNode des Browsers hat eine feste
 * Vorausschau (~6 ms Verzögerung) und eine automatische Lautstärke-Anhebung. Die Verzögerung
 * würde Takes gegen den Beat verschieben (Aufnahme-Sync aus Phase 4). Diese Effekte hier
 * arbeiten ohne Verzögerung und verhalten sich in der Wiedergabe und beim Export gleich.
 *
 * Der Code ist als Text eingebettet (wie beim Mikrofon), damit er auch in der Android-App
 * ohne extra Datei geladen wird. `scripts/eval-mix.ts` testet denselben Text in Node.
 */

export const MIX_WORKLET = `
const LOG = 8.685889638065035 // 20 / ln(10)
const dbOf = (x) => Math.log(x > 1e-9 ? x : 1e-9) * LOG
const coef = (t) => (t > 0 ? Math.exp(-1 / (t * sampleRate)) : 0)

/** Kompressor (vorwärts, Spitzenwert, weiches Knie, ohne Vorausschau) */
class CompProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -20, minValue: -80, maxValue: 0, automationRate: 'k-rate' },
      { name: 'ratio', defaultValue: 3, minValue: 1, maxValue: 30, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 0.005, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0.1, minValue: 0.001, maxValue: 3, automationRate: 'k-rate' },
      { name: 'knee', defaultValue: 6, minValue: 0, maxValue: 24, automationRate: 'k-rate' },
      { name: 'makeup', defaultValue: 0, minValue: -24, maxValue: 24, automationRate: 'k-rate' },
    ]
  }
  constructor() {
    super()
    this.gr = 0
  }
  process(inputs, outputs, p) {
    const inp = inputs[0]
    const out = outputs[0]
    if (!inp || !inp.length) return true
    const T = p.threshold[0], R = p.ratio[0], W = p.knee[0], mk = p.makeup[0]
    const aA = coef(p.attack[0]), aR = coef(p.release[0])
    const n = inp[0].length
    const ch = Math.min(inp.length, out.length)
    let gr = this.gr
    for (let i = 0; i < n; i++) {
      let peak = 0
      for (let c = 0; c < ch; c++) {
        const v = inp[c][i]
        const a = v < 0 ? -v : v
        if (a > peak) peak = a
      }
      const xg = dbOf(peak)
      let yg
      const d = xg - T
      if (2 * d < -W) yg = xg
      else if (W > 0 && 2 * Math.abs(d) <= W) yg = xg + ((1 / R - 1) * (d + W / 2) * (d + W / 2)) / (2 * W)
      else yg = T + d / R
      const xl = xg - yg
      gr = xl > gr ? aA * gr + (1 - aA) * xl : aR * gr + (1 - aR) * xl
      const g = Math.exp((mk - gr) / LOG)
      for (let c = 0; c < ch; c++) out[c][i] = inp[c][i] * g
    }
    this.gr = gr
    return true
  }
}

/** Biquad-Koeffizienten (RBJ) für Tief-/Hochpass */
function biquad(type, f, q) {
  const w = (2 * Math.PI * Math.min(f, sampleRate * 0.45)) / sampleRate
  const cs = Math.cos(w), al = Math.sin(w) / (2 * q)
  const a0 = 1 + al
  let b0, b1, b2
  if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2 }
  else { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2 }
  return [b0 / a0, b1 / a0, b2 / a0, (-2 * cs) / a0, (1 - al) / a0]
}

/**
 * De-Esser: teilt das Signal bei ~6 kHz (Linkwitz-Riley, Summe ist klanglich neutral) und
 * senkt nur den oberen Teil ab, wenn er im Verhältnis zum Gesamtsignal zu stark wird (S, Z, Sch).
 */
class DeessProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'amount', defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'freq', defaultValue: 6000, minValue: 2000, maxValue: 12000, automationRate: 'k-rate' },
    ]
  }
  constructor() {
    super()
    this.f = 0
    this.st = []
    this.eh = 0
    this.ea = 0
    this.red = 0
  }
  process(inputs, outputs, p) {
    const inp = inputs[0]
    const out = outputs[0]
    if (!inp || !inp.length) return true
    const amount = p.amount[0]
    const f = p.freq[0]
    if (f !== this.f) {
      this.f = f
      this.lp = biquad('lp', f, Math.SQRT1_2)
      this.hp = biquad('hp', f, Math.SQRT1_2)
    }
    const ch = Math.min(inp.length, out.length)
    while (this.st.length < ch) this.st.push(new Float64Array(16))
    const lp = this.lp, hp = this.hp
    const n = inp[0].length
    const aAtt = coef(0.0005), aRel = coef(0.04), gAtt = coef(0.0007), gRel = coef(0.03)
    const thr = -2 - 14 * amount
    const maxRed = 2 + 12 * amount
    let eh = this.eh, ea = this.ea, red = this.red
    for (let i = 0; i < n; i++) {
      let pk = 0, ph = 0
      for (let c = 0; c < ch; c++) {
        const s = this.st[c]
        const x = inp[c][i]
        // Tiefpass 2x (Zustände 0..3 und 4..7)
        let y = lp[0] * x + s[0]; s[0] = lp[1] * x - lp[3] * y + s[1]; s[1] = lp[2] * x - lp[4] * y
        let l = lp[0] * y + s[2]; s[2] = lp[1] * y - lp[3] * l + s[3]; s[3] = lp[2] * y - lp[4] * l
        // Hochpass 2x (Zustände 8..11)
        let z = hp[0] * x + s[8]; s[8] = hp[1] * x - hp[3] * z + s[9]; s[9] = hp[2] * x - hp[4] * z
        let h = hp[0] * z + s[10]; s[10] = hp[1] * z - hp[3] * h + s[11]; s[11] = hp[2] * z - hp[4] * h
        s[12] = l
        s[13] = h
        const ax = x < 0 ? -x : x, ah = h < 0 ? -h : h
        if (ax > pk) pk = ax
        if (ah > ph) ph = ah
      }
      ea = pk > ea ? aAtt * ea + (1 - aAtt) * pk : aRel * ea + (1 - aRel) * pk
      eh = ph > eh ? aAtt * eh + (1 - aAtt) * ph : aRel * eh + (1 - aRel) * ph
      let want = 0
      if (amount > 0 && ea > 1e-4) {
        const rel = dbOf(eh / ea)
        want = (rel - thr) * 2
        if (want < 0) want = 0
        else if (want > maxRed) want = maxRed
      }
      red = want > red ? gAtt * red + (1 - gAtt) * want : gRel * red + (1 - gRel) * want
      const g = Math.exp(-red / LOG)
      for (let c = 0; c < ch; c++) {
        const s = this.st[c]
        out[c][i] = s[12] + s[13] * g
      }
    }
    this.eh = eh
    this.ea = ea
    this.red = red
    return true
  }
}

/** Limiter ohne Vorausschau (nur für die Wiedergabe; der Export nutzt einen genaueren mit Vorausschau) */
class LimitProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ceiling', defaultValue: -1, minValue: -24, maxValue: 0, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0.08, minValue: 0.005, maxValue: 2, automationRate: 'k-rate' },
    ]
  }
  constructor() {
    super()
    this.g = 1
    this.gr = 0
    this.n = 0
    this.port.onmessage = () => {}
  }
  process(inputs, outputs, p) {
    const inp = inputs[0]
    const out = outputs[0]
    if (!inp || !inp.length) return true
    const ceil = Math.exp(p.ceiling[0] / LOG)
    const aR = coef(p.release[0])
    const ch = Math.min(inp.length, out.length)
    const n = inp[0].length
    let g = this.g
    let minG = 1
    for (let i = 0; i < n; i++) {
      let peak = 0
      for (let c = 0; c < ch; c++) {
        const v = inp[c][i]
        const a = v < 0 ? -v : v
        if (a > peak) peak = a
      }
      const t = peak > ceil ? ceil / peak : 1
      g = t < g ? t : aR * g + (1 - aR) * t
      if (g < minG) minG = g
      for (let c = 0; c < ch; c++) out[c][i] = inp[c][i] * g
    }
    this.g = g
    // Gain-Reduktion grob melden (für die Anzeige)
    if (minG < 1 - 1e-4) this.gr = Math.max(this.gr, -dbOf(minG))
    if (++this.n >= 64) {
      this.port.postMessage(this.gr)
      this.gr = 0
      this.n = 0
    }
    return true
  }
}

registerProcessor('ss-comp', CompProc)
registerProcessor('ss-deess', DeessProc)
registerProcessor('ss-limit', LimitProc)
`

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>()

/** Effekte in den AudioContext laden. Liefert false, wenn der Browser das nicht kann. */
export function loadMixWorklet(ctx: BaseAudioContext): Promise<boolean> {
  let p = loaded.get(ctx)
  if (!p) {
    p = (async () => {
      if (!ctx.audioWorklet) return false
      const url = URL.createObjectURL(new Blob([MIX_WORKLET], { type: 'application/javascript' }))
      try {
        await ctx.audioWorklet.addModule(url)
        return true
      } catch {
        return false
      } finally {
        URL.revokeObjectURL(url)
      }
    })()
    loaded.set(ctx, p)
  }
  return p
}
