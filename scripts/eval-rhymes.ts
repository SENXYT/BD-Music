/**
 * Prüfstand Reime: npx tsx scripts/eval-rhymes.ts
 * Erwartete Reime müssen unter den Vorschlägen sein, falsche dürfen nicht als REIM kommen.
 */
import { readFileSync } from 'node:fs'
import { buildIndex, findRhymes, lastWord, rhymeInfo } from '../src/lyrics/rhymes'

const words = readFileSync(new URL('../public/reime/de.txt', import.meta.url), 'utf8').split('\n').filter(Boolean)
const t0 = performance.now()
const ix = buildIndex(words)
const ms = performance.now() - t0

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, info = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${info ? ': ' + info : ''}`)
  ok ? pass++ : fail++
}

// [Wort, muss reimen (REIME), darf NICHT als REIM kommen]
const cases: [string, string[], string[]][] = [
  ['machen', ['lachen', 'sachen', 'krachen'], ['machten', 'mache']],
  ['Nacht', ['macht', 'lacht', 'gedacht'], ['kraft', 'nackt']],
  ['Leben', ['geben', 'eben', 'neben', 'schweben'], ['legen']],
  ['Herz', ['schmerz'], ['hertz']],
  ['Geld', ['welt', 'held', 'fällt'], ['gelb']],
  ['Liebe', ['diebe', 'triebe'], ['lippe']],
  ['Zeit', ['weit', 'bereit', 'streit', 'leid'], ['zeig']],
  ['Haus', ['raus', 'aus', 'maus'], ['hass']],
  ['Feuer', ['teuer', 'neuer', 'steuer'], ['feier']],
  ['besser', ['messer'], ['wasser']],
  ['richtig', ['wichtig'], ['ich', 'mich']],
  ['Hoffnung', [], ['zeitung']],
  ['Ahnung', ['planung'], ['zeitung']],
  ['Tag', ['lag', 'mag'], ['dach']],
  ['Hand', ['land', 'stand', 'band'], ['hund']],
  ['Straße', ['maße'], ['masse']],
  ['Bruder', ['luder'], ['butter']],
  ['Flow', ['so', 'froh'], ['flug']],
]
for (const [w, yes, no] of cases) {
  const r = findRhymes(ix, w, 400)
  const missing = yes.filter((y) => !r.perfect.includes(y))
  const wrong = no.filter((n) => r.perfect.includes(n))
  check(`${w}`, !missing.length && !wrong.length, `${r.perfect.slice(0, 8).join(', ')}${missing.length ? ` | fehlt: ${missing.join(', ')}` : ''}${wrong.length ? ` | falsch: ${wrong.join(', ')}` : ''}`)
}
// Ähnliche Reime
const near = findRhymes(ix, 'Nacht', 400).near
check('Nacht ~ Kraft (ähnlich)', near.includes('kraft'), near.slice(0, 8).join(', '))
const near2 = findRhymes(ix, 'Leben', 400).near
check('Leben ~ Regen (ähnlich)', near2.includes('regen') || near2.includes('legen'), near2.slice(0, 8).join(', '))
// Letztes Wort einer Zeile
check('lastWord mit Adlib', lastWord('Ich bin wach die ganze Nacht (yeah)') === 'Nacht')
check('lastWord mit Satzzeichen', lastWord('Was geht, Bruder?!') === 'Bruder')
check('rhymeInfo robust', rhymeInfo('...') === null && rhymeInfo('187') === null)
console.log(`Index: ${words.length} Wörter in ${ms.toFixed(0)} ms`)
console.log(`\n${pass}/${pass + fail} bestanden`)
if (fail) process.exit(1)
