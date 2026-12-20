/**
 * Prüfstand für den Silbenzähler: npx tsx scripts/eval-syllables.ts
 * Erwartete Werte = wie man es normal ausspricht.
 */
import { lineSyllables } from '../src/lyrics/syllables'

const CASES: [string, number][] = [
  ['Ich komm aus dem Block', 5],
  ['jeder Tag ist ein Kampf', 6],
  ['Liebe', 2],
  ['Feuer und Flamme', 5],
  ['Treue', 2],
  ['Bauer', 2],
  ['Theater', 3],
  ['Quatsch', 1],
  ['Schule', 2],
  ['Straße', 2],
  ['Mädchen', 2],
  ['Bier', 1],
  ['Idee', 2],
  ['Haare', 2],
  ['Zukunft', 2],
  ['Geld', 1],
  ['Vergangenheit', 4],
  ['geht\'s dir gut', 3],
  ['hab\' kein Bock', 3],
  ['yeah', 1],
  ['Money', 2],
  ['Baby', 2],
  ['Life', 1],
  ['Homies', 2],
  ['Flow', 1],
  ['BMW', 3],
  ['DJ', 2],
  ['187', 7],
  ['24/7', 6],
  ['1999', 8],
  ['100%', 4],
  ['Ich und du (yeah, yeah)', 3],
  ['Wir sind hier, wir sind laut', 6],
  ['', 0],
]

let ok = 0
for (const [line, want] of CASES) {
  const got = lineSyllables(line)
  const pass = got === want
  if (pass) ok++
  console.log(`${pass ? 'OK  ' : 'FEHL'} ${String(got).padStart(2)} (soll ${String(want).padStart(2)})  ${line}`)
}
console.log(`\n${ok}/${CASES.length} richtig`)
