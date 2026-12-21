import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { barSeconds, barStart, fmtNum, isStale, positionAt, sectionAt, syllablesPerBar } from '../analysis/flow'
import { bausteinWouldDelete, buildBlocks, emptyLyrics, keyId, lyricsToText, setHookOwn, setText, type LyricBlock, type LyricRow } from '../lyrics/layout'
import { lineSyllables } from '../lyrics/syllables'
import type { Studio } from '../state/useStudio'
import type { BeatAnalysis, FlowId, Lyrics } from '../storage/types'
import { HwKey, SectionLabel } from '../ui/controls'
import { IconFollow, IconLoop, IconMetronome, IconPause, IconPlay, IconRhyme } from '../ui/icons'
import { lastWord } from '../lyrics/rhymes'
import { RhymePanel } from './RhymePanel'

/** Bewertung der Silben gegen das Ziel: zu wenig / passt / zu viel */
type Fit = 'empty' | 'under' | 'ok' | 'over'

function fitOf(count: number, target: number | null): Fit {
  if (count === 0) return 'empty'
  if (!target) return 'ok'
  if (count > target + Math.max(1, Math.round(target * 0.15))) return 'over'
  if (count < target * 0.6) return 'under'
  return 'ok'
}

/** Eine Zeile = ein Takt: Taktnummer (antippen = abspielen), Textfeld, Silbenzähler */
const Row = memo(function Row(props: {
  idx: number
  row: LyricRow
  target: number | null
  active: boolean
  canPlay: boolean
  onText: (idx: number, value: string) => void
  onPasteLines: (idx: number, el: HTMLTextAreaElement, text: string) => boolean
  onNav: (idx: number, dir: 1 | -1) => void
  onPlay: (bar: number) => void
}) {
  const { idx, row, target, active, canPlay } = props
  const ref = useRef<HTMLTextAreaElement>(null)
  const count = useMemo(() => lineSyllables(row.text), [row.text])
  const fit = fitOf(count, target)

  // Höhe an den Text anpassen (lange Zeilen brechen um)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [row.text])

  const color =
    fit === 'over' ? 'text-warn' : fit === 'ok' ? 'text-sig' : fit === 'under' ? 'text-fg' : 'text-mute'
  const meter = target ? Math.min(1, count / target) : 0
  const fitWord = fit === 'over' ? 'zu viele' : fit === 'ok' ? 'passt' : fit === 'under' ? 'wenig' : 'leer'

  return (
    <div
      data-bar={row.bar || undefined}
      className={`grid grid-cols-[46px_1fr_46px] items-stretch border-b border-line ${active ? 'bg-sigbg' : ''}`}
    >
      <button
        type="button"
        disabled={!canPlay || !row.bar}
        onClick={() => props.onPlay(row.bar)}
        aria-label={`Ab Takt ${row.bar} abspielen`}
        className={`flex min-h-[46px] items-start justify-center border-r border-line pt-[13px] font-mono text-[13px] font-bold disabled:cursor-default ${
          active ? 'text-sig' : 'text-mute'
        }`}
      >
        {row.label}
      </button>
      <textarea
        ref={ref}
        data-row={idx}
        rows={1}
        value={row.text}
        enterKeyHint="next"
        autoCapitalize="sentences"
        spellCheck={false}
        aria-label={row.bar ? `Text Takt ${row.bar}` : `Baustein Zeile ${row.label}`}
        placeholder="…"
        onChange={(e) => props.onText(idx, e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (/\r?\n/.test(text.trim()) && props.onPasteLines(idx, e.currentTarget, text)) e.preventDefault()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            props.onNav(idx, 1)
          } else if (e.key === 'Backspace' && !row.text) {
            e.preventDefault()
            props.onNav(idx, -1)
          }
        }}
        className="block min-h-[46px] w-full resize-none overflow-hidden bg-transparent px-[10px] py-[11px] text-[18px] font-medium leading-[24px] text-fg outline-none focus:bg-panel"
      />
      <div
        className="flex flex-col items-center justify-start gap-[5px] border-l border-line pt-[12px]"
        aria-label={`${count} Silben${target ? ` von ${target}, ${fitWord}` : ''}`}
      >
        <span className={`font-mono text-[15px] font-bold leading-none ${color}`}>{count || '·'}</span>
        {target ? (
          <span className="h-[3px] w-[26px] bg-line" aria-hidden="true">
            <span
              className={`block h-full ${fit === 'over' ? 'bg-warn' : fit === 'ok' ? 'bg-sig' : 'bg-dim'}`}
              style={{ width: `${meter * 100}%` }}
            />
          </span>
        ) : null}
      </div>
    </div>
  )
})

export function TextScreen({ studio }: { studio: Studio }) {
  const { project, audio, player } = studio
  const beat = project?.beat
  const raw = project?.analysis
  // Analyse nur nutzen, wenn sie zu diesem Beat gehört; ein geänderter Zuschnitt ist ok (nur Hinweis)
  const analysis: BeatAnalysis | null = raw && beat && raw.fileId === beat.fileId ? raw : null
  const stale = !!analysis && isStale(analysis, beat)
  const lyrics = project?.lyrics ?? emptyLyrics()
  const blocks = useMemo(() => buildBlocks(lyrics, analysis), [lyrics, analysis])
  const flat = useMemo(() => blocks.flatMap((b) => b.rows), [blocks])
  const rates = analysis ? syllablesPerBar(analysis) : null
  const target = rates ? (rates.find((r) => r.id === lyrics.flow)?.count ?? null) : null
  const canPlay = !!audio && !!analysis

  const [, tick] = useReducer((x: number) => x + 1, 0)
  const [follow, setFollow] = useState(true)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [loopId, setLoopId] = useState<string | null>(null)
  /** Tastatur offen (eine Zeile hat den Fokus): Kopfleiste schmaler, damit mehr Text sichtbar ist */
  const [typing, setTyping] = useState(false)
  const loopPrev = useRef<{ loop: boolean } | null>(null)
  /** Reime: Panel offen, Wort, zuletzt bearbeitete Zeile */
  const [rhymeOn, setRhymeOn] = useState(false)
  const [rhymeWord, setRhymeWord] = useState('')
  const rhymeRow = useRef<number | null>(null)

  const t = player.currentTime
  const pos = analysis && (player.playing || t > (beat?.trimStart ?? 0)) ? positionAt(analysis, t) : null
  const curBar = pos?.bar ?? 0
  const curSection = analysis && pos ? sectionAt(analysis, pos.bar) : undefined

  // Klick-Raster passend zur Analyse setzen (wie im BEAT-Modus)
  useEffect(() => {
    const fresh = analysis && !stale ? analysis : null
    player.setClick(
      player.clickOn,
      fresh ? { firstDownbeat: fresh.firstDownbeat, period: fresh.beatPeriod, beatsPerBar: fresh.beatsPerBar } : null,
    )
  }, [player, analysis, stale])

  // Position während der Wiedergabe aktualisieren
  useEffect(() => {
    if (!player.playing) return
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [player.playing])

  // Mitlaufen: aktuellen Takt sichtbar halten (nicht, während man tippt)
  useEffect(() => {
    if (!follow || !player.playing || !curBar) return
    if (document.activeElement?.tagName === 'TEXTAREA') return
    document.querySelector(`[data-bar="${curBar}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [curBar, follow, player.playing])

  // Abschnitts-Schleife beim Verlassen des TEXT-Modus zurücksetzen
  const beatRef = useRef(beat)
  beatRef.current = beat
  useEffect(
    () => () => {
      if (!loopPrev.current) return
      const b = beatRef.current
      player.loop = loopPrev.current.loop
      if (b) player.setRange(b.trimStart, b.trimEnd)
      loopPrev.current = null
    },
    [player],
  )

  const stopSectionLoop = useCallback(() => {
    if (!loopPrev.current || !beat) return
    player.loop = loopPrev.current.loop
    loopPrev.current = null
    player.setRange(beat.trimStart, beat.trimEnd)
    setLoopId(null)
  }, [player, beat])

  const toggleSectionLoop = (b: LyricBlock) => {
    if (!analysis || !beat) return
    if (loopId === b.id) {
      stopSectionLoop()
      return
    }
    const s = Math.max(beat.trimStart, barStart(analysis, b.startBar))
    const e = Math.min(beat.trimEnd, barStart(analysis, b.endBar))
    if (e - s < 0.5) return
    if (!loopPrev.current) loopPrev.current = { loop: player.loop }
    player.loop = true
    player.setRange(s, e)
    void player.play(s)
    setLoopId(b.id)
  }

  const playFromBar = useCallback(
    (bar: number) => {
      if (!analysis || !beat) return
      // Läuft gerade eine Abschnitts-Schleife und der Takt liegt außerhalb: Schleife beenden
      const t0 = barStart(analysis, bar)
      if (loopPrev.current && (t0 < player.range.start - 0.01 || t0 >= player.range.end)) stopSectionLoop()
      // einen Takt Vorlauf, damit man reinkommt
      const from = Math.max(player.range.start, barStart(analysis, Math.max(1, bar - 1)))
      void player.play(from)
    },
    [analysis, beat, player, stopSectionLoop],
  )

  // ---- Bearbeiten

  /**
   * Zeile fokussieren, Cursor ans Ende. `now`: sofort (Enter/Zurück, damit schnelles
   * Weitertippen in der richtigen Zeile landet), sonst nach dem nächsten Zeichnen
   * (nach Einfügen, wenn die Zeilen erst neu gezeichnet werden).
   */
  const focusRow = (idx: number, now = false) => {
    const go = () => {
      const el = document.querySelector<HTMLTextAreaElement>(`textarea[data-row="${idx}"]`)
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
    if (now) go()
    else requestAnimationFrame(go)
  }

  /** Mehrere Zeilen ab Zeile `idx` verteilen (Einfügen aus der Zwischenablage). Gibt die letzte Zeile zurück. */
  const distribute = useCallback(
    (idx: number, lines: string[]) => {
      let last = idx
      studio.updateLyrics((l: Lyrics) => {
        let next = l
        const rows = buildBlocks(l, analysis).flatMap((b) => b.rows)
        const seen = new Set<string>()
        let i = idx
        let overflowBar = Math.max(analysis?.barCount ?? 0, ...rows.map((r) => r.bar), ...Object.keys(l.bars).map(Number)) + 1
        for (const line of lines) {
          // Baustein-Wiederholungen überspringen (sonst würde dieselbe Zeile zweimal überschrieben)
          while (i < rows.length && seen.has(keyId(rows[i].key))) i++
          if (i < rows.length) {
            next = setText(next, rows[i].key, line)
            seen.add(keyId(rows[i].key))
            last = i
            i++
          } else {
            next = setText(next, { t: 'bar', bar: overflowBar++ }, line)
          }
        }
        return next
      })
      return last
    },
    [studio, analysis],
  )

  const onText = useCallback(
    (idx: number, value: string) => {
      const row = flat[idx]
      if (!row) return
      if (value.includes('\n')) {
        // Manche Tastaturen schicken Enter als Zeilenumbruch statt als Taste
        const parts = value.split(/\r?\n/).map((s) => s.trim())
        const filled = parts.filter(Boolean)
        if (filled.length <= 1) {
          studio.updateLyrics((l) => setText(l, row.key, filled[0] ?? ''))
          focusRow(idx + 1, true)
        } else {
          focusRow(distribute(idx, filled))
        }
        return
      }
      studio.updateLyrics((l) => setText(l, row.key, value))
    },
    [flat, studio, distribute],
  )

  const onPasteLines = useCallback(
    (idx: number, el: HTMLTextAreaElement, text: string) => {
      const row = flat[idx]
      if (!row) return false
      // Überschriften wie [Hook] oder „Part 1:“ und Leerzeilen weglassen
      const lines = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && !/^\[.*\]$/.test(s) && !/^(intro|outro|hook|refrain|chorus|part|verse|strophe|bridge)\b[^a-zäöü]*:?\s*\d*\s*:?$/i.test(s))
      if (lines.length <= 1) return false
      const before = el.value.slice(0, el.selectionStart)
      const after = el.value.slice(el.selectionEnd)
      lines[0] = before + lines[0]
      lines[lines.length - 1] += after
      const last = distribute(idx, lines)
      setNotice(`${lines.length} Zeilen eingefügt.`)
      focusRow(last)
      return true
    },
    [flat, distribute],
  )

  const onNav = useCallback(
    (idx: number, dir: 1 | -1) => {
      const target = idx + dir
      if (target < 0 || target >= flat.length) return
      focusRow(target, true)
    },
    [flat.length],
  )

  /** Wort für die Reime: letztes Wort der Zeile davor (sonst dieser Zeile) */
  const rhymeWordFor = (idx: number) => {
    let w = ''
    for (let j = idx - 1; j >= 0 && !w; j--) w = lastWord(flat[j]?.text ?? '')
    return w || lastWord(flat[idx]?.text ?? '')
  }

  const setFlow = (flow: FlowId) => studio.updateLyrics((l) => ({ ...l, flow }))

  const copyAll = async () => {
    const text = lyricsToText(blocks)
    if (!text) {
      setNotice('Noch kein Text zum Kopieren.')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setNotice('Text kopiert. Du kannst ihn z.B. in Notizen oder WhatsApp einfügen.')
    } catch {
      setNotice('Kopieren hat nicht geklappt.')
    }
  }

  const clearAll = () => {
    if (!flat.some((r) => r.text)) return
    if (!window.confirm('Ganzen Text dieses Songs löschen? Das kann nicht rückgängig gemacht werden.')) return
    studio.updateLyrics((l) => ({ ...emptyLyrics(), flow: l.flow }))
    setNotice('Text gelöscht.')
  }

  if (!project) {
    return (
      <div className="flex flex-col gap-3 px-4 py-6">
        <h2 className="m-0 text-[28px] font-extrabold tracking-[0.06em]">TEXT</h2>
        <p className="m-0 text-[17px] text-dim">Lade zuerst im BEAT-Modus einen Beat. Dann passt das Raster zum Beat.</p>
        <button
          type="button"
          onClick={() => void studio.createProject()}
          className="h-12 self-start rounded-hw border border-sigdark bg-sig px-4 text-[16px] font-extrabold tracking-[0.08em] text-ink"
        >
          OHNE BEAT ANFANGEN
        </button>
      </div>
    )
  }

  const totalSyl = flat.reduce((a, r) => a + (r.text ? lineSyllables(r.text) : 0), 0)
  const seenKeys = new Set<string>()
  const filledLines = flat.filter((r) => {
    const k = keyId(r.key)
    if (seenKeys.has(k) || !r.text) return false
    seenKeys.add(k)
    return true
  }).length
  let rowIdx = 0

  return (
    <div
      className="flex flex-col pb-8"
      onFocus={(e) => {
        setTyping(e.target.tagName === 'TEXTAREA')
        const r = (e.target as HTMLElement).dataset?.row
        if (r !== undefined) {
          const idx = Number(r)
          if (rhymeRow.current !== idx) {
            rhymeRow.current = idx
            const w = rhymeWordFor(idx)
            if (w) setRhymeWord(w)
          }
        }
      }}
      onBlur={() => setTyping(false)}
    >
      {/* Bedienleiste: bleibt oben stehen */}
      <div className="sticky top-0 z-10 flex flex-col gap-2 border-b border-line bg-ink px-4 pb-2 pt-3">
        <div className="flex items-start gap-[10px]">
          <HwKey
            label={player.playing ? 'PAUSE' : 'PLAY'}
            icon={player.playing ? <IconPause size={24} /> : <IconPlay size={24} />}
            variant="primary"
            disabled={!audio}
            onClick={() => player.toggle()}
          />
          <HwKey
            label="KLICK"
            icon={<IconMetronome />}
            variant="toggle"
            active={player.clickOn}
            disabled={!analysis || stale}
            onClick={() =>
              analysis &&
              player.setClick(!player.clickOn, {
                firstDownbeat: analysis.firstDownbeat,
                period: analysis.beatPeriod,
                beatsPerBar: analysis.beatsPerBar,
              })
            }
          />
          <HwKey
            label="MITLAUFEN"
            icon={<IconFollow />}
            variant="toggle"
            active={follow}
            disabled={!analysis}
            onClick={() => setFollow(!follow)}
            ariaLabel="Mitlaufen: aktuellen Takt beim Abspielen anzeigen"
          />
          <HwKey
            label="REIME"
            icon={<IconRhyme />}
            variant="toggle"
            active={rhymeOn}
            onClick={() => {
              if (!rhymeOn && rhymeRow.current !== null) {
                const w = rhymeWordFor(rhymeRow.current)
                if (w) setRhymeWord(w)
              }
              setRhymeOn(!rhymeOn)
            }}
            ariaLabel="Reimvorschläge"
          />
          <div className="flex min-w-0 flex-1 flex-col items-end justify-center self-stretch pb-[18px] font-mono">
            {pos && pos.bar > 0 ? (
              <>
                <span className="text-[10px] tracking-[0.12em] text-mute">TAKT</span>
                <span className="text-[22px] font-bold leading-none">
                  {pos.bar}.{pos.beat}
                </span>
                <span className={`truncate text-[11px] ${curSection?.kind === 'hook' ? 'text-sig' : 'text-dim'}`}>
                  {curSection?.label ?? ''}
                </span>
              </>
            ) : (
              <span className="text-[11px] text-mute">{pos ? 'AUFTAKT' : analysis ? 'TAKT --' : ''}</span>
            )}
          </div>
        </div>

        {rhymeOn && (
          <RhymePanel
            word={rhymeWord}
            onWord={setRhymeWord}
            canInsert={rhymeRow.current !== null}
            onPick={(w) => {
              const idx = rhymeRow.current
              const row = idx !== null ? flat[idx] : null
              if (idx === null || !row) return
              const base = row.text.replace(/\s+$/, '')
              studio.updateLyrics((l) => setText(l, row.key, base ? `${base} ${w}` : w))
              focusRow(idx)
            }}
          />
        )}

        {/* Ziel: Silben pro Takt */}
        {rates && !typing && (
          <div className="flex items-center gap-2">
            <span className="w-[64px] shrink-0 font-mono text-[10px] leading-tight tracking-[0.1em] text-mute">
              ZIEL SILBEN / TAKT
            </span>
            <div className="grid flex-1 grid-cols-3 overflow-hidden rounded-hw border border-line" role="group" aria-label="Flow-Tempo">
              {rates.map((r, i) => {
                const on = r.id === lyrics.flow
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setFlow(r.id)}
                    className={`flex h-11 items-center justify-center gap-[6px] ${i > 0 ? 'border-l border-line' : ''} ${
                      on ? 'bg-sig text-ink' : 'text-dim'
                    }`}
                  >
                    <span className="font-mono text-[17px] font-bold">{r.count}</span>
                    <span className="text-[12px] font-bold tracking-[0.08em]">{r.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-[14px] px-4 pt-3">
        {!analysis ? (
          <div className="rounded-hw border border-line bg-panel p-3 text-[15px] leading-snug text-dim">
            {beat
              ? 'Der Beat ist noch nicht analysiert. Analysiere ihn im BEAT-Modus, dann bekommst du Abschnitte, Taktnummern zum Abspielen und ein Silben-Ziel pro Takt.'
              : 'Noch kein Beat geladen. Du kannst schon schreiben. Sobald ein Beat geladen und analysiert ist, wird der Text in Abschnitte eingeteilt.'}
          </div>
        ) : (
          <div className="flex items-baseline justify-between font-mono text-[11px] text-mute">
            <span>
              {fmtNum(analysis.bpm)} BPM · {fmtNum(barSeconds(analysis), 2)} S/TAKT · {analysis.barCount} TAKTE
            </span>
            {stale && <span className="text-warn">ANALYSE VERALTET</span>}
          </div>
        )}

        <p className="m-0 text-[14px] leading-snug text-dim">
          Eine Zeile = ein Takt. <span className="text-fg">Enter</span> springt zum nächsten Takt.{' '}
          <span className="text-fg">(Klammern)</span> = Adlib, zählt nicht mit.
          {canPlay && (
            <>
              {' '}
              <span className="text-fg">Taktnummer antippen</span> = ab einen Takt davor hören.
            </>
          )}
        </p>

        {blocks.map((b) => {
          const isOpen = open[b.id] ?? !((b.kind === 'intro' || b.kind === 'outro') && b.rows.every((r) => !r.text))
          const filled = b.rows.filter((r) => r.text).length
          const startIdx = rowIdx
          rowIdx += b.rows.length
          const bars = b.endBar - b.startBar
          return (
            <section key={b.id} aria-label={b.title} className="flex flex-col">
              <div className="flex items-stretch gap-2 border-b border-line2 pb-[6px]">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen({ ...open, [b.id]: !isOpen })}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="w-3 font-mono text-[12px] text-mute">{isOpen ? '▾' : '▸'}</span>
                  <span
                    className={`text-[19px] font-extrabold tracking-[0.08em] ${b.kind === 'hook' ? 'text-sig' : b.kind === 'extra' ? 'text-warn' : 'text-fg'}`}
                  >
                    {b.title}
                  </span>
                  {b.startBar > 0 && (
                    <span className="truncate font-mono text-[11px] text-mute">
                      T {b.startBar}–{b.endBar - 1} · {bars}
                    </span>
                  )}
                  <span className="ml-auto font-mono text-[11px] text-mute">
                    <span className={filled ? 'text-fg' : ''}>{filled}</span>/{b.rows.length}
                  </span>
                </button>
                {canPlay && b.startBar > 0 && b.kind !== 'extra' && (
                  <button
                    type="button"
                    aria-pressed={loopId === b.id}
                    aria-label={`${b.title} in Schleife abspielen`}
                    onClick={() => toggleSectionLoop(b)}
                    className={`flex h-11 w-[64px] shrink-0 items-center justify-center gap-1 rounded-hw border text-[12px] font-bold tracking-[0.08em] ${
                      loopId === b.id ? 'border-sig bg-key text-sig' : 'border-line2 bg-key text-dim'
                    }`}
                  >
                    <IconLoop size={16} /> LOOP
                  </button>
                )}
              </div>

              {b.hook && (b.hook.total > 1 || b.hook.own) && isOpen && (
                <div className="flex items-center justify-between gap-2 border-b border-line py-[6px]">
                  <span className="font-mono text-[10px] leading-tight tracking-[0.08em] text-mute">
                    {b.hook.own
                      ? 'EIGENER TEXT NUR FÜR DIESE HOOK'
                      : b.hook.index === 1 || !blocks.some((x) => x.hook && !x.hook.own && x.hook.index < b.hook!.index)
                        ? 'BAUSTEIN · WIRD IN ALLEN HOOKS WIEDERHOLT'
                        : 'BAUSTEIN · GLEICHER TEXT WIE DIE ANDEREN HOOKS'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const own = !b.hook!.own
                      if (
                        !own &&
                        bausteinWouldDelete(lyrics, b) &&
                        !window.confirm('Der eigene Text dieser Hook wird durch den Baustein ersetzt und gelöscht. Weiter?')
                      )
                        return
                      studio.updateLyrics((l) => setHookOwn(l, b, own))
                    }}
                    className="h-11 shrink-0 rounded-hw border border-line2 bg-key px-3 text-[13px] font-semibold tracking-[0.06em] text-fg"
                  >
                    {b.hook.own ? 'ALS BAUSTEIN' : 'EIGENER TEXT'}
                  </button>
                </div>
              )}
              {b.id === 'extra' && isOpen && (
                <p className="m-0 border-b border-line py-[6px] text-[14px] text-warn">
                  Diese Zeilen liegen hinter dem letzten Takt des Beats (z.B. nach einer Korrektur der Analyse oder einem
                  langen eingefügten Text).
                </p>
              )}
              {b.id === 'baustein' && isOpen && (
                <p className="m-0 border-b border-line py-[6px] text-[14px] text-warn">
                  Im Beat ist gerade keine Hook erkannt. Der Hook-Text bleibt hier gespeichert.
                </p>
              )}

              {isOpen &&
                b.rows.map((r, i) => (
                  <Row
                    key={`${b.id}-${i}`}
                    idx={startIdx + i}
                    row={r}
                    target={target}
                    active={player.playing && r.bar > 0 && r.bar === curBar}
                    canPlay={canPlay}
                    onText={onText}
                    onPasteLines={onPasteLines}
                    onNav={onNav}
                    onPlay={playFromBar}
                  />
                ))}
            </section>
          )
        })}

        {notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-hw border border-line bg-panel p-3">
            <span className="text-[15px] leading-snug text-dim">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim">
              OK
            </button>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <SectionLabel>SONG</SectionLabel>
            <span className="font-mono text-[11px] text-mute">
              <span className="text-fg">{filledLines}</span> ZEILEN · <span className="text-fg">{totalSyl}</span> SILBEN
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void copyAll()}
              className="h-11 rounded-hw border border-line2 bg-key text-[14px] font-semibold tracking-[0.06em]"
            >
              TEXT KOPIEREN
            </button>
            <button
              type="button"
              onClick={clearAll}
              className="h-11 rounded-hw border border-line text-[14px] font-semibold tracking-[0.06em] text-dim"
            >
              TEXT LÖSCHEN
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
