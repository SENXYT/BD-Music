/** Wortliste für Reime laden (einmal, erst wenn REIME geöffnet wird) */
import { buildIndex, type RhymeIndex } from './rhymes'

let loading: Promise<RhymeIndex> | null = null

export function loadRhymeIndex(): Promise<RhymeIndex> {
  if (!loading) {
    loading = fetch(`${import.meta.env.BASE_URL}reime/de.txt`)
      .then((r) => {
        if (!r.ok) throw new Error('Wortliste fehlt')
        return r.text()
      })
      .then((t) => buildIndex(t.split('\n').filter(Boolean)))
    loading.catch(() => {
      loading = null
    })
  }
  return loading
}
