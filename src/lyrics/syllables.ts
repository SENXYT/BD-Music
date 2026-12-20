/**
 * Silbenzähler für Songtexte (Deutsch, mit Ausnahmen für häufige englische Wörter).
 *
 * Regel: Jede Vokalgruppe ist eine Silbe, bekannte Doppellaute (ei, au, ie, …)
 * zählen als eine. Das ist eine Schätzung – für das Gefühl „passt in den Takt“
 * reicht sie. Text in (runden Klammern) gilt als Adlib und zählt nicht mit.
 */

const VOWELS = 'aeiouäöüéèêáàíóúâ'
/** Zwei Vokale, die zusammen EINE Silbe bilden */
const DIPHTHONGS = new Set(['ai', 'au', 'äu', 'ei', 'eu', 'ey', 'ay', 'ie', 'aa', 'ee', 'oo', 'oi', 'oy', 'ou'])

/** Häufige englische Wörter, die die deutsche Regel falsch zählen würde */
const EXCEPTIONS: Record<string, number> = {
  yeah: 1, yeh: 1, ya: 1, yo: 1, you: 1, your: 1, youre: 1, okay: 2, ok: 2,
  life: 1, time: 1, like: 1, nice: 1, hate: 1, game: 1, fame: 1, make: 1, take: 1, smoke: 1,
  dope: 1, wave: 1, vibe: 1, vibes: 1, gone: 1, love: 1, alone: 2, home: 1, more: 1, store: 1,
  sure: 1, are: 1, were: 1, here: 1, there: 1, where: 1, one: 1, done: 1, some: 1, come: 1,
  side: 1, ride: 1, hype: 1, type: 1, style: 1, drive: 1, line: 1, shine: 1, fire: 1, ice: 1,
  price: 1, rhyme: 1, rhymes: 1, cause: 1, because: 2, people: 2, every: 2, face: 1, place: 1,
  space: 1, phone: 1, stage: 1, inside: 2, outside: 2, lifestyle: 2, nightlife: 2, wifey: 2,
  skrrt: 1, brr: 1, prr: 1, hmm: 1, hm: 1, mhm: 2,
}

function isVowel(c: string, next: string | undefined) {
  if (VOWELS.includes(c)) return true
  // y ist Vokal, außer vor einem Vokal (you, yeah, Yacht)
  if (c === 'y') return !(next && VOWELS.includes(next))
  return false
}

/** Silben einer Vokalfolge, z.B. „eue“ (Treue) = eu + e = 2 */
function runSyllables(run: string) {
  let n = 0
  for (let i = 0; i < run.length; ) {
    if (i + 1 < run.length && DIPHTHONGS.has(run.slice(i, i + 2))) i += 2
    else i += 1
    n++
  }
  return n
}

/** Silben eines einzelnen Worts (nur Buchstaben, beliebige Schreibweise) */
export function wordSyllables(raw: string): number {
  if (!raw) return 0
  // Abkürzungen in Großbuchstaben ohne Vokal werden buchstabiert: BMW, DJ, MC, TV
  if (raw.length >= 2 && raw.length <= 4 && raw === raw.toUpperCase() && !/[AEIOUÄÖÜY]/.test(raw)) return raw.length
  const w = raw.toLowerCase().replace(/qu/g, 'qw') // „u“ nach „q“ ist kein Vokal
  const ex = EXCEPTIONS[w]
  if (ex !== undefined) return ex
  let n = 0
  for (let i = 0; i < w.length; ) {
    if (!isVowel(w[i], w[i + 1])) {
      i++
      continue
    }
    let j = i
    while (j < w.length && isVowel(w[j], w[j + 1])) j++
    n += runSyllables(w.slice(i, j))
    i = j
  }
  // Wörter ohne Vokal („pst“, „hm“) sind trotzdem eine Silbe
  return Math.max(1, n)
}

// ---------------------------------------------------------------- Zahlen

const ONES = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']
const TEENS = ['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn']
const TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig']

function under100(n: number): string {
  if (n < 10) return ONES[n]
  if (n < 20) return TEENS[n - 10]
  const t = Math.floor(n / 10)
  const o = n % 10
  return o === 0 ? TENS[t] : `${o === 1 ? 'ein' : ONES[o]}und${TENS[t]}`
}

function under1000(n: number): string {
  if (n < 100) return under100(n)
  const h = Math.floor(n / 100)
  const r = n % 100
  return `${h === 1 ? '' : ONES[h]}hundert${r ? under100(r) : ''}`
}

/** Zahl als deutsches Wort, so wie man sie rappt (1999 = neunzehnhundert…, 187 = hundertsiebenundachtzig) */
export function numberToWords(digits: string): string {
  const n = Number(digits)
  if (digits.length > 4 || !Number.isFinite(n)) return digits.split('').map((d) => ONES[Number(d)]).join(' ')
  if (n < 1000) return under1000(n)
  // Jahreszahlen 1100–1999: „neunzehnhundert…“
  if (n >= 1100 && n < 2000) return `${under100(Math.floor(n / 100))}hundert${n % 100 ? under100(n % 100) : ''}`
  const th = Math.floor(n / 1000)
  const r = n % 1000
  return `${th === 1 ? '' : ONES[th]}tausend${r ? under1000(r) : ''}`
}

// ---------------------------------------------------------------- Zeilen

/** Text ohne Adlibs (alles in runden Klammern) */
export function withoutAdlibs(line: string): string {
  return line.replace(/\([^)]*\)?/g, ' ')
}

/** Silben einer Textzeile (Adlibs in Klammern zählen nicht) */
export function lineSyllables(line: string): number {
  const text = withoutAdlibs(line)
    .replace(/\d+/g, (d) => ` ${numberToWords(d)} `)
    .replace(/&/g, ' und ')
    .replace(/%/g, ' prozent ')
    .replace(/['’`´]/g, '') // geht's → gehts
  let n = 0
  for (const w of text.split(/[^\p{L}]+/u)) n += w ? wordSyllables(w) : 0
  return n
}
