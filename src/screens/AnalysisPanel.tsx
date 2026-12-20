import { barStart, fmtNum, hasOverrides, isStale, syllablesPerBar } from '../analysis/flow'
import { formatTime } from '../audio/engine'
import type { Studio } from '../state/useStudio'
import { SectionLabel } from '../ui/controls'

/** Kleine Korrektur-Taste: Wert groß, Beschriftung darunter */
function FixKey(props: {
  top: string
  label: string
  onClick: () => void
  active?: boolean
  aria: string
  small?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={props.aria}
      aria-pressed={props.active}
      onClick={props.onClick}
      className={`hw-key flex h-[54px] flex-col items-center justify-center rounded-hw border border-b-[3px] bg-key ${
        props.active ? 'border-sig text-sig' : 'border-line2 text-fg'
      }`}
    >
      <span className={`font-mono font-bold leading-none ${props.small ? 'text-[13px]' : 'text-[17px]'}`}>{props.top}</span>
      <span className={`mt-[5px] text-[10px] font-semibold tracking-[0.08em] ${props.active ? 'text-sig' : 'text-dim'}`}>
        {props.label}
      </span>
    </button>
  )
}

export function AnalysisPanel({ studio }: { studio: Studio }) {
  const { project, audio, player, analysisState } = studio
  const beat = project?.beat
  const a = project?.analysis
  if (!beat || !audio) return null
  const stale = !!a && isStale(a, beat)
  const fresh = a && !stale ? a : null
  const running = analysisState?.stage === 'running'

  const grid = fresh
    ? { firstDownbeat: fresh.firstDownbeat, period: fresh.beatPeriod, beatsPerBar: fresh.beatsPerBar }
    : null

  return (
    <section aria-label="Analyse" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <SectionLabel>ANALYSE</SectionLabel>
        {fresh && (
          <span className="font-mono text-[10px] text-mute">
            SICHERHEIT TEMPO{' '}
            <span className={fresh.confidence.tempo < 0.35 ? 'text-warn' : 'text-fg'}>
              {Math.round(fresh.confidence.tempo * 100)}%
            </span>{' '}
            · TAKT 1{' '}
            <span className={fresh.confidence.downbeat < 0.35 ? 'text-warn' : 'text-fg'}>
              {Math.round(fresh.confidence.downbeat * 100)}%
            </span>
          </span>
        )}
      </div>

      {running ? (
        <div role="status" className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
          <div className="flex justify-between font-mono text-[11px]">
            <span className="text-dim">{analysisState.message}</span>
            <span className="text-fg">{Math.round(analysisState.percent ?? 0)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-[1px] bg-ink">
            <div className="h-full bg-sig" style={{ width: `${Math.max(2, analysisState.percent ?? 0)}%` }} />
          </div>
        </div>
      ) : analysisState?.stage === 'error' ? (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-hw border border-warn/60 bg-[#1F1608] p-3">
          <span className="text-[15px] leading-snug text-warn">{analysisState.message}</span>
          <button type="button" onClick={studio.clearAnalysisState} className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim">
            OK
          </button>
        </div>
      ) : null}

      {!running && (!fresh || stale) && (
        <button
          type="button"
          onClick={() => void studio.analyze(stale ? (a?.overrides ?? {}) : {})}
          className={`flex h-12 items-center justify-center rounded-hw border text-[16px] font-extrabold tracking-[0.08em] ${
            stale ? 'border-warn/70 text-warn' : 'border-sigdark bg-sig text-ink'
          }`}
        >
          {stale ? 'ZUSCHNITT GEÄNDERT · NEU ANALYSIEREN' : 'BEAT ANALYSIEREN'}
        </button>
      )}

      {fresh && (
        <>
          {/* Einstieg */}
          <div className="flex items-center justify-between rounded-hw border border-line bg-panel px-3 py-2">
            <div className="flex flex-col">
              <span className="font-mono text-[10px] tracking-[0.12em] text-mute">EINSTIEG</span>
              <span className="font-mono text-[20px] font-bold leading-tight">
                TAKT {fresh.entryBar}{' '}
                <span className="text-[11px] font-normal text-mute">
                  {formatTime(barStart(fresh, fresh.entryBar) - beat.trimStart)}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                // einen Takt Vorlauf, damit man reinkommt
                const t = barStart(fresh, Math.max(1, fresh.entryBar - 1))
                if (player.playing) player.seek(t)
                else void player.play(Math.max(beat.trimStart, t))
              }}
              className="h-11 rounded-hw border border-line2 bg-key px-3 text-[14px] font-semibold tracking-[0.06em]"
            >
              ZUM EINSTIEG ▸
            </button>
          </div>

          {/* Silben pro Takt */}
          <div className="flex flex-col gap-1">
            <span className="font-mono text-[10px] tracking-[0.12em] text-mute">
              SILBEN PRO TAKT · {fmtNum(fresh.beatPeriod * fresh.beatsPerBar, 2)} S JE TAKT
            </span>
            <div className="grid grid-cols-3 gap-2">
              {syllablesPerBar(fresh).map((r) => (
                <div key={r.id} className="flex flex-col items-center rounded-hw border border-line bg-panel py-[6px]">
                  <span className={`font-mono text-[22px] font-bold leading-none ${r.id === 'normal' ? 'text-sig' : 'text-fg'}`}>
                    {r.count}
                  </span>
                  <span className="mt-1 text-[11px] font-semibold tracking-[0.1em] text-dim">{r.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Korrekturen */}
          <div className="mt-1 flex flex-col gap-1">
            <span className="font-mono text-[10px] tracking-[0.12em] text-mute">
              KORREKTUR · MIT KLICK PRÜFEN, OB DAS RASTER SITZT
            </span>
            <div className="grid grid-cols-6 gap-[6px]">
              <FixKey
                top="KLICK"
                small
                label={player.clickOn ? 'AN' : 'AUS'}
                active={player.clickOn}
                aria="Klick auf dem Raster an oder aus"
                onClick={() => player.setClick(!player.clickOn, grid)}
              />
              <FixKey
                top="½×"
                label="TEMPO"
                aria="Tempo halbieren"
                onClick={() =>
                  studio.correctAnalysis((o) => ({
                    ...o,
                    tempoFactor: Math.max(0.25, (o.tempoFactor ?? 1) / 2),
                    downbeatShift: 0,
                  }))
                }
              />
              <FixKey
                top="2×"
                label="TEMPO"
                aria="Tempo verdoppeln"
                onClick={() =>
                  studio.correctAnalysis((o) => ({
                    ...o,
                    tempoFactor: Math.min(4, (o.tempoFactor ?? 1) * 2),
                    downbeatShift: 0,
                  }))
                }
              />
              <FixKey
                top="◂ 1"
                label="FRÜHER"
                aria="Takt 1 einen Schlag früher"
                onClick={() => studio.correctAnalysis((o) => ({ ...o, downbeatShift: (o.downbeatShift ?? 0) - 1 }))}
              />
              <FixKey
                top="1 ▸"
                label="SPÄTER"
                aria="Takt 1 einen Schlag später"
                onClick={() => studio.correctAnalysis((o) => ({ ...o, downbeatShift: (o.downbeatShift ?? 0) + 1 }))}
              />
              <FixKey
                top={fresh.beatsPerBar === 4 ? '3/4' : '4/4'}
                label="TAKTART"
                aria={`Taktart auf ${fresh.beatsPerBar === 4 ? '3/4' : '4/4'} umstellen`}
                onClick={() =>
                  studio.correctAnalysis((o, bpb) => ({ ...o, beatsPerBar: bpb === 4 ? 3 : 4, downbeatShift: 0 }))
                }
              />
            </div>
            {hasOverrides(fresh.overrides) && (
              <button
                type="button"
                onClick={() => studio.correctAnalysis(() => ({}))}
                className="self-start font-mono text-[11px] text-dim underline decoration-line2 underline-offset-4"
              >
                KORREKTUREN ZURÜCKSETZEN (ERKANNT: {fmtNum(fresh.detectedBpm)} BPM)
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
