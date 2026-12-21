import { useEffect, useMemo, useState } from 'react'
import { loadRhymeIndex } from '../lyrics/rhymeLoader'
import { findRhymes, type RhymeIndex } from '../lyrics/rhymes'

/**
 * Reimvorschläge zum Wort (meist: letztes Wort der Zeile davor). Antippen hängt das Wort an die
 * aktuelle Zeile an – die Tastatur bleibt dabei offen (pointerdown verhindert den Fokus-Wechsel).
 */
export function RhymePanel(props: { word: string; onWord: (w: string) => void; onPick: (w: string) => void; canInsert: boolean }) {
  const [ix, setIx] = useState<RhymeIndex | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    loadRhymeIndex().then(setIx, () => setErr('Wortliste konnte nicht geladen werden.'))
  }, [])
  const res = useMemo(() => (ix && props.word.trim() ? findRhymes(ix, props.word.trim(), 40) : null), [ix, props.word])

  const chips = (list: string[], strong: boolean) => (
    <div className="flex gap-[6px] overflow-x-auto pb-[2px]">
      {list.map((w) => (
        <button
          key={w}
          type="button"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => props.onPick(w)}
          className={`h-11 shrink-0 rounded-hw border px-3 text-[17px] font-semibold ${strong ? 'border-sig text-fg' : 'border-line2 text-dim'}`}
        >
          {w}
        </button>
      ))}
    </div>
  )

  return (
    <div className="flex flex-col gap-[6px]" aria-label="Reimvorschläge">
      <div className="flex items-center gap-2">
        <label htmlFor="reim-wort" className="shrink-0 text-[12px] font-bold tracking-[0.1em] text-mute">
          REIME AUF
        </label>
        <input
          id="reim-wort"
          value={props.word}
          onChange={(e) => props.onWord(e.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Wort"
          className="h-11 min-w-0 flex-1 rounded-hw border border-line bg-panel px-3 text-[17px] text-fg outline-none focus:border-sig"
        />
      </div>
      {err && <span className="text-[14px] text-warn">{err}</span>}
      {!ix && !err && <span className="font-mono text-[11px] text-mute">WORTLISTE WIRD GELADEN …</span>}
      {res && (
        <>
          {res.perfect.length > 0 ? (
            <>
              <span className="font-mono text-[10px] tracking-[0.12em] text-sig">REIME ({res.perfect.length})</span>
              {chips(res.perfect, true)}
            </>
          ) : (
            <span className="text-[14px] text-mute">Keine reinen Reime gefunden.</span>
          )}
          {res.near.length > 0 && (
            <>
              <span className="font-mono text-[10px] tracking-[0.12em] text-mute">KLINGT ÄHNLICH</span>
              {chips(res.near, false)}
            </>
          )}
          <span className="text-[12px] text-mute">
            {props.canInsert ? 'Antippen = an die aktuelle Zeile anhängen.' : 'Erst in eine Zeile tippen, dann Vorschlag antippen.'}
          </span>
        </>
      )}
    </div>
  )
}
