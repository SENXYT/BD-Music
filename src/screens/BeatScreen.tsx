import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { barSeconds, fmtNum, hasOverrides, isStale, positionAt, sectionAt } from '../analysis/flow'
import { formatTime } from '../audio/engine'
import { linkImportAvailable, looksLikeUrl } from '../import/linkImport'
import type { Studio } from '../state/useStudio'
import { canDownloadModel, MODEL_DOWNLOAD_MB, modelInstalled, pickModelFiles } from '../separate/models'
import { HwKey, SectionLabel, Segmented } from '../ui/controls'
import { AnalysisPanel } from './AnalysisPanel'
import { IconLoop, IconPause, IconPlay, IconToStart, IconTrimEnd, IconTrimStart, IconUpload } from '../ui/icons'
import { Waveform } from '../ui/Waveform'

const ACCEPT = 'audio/*,.mp3,.wav,.m4a,.aac,.ogg'

function LcdRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="text-[10px] tracking-[0.12em] text-mute">{label}</span>
      <span className="text-right text-[15px] font-bold">{value}</span>
    </>
  )
}

/** Übe-Tempo: 70–120 % in 5er-Schritten, Tonhöhe bleibt */
function TempoControl({ studio, bpm }: { studio: Studio; bpm: number | null }) {
  const { rate, busy } = studio.tempo
  const disabled = !studio.audio || studio.recBusy
  const step = (d: number) => void studio.setTempo(Math.max(0.7, Math.min(1.2, Math.round((rate + d) * 20) / 20)))
  const hasTakes = (studio.project?.recording?.takes.some((x) => x.usedAt != null) ?? false) && rate !== 1
  const key = 'h-11 w-12 rounded-hw border border-b-[3px] border-line2 bg-key text-[22px] font-bold leading-none disabled:opacity-40'
  return (
    <section aria-label="Tempo" className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[13px] font-bold tracking-[0.06em] text-dim">TEMPO ZUM ÜBEN</span>
          <span className="font-mono text-[11px] text-mute">
            {busy ? 'WIRD BERECHNET …' : bpm ? `${fmtNum(Math.round(bpm * rate * 10) / 10)} BPM` : 'TONHÖHE BLEIBT'}
          </span>
        </div>
        <button type="button" aria-label="Langsamer" className={key} disabled={disabled || busy || rate <= 0.7} onClick={() => step(-0.05)}>
          −
        </button>
        <button
          type="button"
          aria-label="Tempo auf 100 % zurücksetzen"
          disabled={disabled || rate === 1}
          onClick={() => void studio.setTempo(1)}
          className={`h-11 w-[72px] rounded-hw border font-mono text-[17px] font-bold ${rate !== 1 ? 'border-sig text-sig' : 'border-line text-fg'}`}
        >
          {Math.round(rate * 100)}%
        </button>
        <button type="button" aria-label="Schneller" className={key} disabled={disabled || busy || rate >= 1.2} onClick={() => step(0.05)}>
          +
        </button>
      </div>
      {hasTakes && <span className="text-[13px] text-warn">Bei anderem Tempo sind die Takes stumm (nur zum Üben).</span>}
    </section>
  )
}

/** Vocals entfernen (Instrumental) mit Spleeter */
function VocalRemoval({ studio }: { studio: Studio }) {
  const [ask, setAsk] = useState<null | 'download' | 'files'>(null)
  const [err, setErr] = useState<string | null>(null)
  const filesRef = useRef<HTMLInputElement>(null)
  const st = studio.sepState
  const running = !!st && st.stage !== 'error'
  const inst = studio.project?.instrumental

  const start = async () => {
    setErr(null)
    if (!(await modelInstalled())) {
      setAsk(canDownloadModel() ? 'download' : 'files')
      return
    }
    setAsk(null)
    void studio.removeVocals()
  }

  if (running) {
    const pct = st.percent
    return (
      <div role="status" className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
        <div className="flex justify-between font-mono text-[11px]">
          <span className="text-dim">{st.message}</span>
          <span>{pct !== null ? `${Math.round(pct)}%` : ''}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-[1px] bg-ink">
          <div className={`h-full bg-sig ${pct === null ? 'w-1/3' : ''}`} style={pct !== null ? { width: `${Math.max(2, pct)}%` } : undefined} />
        </div>
        {st.stage === 'run' && <span className="text-[13px] text-mute">Dauert auf dem Handy etwa 1–3 Minuten. App bitte offen lassen.</span>}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {studio.hasInstrumental && inst ? (
        <>
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-bold tracking-[0.06em] text-dim">BEAT SPIELT</span>
            <button type="button" onClick={() => void studio.deleteInstrumental()} className="h-8 px-2 font-mono text-[11px] text-mute">
              INSTRUMENTAL LÖSCHEN
            </button>
          </div>
          <Segmented
            ariaLabel="Beat oder Instrumental"
            options={[
              { id: 'orig', label: 'ORIGINAL' },
              { id: 'inst', label: 'OHNE GESANG' },
            ]}
            value={inst.on ? 'inst' : 'orig'}
            onChange={(v) => studio.setInstrumentalOn(v === 'inst')}
            disabled={studio.recBusy}
          />
        </>
      ) : (
        <button
          type="button"
          disabled={!studio.audio || studio.recBusy}
          onClick={() => void start()}
          className="h-11 rounded-hw border border-line2 bg-key text-[15px] font-bold tracking-[0.06em] disabled:opacity-40"
        >
          VOCALS ENTFERNEN (INSTRUMENTAL)
        </button>
      )}
      {ask === 'download' && (
        <div className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
          <span className="text-[15px] leading-snug text-dim">
            Dafür braucht die App einmalig ein KI-Modell (ca. {MODEL_DOWNLOAD_MB} MB, WLAN empfohlen). Danach geht es ohne Internet.
            Die Trennung dauert etwa 1–3 Minuten pro Song. Reste der Stimme können bleiben.
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => void (setAsk(null), studio.removeVocals())} className="h-11 rounded-hw bg-sig text-[14px] font-extrabold tracking-[0.06em] text-ink">
              LADEN & STARTEN
            </button>
            <button type="button" onClick={() => setAsk(null)} className="h-11 rounded-hw border border-line text-[14px] font-bold tracking-[0.06em] text-dim">
              ABBRECHEN
            </button>
          </div>
        </div>
      )}
      {ask === 'files' && (
        <div className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
          <span className="text-[15px] leading-snug text-dim">
            Im Browser kann die App das Modell nicht selbst laden. In der Android-App geht es automatisch. Zum Testen hier: die zwei
            Dateien vocals.fp16.onnx und accompaniment.fp16.onnx (sherpa-onnx, Spleeter 2 Stems) wählen.
          </span>
          <button type="button" onClick={() => filesRef.current?.click()} className="h-11 rounded-hw border border-line2 bg-key text-[14px] font-bold tracking-[0.06em]">
            MODELL-DATEIEN WÄHLEN
          </button>
          <input
            ref={filesRef}
            type="file"
            multiple
            accept=".onnx"
            className="hidden"
            aria-label="Modell-Dateien"
            onChange={async (e) => {
              const files = e.target.files ? [...e.target.files] : []
              e.target.value = ''
              try {
                await pickModelFiles(files)
                setAsk(null)
                void studio.removeVocals()
              } catch (x) {
                setErr((x as Error).message)
              }
            }}
          />
        </div>
      )}
      {(err || st?.stage === 'error') && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-hw border border-warn/60 bg-[#1F1608] p-3">
          <span className="text-[15px] leading-snug text-warn">{err ?? st?.message}</span>
          <button
            type="button"
            onClick={() => {
              setErr(null)
              studio.clearSepState()
            }}
            className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim"
          >
            OK
          </button>
        </div>
      )}
    </div>
  )
}

export function BeatScreen({ studio }: { studio: Studio }) {
  const { project, audio, player, importState } = studio
  const [link, setLink] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const beat = project?.beat
  const busy = importState && importState.stage !== 'error'
  const t = player.currentTime
  const native = linkImportAvailable()
  const [, tick] = useReducer((x: number) => x + 1, 0)
  const analysis = project?.analysis
  const stale = !!analysis && isStale(analysis, beat)
  const fresh = analysis && !stale ? analysis : null
  const running = studio.analysisState?.stage === 'running'
  const pos = fresh ? positionAt(fresh, t) : null
  const section = fresh && pos ? sectionAt(fresh, pos.bar) : undefined

  const waveGrid = useMemo(
    () =>
      analysis
        ? {
            firstDownbeat: analysis.firstDownbeat,
            barLen: barSeconds(analysis),
            barCount: analysis.barCount,
            sections: analysis.sections,
            entryBar: analysis.entryBar,
            stale,
          }
        : null,
    [analysis, stale],
  )

  // Klick-Raster an die aktuelle Analyse anpassen
  useEffect(() => {
    player.setClick(
      player.clickOn,
      fresh ? { firstDownbeat: fresh.firstDownbeat, period: fresh.beatPeriod, beatsPerBar: fresh.beatsPerBar } : null,
    )
  }, [player, fresh])

  // Zeitanzeige während der Wiedergabe aktualisieren
  useEffect(() => {
    if (!player.playing) return
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [player.playing])

  const onLoadLink = () => {
    if (!looksLikeUrl(link)) return
    void studio.importLink(link)
  }

  return (
    <div className="flex flex-col gap-[14px] px-4 pb-6 pt-3">
      {/* LCD */}
      <section
        aria-label="Beat-Daten"
        className="flex items-stretch justify-between rounded-hw border border-line bg-panel px-3 py-[10px]"
      >
        <div className="flex flex-col justify-center">
          <span className="font-mono text-[10px] tracking-[0.14em] text-mute">TEMPO · BPM</span>
          <span
            className={`font-mono text-[44px] font-bold leading-none tracking-[-0.02em] ${fresh ? 'text-sig' : 'text-sig/40'}`}
          >
            {fresh ? fmtNum(fresh.bpm) : running ? '···' : '---'}
          </span>
          <span className="mt-1 font-mono text-[10px] tracking-[0.08em]">
            {running ? (
              <span className="text-dim">ANALYSE {Math.round(studio.analysisState?.percent ?? 0)}%</span>
            ) : stale ? (
              <span className="text-warn">VERALTET</span>
            ) : fresh ? (
              fresh.confidence.tempo < 0.35 ? (
                <span className="text-warn">UNSICHER · BITTE PRÜFEN</span>
              ) : (
                <span className="text-mute">
                  {hasOverrides(fresh.overrides) ? 'KORRIGIERT' : 'ERKANNT'}
                </span>
              )
            ) : (
              <span className="text-mute">NOCH NICHT ANALYSIERT</span>
            )}
          </span>
        </div>
        <div className="grid grid-cols-2 content-center gap-x-4 gap-y-1 font-mono">
          <LcdRow label="TONART" value={fresh ? fresh.key.label : '--'} />
          <LcdRow label="TAKTART" value={fresh ? `${fresh.beatsPerBar}/4` : '-/-'} />
          <LcdRow label="TAKTE" value={fresh ? String(fresh.barCount) : '--'} />
          <LcdRow label="S/TAKT" value={fresh ? fmtNum(barSeconds(fresh), 2) : '--'} />
        </div>
      </section>

      {/* Wellenform */}
      <section aria-label="Wellenform" className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between">
          <span className="text-[13px] font-bold tracking-[0.06em] text-dim">
            {beat ? 'ZUSCHNITT' : 'BEAT'}
          </span>
          {beat && (
            <span className="font-mono text-[11px] text-mute">
              <span className="text-fg">{formatTime(beat.trimStart)}</span> –{' '}
              <span className="text-fg">{formatTime(beat.trimEnd)}</span>
            </span>
          )}
        </div>
        {audio && beat ? (
          <Waveform
            peaks={audio.peaks}
            duration={audio.buffer.duration}
            trimStart={beat.trimStart}
            trimEnd={beat.trimEnd}
            getTime={() => player.currentTime}
            playing={player.playing}
            cursor={player.playing ? -1 : t}
            onSeek={(x) => player.seek(x)}
            onTrim={(s, e) => studio.setTrim(s, e, false)}
            onTrimDone={studio.commitProject}
            grid={waveGrid}
          />
        ) : (
          <div className="flex h-[170px] flex-col items-center justify-center gap-2 rounded-hw border border-dashed border-line2 px-6 text-center">
            <span className="text-[20px] font-bold tracking-[0.06em]">NOCH KEIN BEAT</span>
            <span className="text-[15px] text-dim">Unten einen Link einfügen oder eine Audio-Datei laden.</span>
          </div>
        )}
      </section>

      {/* Positionszeile */}
      <div className="flex items-center justify-between border-y border-line py-2 font-mono">
        <span className="text-[18px] font-bold">
          {formatTime(t)}
          <span className="text-[11px] font-normal text-mute"> / {formatTime(audio?.buffer.duration ?? 0)}</span>
        </span>
        {pos && (
          <span className="text-[11px] text-mute">
            {pos.bar === 0 ? (
              <span className="font-bold text-dim">AUFTAKT</span>
            ) : (
              <>
                TAKT{' '}
                <span className="text-[18px] font-bold text-fg">
                  {pos.bar}.{pos.beat}
                </span>
              </>
            )}
            {section && <span className={section.kind === 'hook' ? ' text-sig' : ' text-dim'}> {section.label}</span>}
          </span>
        )}
        <span className="text-[11px] text-mute">
          LOOP <span className={player.loop ? 'font-bold text-sig' : 'font-bold text-fg'}>{player.loop ? 'AN' : 'AUS'}</span>
        </span>
      </div>

      {/* Transport */}
      <section aria-label="Transport" className="flex items-start gap-[10px]">
        <HwKey label="ANFANG" icon={<IconToStart />} disabled={!audio} onClick={() => player.seek(player.range.start)} />
        <HwKey
          label={player.playing ? 'PAUSE' : 'PLAY'}
          icon={player.playing ? <IconPause size={24} /> : <IconPlay size={24} />}
          variant="primary"
          wide
          disabled={!audio}
          onClick={() => player.toggle()}
        />
        <HwKey
          label="LOOP"
          icon={<IconLoop />}
          variant="toggle"
          active={player.loop}
          disabled={!audio}
          onClick={() => player.setLoop(!player.loop)}
        />
      </section>

      {audio && <TempoControl studio={studio} bpm={fresh?.bpm ?? null} />}

      {/* Zuschnitt-Tasten */}
      {beat && (
        <section aria-label="Zuschneiden" className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => studio.setTrim(t, beat.trimEnd, true)}
            className="flex h-11 items-center justify-center gap-1 rounded-hw border border-line2 bg-key text-[14px] font-semibold tracking-[0.06em]"
          >
            <IconTrimStart size={18} /> START HIER
          </button>
          <button
            type="button"
            onClick={() => studio.setTrim(beat.trimStart, t, true)}
            className="flex h-11 items-center justify-center gap-1 rounded-hw border border-line2 bg-key text-[14px] font-semibold tracking-[0.06em]"
          >
            ENDE HIER <IconTrimEnd size={18} />
          </button>
          <button
            type="button"
            onClick={() => studio.setTrim(0, beat.duration, true)}
            className="h-11 rounded-hw border border-line text-[14px] font-semibold tracking-[0.06em] text-dim"
          >
            ZURÜCKSETZEN
          </button>
        </section>
      )}

      <AnalysisPanel studio={studio} />

      {/* Quelle */}
      <section aria-label="Beat laden" className="mt-1 flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <SectionLabel htmlFor="beat-link">QUELLE</SectionLabel>
          <span className="font-mono text-[10px] text-mute">YOUTUBE · MP3 · WAV · M4A</span>
        </div>
        <div className="flex gap-[6px]">
          <input
            id="beat-link"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onLoadLink()}
            placeholder={native ? 'Link einfügen' : 'Link (nur in der Android-App)'}
            className="h-11 min-w-0 flex-1 rounded-hw border border-line bg-panel px-3 text-[16px] text-fg outline-none focus:border-sig"
          />
          <button
            type="button"
            aria-label="Audio-Datei laden"
            disabled={!!busy}
            onClick={() => fileRef.current?.click()}
            className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel text-fg disabled:opacity-40"
          >
            <IconUpload size={20} />
          </button>
          <button
            type="button"
            disabled={!!busy || !looksLikeUrl(link)}
            onClick={onLoadLink}
            className="h-11 rounded-hw bg-fg px-[14px] text-[16px] font-extrabold tracking-[0.08em] text-ink disabled:opacity-40"
          >
            LADEN
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void studio.importFile(f)
            }}
          />
        </div>

        {importState && <ImportStatus state={importState} onClose={studio.clearImportState} />}

        {beat && <VocalRemoval studio={studio} />}
        {beat?.source === 'link' && beat.sourceUrl && (
          <span className="truncate font-mono text-[10px] text-mute">QUELLE: {beat.sourceUrl}</span>
        )}
      </section>
    </div>
  )
}

function ImportStatus({ state, onClose }: { state: NonNullable<Studio['importState']>; onClose: () => void }) {
  if (state.stage === 'error') {
    return (
      <div role="alert" className="flex items-start justify-between gap-3 rounded-hw border border-warn/60 bg-[#1F1608] p-3">
        <span className="text-[15px] leading-snug text-warn">{state.message}</span>
        <button type="button" onClick={onClose} className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim">
          OK
        </button>
      </div>
    )
  }
  const pct = state.percent ?? null
  return (
    <div role="status" className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
      <div className="flex justify-between font-mono text-[11px]">
        <span className="text-dim">{state.message}</span>
        <span className="text-fg">
          {pct !== null ? `${Math.round(pct)}%` : ''}
          {state.etaSeconds && state.etaSeconds > 0 ? ` · ${state.etaSeconds}s` : ''}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-[1px] bg-ink">
        <div
          className={`h-full bg-sig ${pct === null ? 'w-1/3 animate-pulse' : ''}`}
          style={pct !== null ? { width: `${Math.max(2, pct)}%` } : undefined}
        />
      </div>
    </div>
  )
}
