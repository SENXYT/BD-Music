/**
 * STUDIO: die Hauptansicht wie in bekannten Studio-Apps. Oben (beim Aufnehmen) der
 * Teleprompter, darunter alle Spuren auf einer Zeitleiste, unten das Feld zur Auswahl
 * (Take, Spur, Bereich). Abspielen und Aufnehmen über die Transport-Leiste unten.
 */
import { useEffect, useMemo, useReducer, useState } from 'react'
import { barSeconds, isStale, positionAt } from '../analysis/flow'
import { buildBlocks, emptyLyrics, lyricsToText } from '../lyrics/layout'
import { micAvailable } from '../recording/mic'
import type { Recorder } from '../recording/useRecorder'
import type { Studio } from '../state/useStudio'
import type { BeatAnalysis, Take } from '../storage'
import { Arrange, ZOOMS, type Selection } from './studio/Arrange'
import { AddTrackPanel, BeatPanel, ClipPanel, HomePanel, RegionPanel, TrackPanel } from './studio/Panels'
import { Teleprompter } from './Teleprompter'

const tool = 'flex h-11 items-center justify-center rounded-hw border px-3 text-[13px] font-bold tracking-[0.06em] disabled:opacity-40'

/** Teleprompter, der sich selbst im Takt neu zeichnet (nicht die ganze Seite) */
function LivePrompter({ studio, rec, analysis }: { studio: Studio; rec: Recorder; analysis: BeatAnalysis }) {
  const { player } = studio
  const [, tick] = useReducer((x: number) => x + 1, 0)
  const running = player.playing
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(tick, 50)
    return () => window.clearInterval(id)
  }, [running])
  const lyrics = studio.project?.lyrics ?? emptyLyrics()
  const blocks = useMemo(() => buildBlocks(lyrics, analysis), [lyrics, analysis])
  const bars = rec.sessionBars() ?? (rec.region ? { from: rec.region.from, to: rec.region.to } : null)
  const from = bars?.from ?? Math.max(1, positionAt(analysis, player.currentTime).bar)
  const to = bars?.to ?? analysis.barCount + 1
  return (
    <Teleprompter
      analysis={analysis}
      blocks={blocks}
      time={player.currentTime}
      running={running}
      recording={rec.recording}
      fromBar={from}
      toBar={to}
    />
  )
}

export function StudioScreen(props: { studio: Studio; rec: Recorder; onGoto: (tab: 'beat' | 'mix', channel?: string) => void }) {
  const { studio, rec } = props
  const { project, audio, player } = studio
  const beat = project?.beat
  const raw = project?.analysis
  const analysis: BeatAnalysis | null = raw && beat && raw.fileId === beat.fileId && !isStale(raw, beat) ? raw : null
  const [zoom, setZoom] = useState<number>(16)
  const [follow, setFollow] = useState(true)
  const [prompter, setPrompter] = useState(false)
  const [sel, setSel] = useState<Selection>({ t: 'none' })
  const [adding, setAdding] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)

  // Auswahl prüfen (Take gelöscht, Spur weg, Projekt gewechselt)
  const takes = project?.recording?.takes ?? []
  const selTake = sel.t === 'clip' ? takes.find((t) => t.id === sel.takeId) : undefined
  const selTrack = sel.t === 'track' ? studio.tracks.find((t) => t.id === sel.id) : undefined
  useEffect(() => {
    if ((sel.t === 'clip' && !selTake) || (sel.t === 'track' && !selTrack)) setSel({ t: 'none' })
  }, [sel, selTake, selTrack])
  useEffect(() => {
    setSel({ t: 'none' })
    setAdding(false)
  }, [project?.id])
  // Neuer Take: gleich auswählen (zum Anhören/Verschieben)
  useEffect(() => {
    if (rec.lastTake) setSel({ t: 'clip', takeId: rec.lastTake })
  }, [rec.lastTake])

  // Vorhören beendet, sobald die Wiedergabe stoppt
  useEffect(() => {
    if (!player.playing && preview) {
      setPreview(null)
      studio.setVocalOpts({})
    }
  }, [player.playing, preview, studio])

  const doPreview = async (t: Take) => {
    if (!beat) return
    if (preview === t.id && player.playing) {
      player.pause()
      return
    }
    const buf = await studio.loadTake(t.fileId)
    if (!buf) {
      rec.setNotice({ text: 'Audio dieses Takes fehlt oder ist kaputt.', warn: true })
      return
    }
    studio.setVocalOpts({ preview: t.id })
    setPreview(t.id)
    const pre = analysis ? barSeconds(analysis) : 1
    void player.play(Math.max(player.range.start, t.in - pre))
  }

  if (!project || !beat || !audio) {
    return (
      <div className="flex flex-col gap-3 px-4 py-6">
        <h2 className="m-0 text-[28px] font-extrabold tracking-[0.06em]">STUDIO</h2>
        <p className="m-0 text-[17px] leading-snug text-dim">
          {project && beat
            ? 'Beat wird geladen …'
            : 'Hier siehst du gleich alle Spuren: Beat, Hauptstimme, Doubles, Adlibs. Lade zuerst einen Beat (YouTube-Link oder Audio-Datei).'}
        </p>
        {!(project && beat) && (
          <button
            type="button"
            onClick={() => props.onGoto('beat')}
            className="hw-key h-12 self-start rounded-hw border border-b-[3px] border-sigdark bg-sig px-5 text-[16px] font-extrabold tracking-[0.08em] text-ink"
          >
            BEAT LADEN
          </button>
        )}
      </div>
    )
  }

  const lyricsText = lyricsToText(buildBlocks(project.lyrics ?? emptyLyrics(), analysis))
  const showPrompter = (rec.recording || prompter) && !!analysis
  const zi = ZOOMS.indexOf(zoom as (typeof ZOOMS)[number])
  const zoomLabel = zoom === 0 ? 'GANZ' : analysis ? `${zoom} TAKTE` : `${[0, 120, 60, 30, 15][zi]} S`

  return (
    <div className="flex flex-col pb-6">
      {showPrompter && (
        <div className="px-3 pt-3">
          <LivePrompter studio={studio} rec={rec} analysis={analysis!} />
        </div>
      )}

      {rec.recording && (
        <div className="mx-3 mt-2 grid grid-cols-[1fr_auto] items-center gap-2 rounded-hw border border-rec/60 bg-[#1d0c0b] p-2">
          <span className="text-[15px] font-bold tracking-[0.06em] text-rec">
            ● AUFNAHME · {studio.tracks.find((t) => t.id === rec.armed)?.name}
            {rec.external && <span className="font-normal text-dim"> · Beat stumm – jetzt einmal auf die EINS klatschen</span>}
          </span>
          <button
            type="button"
            onClick={() => void rec.stop(false)}
            className="h-11 rounded-hw border border-line2 px-3 text-[13px] font-semibold tracking-[0.06em] text-dim"
          >
            VERWERFEN
          </button>
        </div>
      )}

      {!micAvailable() && (
        <p className="mx-3 mt-2 text-[15px] text-warn">Auf diesem Gerät/Browser ist keine Aufnahme möglich (kein Mikrofon-Zugriff).</p>
      )}

      {/* Werkzeuge: Zoom, Mitlaufen, Text */}
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="flex overflow-hidden rounded-hw border border-line2">
          <button
            type="button"
            aria-label="Weniger Zoom (mehr vom Song sehen)"
            disabled={zi <= 0}
            onClick={() => setZoom(ZOOMS[Math.max(0, zi - 1)])}
            className="h-11 w-11 bg-key font-mono text-[20px] font-bold disabled:opacity-30"
          >
            −
          </button>
          <span className="flex w-[76px] items-center justify-center border-x border-line2 font-mono text-[12px] font-bold">{zoomLabel}</span>
          <button
            type="button"
            aria-label="Mehr Zoom (genauer)"
            disabled={zi >= ZOOMS.length - 1}
            onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zi + 1)])}
            className="h-11 w-11 bg-key font-mono text-[20px] font-bold disabled:opacity-30"
          >
            +
          </button>
        </div>
        <button
          type="button"
          aria-pressed={follow}
          onClick={() => setFollow(!follow)}
          className={`${tool} ${follow ? 'border-sig text-sig' : 'border-line2 text-dim'}`}
        >
          MITLAUFEN
        </button>
        <button
          type="button"
          aria-pressed={prompter}
          disabled={!analysis || rec.recording}
          onClick={() => setPrompter(!prompter)}
          className={`${tool} ${prompter || rec.recording ? 'border-sig text-sig' : 'border-line2 text-dim'}`}
        >
          TEXT
        </button>
      </div>

      <Arrange
        studio={studio}
        rec={rec}
        zoom={zoom}
        follow={follow}
        sel={sel}
        onSelect={(s) => {
          setAdding(false)
          setSel(s)
        }}
        onAddTrack={() => {
          setSel({ t: 'none' })
          setAdding(true)
        }}
      />

      <div className="flex flex-col gap-4 px-3 pt-3">
        {rec.notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-hw border border-line bg-panel p-3">
            <span className={`text-[15px] leading-snug ${rec.notice.warn ? 'text-warn' : 'text-dim'}`}>{rec.notice.text}</span>
            <button type="button" onClick={() => rec.setNotice(null)} className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim">
              OK
            </button>
          </div>
        )}

        {rec.external && !rec.recording && (adding || selTake || selTrack || sel.t === 'beat' || (rec.region && analysis)) && (
          <p className="m-0 rounded-hw border border-warn/50 p-2 text-[14px] leading-snug text-warn">
            BEAT HIER STUMM: Aufnahme ohne Vorzähler. Beat auf dem anderen Handy starten und vor dem Rappen einmal auf die EINS klatschen.
          </p>
        )}

        {adding ? (
          <AddTrackPanel
            onCancel={() => setAdding(false)}
            onAdd={(role) => {
              const t = studio.addTrack(role)
              setAdding(false)
              if (t) {
                rec.setArmed(t.id)
                rec.setNotice({ text: `Spur ${t.name} angelegt und zum Aufnehmen gewählt (rot). REC drücken.` })
              }
            }}
          />
        ) : selTake ? (
          <ClipPanel
            studio={studio}
            rec={rec}
            take={selTake}
            analysis={analysis}
            preview={preview}
            onPreview={(t) => void doPreview(t)}
            onSelect={(id) => setSel(id ? { t: 'clip', takeId: id } : { t: 'none' })}
          />
        ) : selTrack ? (
          <TrackPanel
            studio={studio}
            rec={rec}
            track={selTrack}
            preview={preview}
            onPreview={(t) => void doPreview(t)}
            onSelectTake={(id) => setSel({ t: 'clip', takeId: id })}
            onClose={() => setSel({ t: 'none' })}
            onMix={(id) => props.onGoto('mix', id)}
          />
        ) : sel.t === 'beat' ? (
          <BeatPanel studio={studio} onBeat={() => props.onGoto('beat')} />
        ) : rec.region && analysis ? (
          <RegionPanel studio={studio} rec={rec} analysis={analysis} />
        ) : (
          <HomePanel studio={studio} rec={rec} analysis={analysis} />
        )}

        {!analysis && (
          <p className="m-0 rounded-hw border border-line bg-panel p-3 text-[14px] leading-snug text-dim">
            Ohne Beat-Analyse gibt es keine Takte, keinen Vorzähler und keinen Teleprompter. Analysiere den Beat im Reiter BEAT.
            Aufnehmen geht trotzdem.
            {lyricsText && <span className="mt-2 block whitespace-pre-wrap text-fg">{lyricsText}</span>}
          </p>
        )}
      </div>
    </div>
  )
}
