/**
 * Reimvorschläge (Deutsch, auch einfache englische Wörter).
 *
 * Aus der Schreibweise wird eine grobe Lautschrift gebaut (sch → S, ch → X, ei → ai, ie → iː,
 * Auslautverhärtung d → t, -ig → iX, -er → ɐ …). Reim = gleicher betonter Vokal + gleicher Rest.
 * Betont = letzter Vokal, der kein unbetontes Endungs-e ist (machen → a, Leben → e, Nacht → a).
 *
 *  - REIME: gleicher Vokal (und Länge) + gleicher Rest (machen/lachen/Drachen)
 *  - ÄHNLICH: gleiche Vokalfolge, Konsonanten ähnlich (Nacht/Kraft, Leben/Regen)
 *
 * Wortliste: public/reime/de.txt (häufigste zuerst).
 */

type Len = 'L' | 'S' | '?'

interface Tok {
  /** Laut: Vokal (a, e, i, o, u, ö, ü, ai, oi, au, ə, ɐ) oder Konsonant (p, t, k, S, X, N …) */
  s: string
  v: boolean
  len: Len
}

export interface RhymeInfo {
  /** betonter Vokal */
  vowel: string
  len: Len
  /** Laute nach dem betonten Vokal */
  tail: string
  /** Vokalfolge ab dem betonten Vokal (für ähnliche Reime) */
  vowels: string
  /** Konsonanten-Klassen nach dem betonten Vokal */
  cons: string
}

const ACCENTS: Record<string, string> = { é: 'e', è: 'e', ê: 'e', à: 'a', á: 'a', â: 'a', ó: 'o', ò: 'o', ô: 'o', í: 'i', ì: 'i', ú: 'u', ù: 'u', ç: 'c', ñ: 'n' }

function clean(w: string): string {
  return w
    .toLowerCase()
    .replace(/[éèêàáâóòôíìúùçñ]/g, (c) => ACCENTS[c] ?? c)
    .replace(/[^a-zäöüß]/g, '')
}

const VOWEL_GRAPHS: [string, string, Len][] = [
  ['ieh', 'i', 'L'],
  ['ie', 'i', 'L'],
  ['eih', 'ai', 'L'],
  ['ei', 'ai', 'L'],
  ['ai', 'ai', 'L'],
  ['ey', 'ai', 'L'],
  ['ay', 'ai', 'L'],
  ['eu', 'oi', 'L'],
  ['äu', 'oi', 'L'],
  ['oi', 'oi', 'L'],
  ['oy', 'oi', 'L'],
  ['au', 'au', 'L'],
  ['aa', 'a', 'L'],
  ['ee', 'e', 'L'],
  ['oo', 'o', 'L'],
  ['a', 'a', '?'],
  ['e', 'e', '?'],
  ['i', 'i', '?'],
  ['o', 'o', '?'],
  ['u', 'u', '?'],
  ['ä', 'e', '?'],
  ['ö', 'ö', '?'],
  ['ü', 'ü', '?'],
  ['y', 'ü', '?'],
]

const CONS_GRAPHS: [string, string][] = [
  ['tsch', 'tS'],
  ['sch', 'S'],
  ['chs', 'ks'],
  ['ch', 'X'],
  ['ck', 'k'],
  ['qu', 'kv'],
  ['ph', 'f'],
  ['th', 't'],
  ['tz', 'ts'],
  ['dt', 't'],
  ['ng', 'N'],
  ['nk', 'Nk'],
  ['ß', 's'],
  ['z', 'ts'],
  ['x', 'ks'],
  ['v', 'f'],
  ['w', 'v'],
  ['c', 'k'],
]

const isVowelChar = (c: string | undefined) => !!c && 'aeiouäöüy'.includes(c)

function tokenize(w: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  // Englische Endungen: flow/show → o, baby/money → i
  if (/[^aeiouäöü]ow$/.test(w)) w = w.slice(0, -2) + 'oh'
  else if (/[^aeiouäöüy]y$/.test(w) && w.length > 2) w = w.slice(0, -1) + 'ih'
  while (i < w.length) {
    let hit = false
    if (isVowelChar(w[i])) {
      for (const [g, s, len] of VOWEL_GRAPHS) {
        if (w.startsWith(g, i)) {
          let l = len
          i += g.length
          // Dehnungs-h: Vokal + h, danach kein Vokal (sehr, Bahn, Kuh)
          if (w[i] === 'h' && !isVowelChar(w[i + 1])) {
            l = 'L'
            i++
          }
          out.push({ s, v: true, len: l })
          hit = true
          break
        }
      }
    } else {
      for (const [g, s] of CONS_GRAPHS) {
        if (w.startsWith(g, i)) {
          for (const ch of s === 'tS' ? ['t', 'S'] : s === 'ks' ? ['k', 's'] : s === 'kv' ? ['k', 'v'] : s === 'ts' ? ['t', 's'] : s === 'Nk' ? ['N', 'k'] : [s]) {
            out.push({ s: ch, v: false, len: '?' })
          }
          i += g.length
          hit = true
          break
        }
      }
      if (!hit) {
        const c = w[i]
        // h zwischen Vokalen ist stumm (gehen, Ruhe)
        if (c !== 'h' || i === 0) {
          // Doppelkonsonant → einfach, Vokal davor kurz
          const prev = out[out.length - 1]
          if (prev && !prev.v && prev.s === c) {
            const pv = out[out.length - 2]
            if (pv?.v && pv.len === '?') pv.len = 'S'
          } else {
            out.push({ s: c, v: false, len: '?' })
          }
        }
        i++
        hit = true
      }
    }
  }
  return out
}

/** Unbetonte Endungen nach einem e: -e, -en, -er, -el, -em, -es, -et, -ern, -eln, -est, -ens, -ers, -elt, -ert */
const SCHWA_TAIL = /^(|n|r|l|m|s|t|rn|ln|st|ns|rs|lt|rt|nt|nd)$/

const consAfter = (t: Tok[], i: number) => {
  const out: string[] = []
  for (let j = i + 1; j < t.length && !t[j].v; j++) out.push(t[j].s)
  return out
}

function analyze(w: string): Tok[] | null {
  const t = tokenize(w)
  const vowelIdx = t.flatMap((x, i) => (x.v ? [i] : []))
  if (!vowelIdx.length) return null
  // 1. Endungs-e als Schwa markieren, von hinten (machen, anderen, Messer → ɐ). Nie der erste Vokal.
  for (let k = vowelIdx.length - 1; k >= 1; k--) {
    const i = vowelIdx[k]
    if (t[i].s !== 'e' || t[i].len === 'L') break
    const rest = consAfter(t, i).join('')
    const isLast = k === vowelIdx.length - 1
    if (isLast ? !SCHWA_TAIL.test(rest) : !/^(r|l|n|t|d|s)$/.test(rest)) break
    if (isLast && rest === 'r') {
      t[i].s = 'ɐ'
      t.splice(i + 1, 1)
    } else {
      t[i].s = 'ə'
    }
  }
  // 2. Vokal-Länge aus der Silbe: 2+ Konsonanten → kurz, 1 Konsonant + Vokal → lang, Wortende → lang
  for (let i = 0; i < t.length; i++) {
    const x = t[i]
    if (!x.v || x.len !== '?' || x.s === 'ə' || x.s === 'ɐ') continue
    const c = consAfter(t, i)
    const atEnd = i + 1 + c.length >= t.length
    if (c.length === 0) x.len = 'L'
    else if (c.length >= 2 || c[0] === 'N' || c[0] === 'S' || (atEnd && c[0] === 'X')) x.len = 'S'
    else if (!atEnd) x.len = 'L'
  }
  return t
}

const CLASS: Record<string, string> = {
  p: 'P', t: 'P', k: 'P', b: 'B', d: 'B', g: 'B',
  m: 'N', n: 'N', N: 'N',
  f: 'F', v: 'F', s: 'F', S: 'F', X: 'F', j: 'F', h: 'F',
  l: 'L', r: 'L',
}

export function rhymeInfo(word: string): RhymeInfo | null {
  const w = clean(word)
  if (w.length < 1) return null
  const t = analyze(w)
  if (!t) return null
  let si = -1
  const first = t.findIndex((x) => x.v)
  for (let i = t.length - 1; i >= 0; i--) {
    if (!t[i].v || t[i].s === 'ə' || t[i].s === 'ɐ') continue
    // unbetonte Nachsilben -ig, -lich, -isch, -ung überspringen (König, Hoffnung)
    const end = t.slice(i).map((x) => x.s).join('')
    if (i !== first && (end === 'ig' || end === 'iX' || end === 'iS' || end === 'uN')) continue
    si = i
    break
  }
  if (si < 0) si = t.findIndex((x) => x.v)
  const rest = t.slice(si + 1)
  // Auslautverhärtung (Hand → t, Tag → k) und -ig → iX (König, wenig)
  const tail = rest.map((x, i) => {
    if (x.v) return x.s
    const onlyConsAfter = rest.slice(i + 1).every((y) => !y.v)
    if (!onlyConsAfter) return x.s
    if (x.s === 'g') return i === rest.length - 1 && (i > 0 ? rest[i - 1].s : t[si].s) === 'i' ? 'X' : 'k'
    return x.s === 'b' ? 'p' : x.s === 'd' ? 't' : x.s === 'v' ? 'f' : x.s
  })
  // Ergebnis
  const v = t[si]
  return {
    vowel: v.s,
    len: v.len,
    tail: tail.join(''),
    vowels: [v.s, ...rest.filter((x) => x.v).map((x) => x.s)].join('.'),
    cons: tail.map((s) => CLASS[s] ?? (/[əɐaeiouöü]/.test(s) || s.length > 1 ? '.' : 'F')).join(''),
  }
}

const lenOk = (a: Len, b: Len) => a === '?' || b === '?' || a === b

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}

export interface RhymeIndex {
  words: string[]
  info: (RhymeInfo | null)[]
  byVowels: Map<string, number[]>
}

export function buildIndex(words: string[]): RhymeIndex {
  const info = words.map((w) => rhymeInfo(w))
  const byVowels = new Map<string, number[]>()
  info.forEach((x, i) => {
    if (!x) return
    const list = byVowels.get(x.vowels)
    if (list) list.push(i)
    else byVowels.set(x.vowels, [i])
  })
  return { words, info, byVowels }
}

/** Letztes Wort einer Zeile (ohne Adlibs in Klammern, ohne Satzzeichen) */
export function lastWord(line: string): string {
  const words = line
    .replace(/\([^)]*\)?/g, ' ')
    .split(/[^A-Za-zÄÖÜäöüßéèêàáâóòôíìúùçñ'-]+/)
    .map((x) => x.replace(/^['-]+|['-]+$/g, ''))
    .filter(Boolean)
  return words[words.length - 1] ?? ''
}

export function findRhymes(ix: RhymeIndex, word: string, limit = 36): { perfect: string[]; near: string[] } {
  const me = rhymeInfo(word)
  const w = clean(word)
  if (!me || !w) return { perfect: [], near: [] }
  const perfect: string[] = []
  const near: { w: string; score: number; rank: number }[] = []
  const cands = ix.byVowels.get(me.vowels) ?? []
  for (const i of cands) {
    const x = ix.info[i]!
    const cw = ix.words[i]
    if (cw === w || cw.endsWith(w)) continue
    if (x.tail === me.tail && lenOk(x.len, me.len)) {
      if (perfect.length < limit) perfect.push(cw)
      continue
    }
    // ähnlich: Konsonanten-Klassen vergleichen
    const dc = editDistance(x.cons, me.cons)
    const dt = editDistance(x.tail, me.tail)
    if (dc > 1 || dt > 2) continue
    near.push({ w: cw, score: dc * 2 + dt + (lenOk(x.len, me.len) ? 0 : 1), rank: i })
  }
  near.sort((a, b) => a.score - b.score || a.rank - b.rank)
  return { perfect, near: near.slice(0, limit).map((x) => x.w) }
}
