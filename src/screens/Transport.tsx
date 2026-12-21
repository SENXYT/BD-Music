/**
 * Transport-Leiste unten (immer sichtbar, wie in Studio-Apps): Anfang, Play/Pause, Aufnahme,
 * Schleife, Klick und die Position (Takt.Schlag + Zeit).
 */
import { useEffect, useReducer } from 'react'
import { isStale, positionAt, sectionAt } from '../analysis/flow'
import { formatTime } from '../audio/engine'
import type { Recorder } from '../recording/useRecorder'
import type { Studio } from '../state/useStudio'
import { IconLoop, IconMetronome, IconPause, IconPlay, IconRec, IconStop, IconToStart } from '../ui/icons'

function Key(props: {
  label: string
  icon: React.ReactNode
  onClick: () => void
  look?: 'normal' | 'primary' | 'toggle' | 'rec'
  on?: boolean
  disabled?: boolean
  w: number
  aria?: string
}) {
  const { look = 'normal', on } = props
  const cls =
    look === 'primary'
      ? 'bg-sig border-sigdark text-ink'
      : look === 'rec'
        ? on
          ? 'bg-rec border-[#A3221B] text-ink'
          : 'bg-key border-rec text-rec'
        : look === 'toggle' && on
          ? 'bg-key border-sig text-sig'
          : 'bg-key border-line2 text-fg'
  return (
    <div className="flex flex-col items-center gap-[3px]">
      <button
        type="button"
        aria-label={props.aria ?? props.label}
        aria-pressed={look === 'toggle' ? !!on : undefined}
        disabled={props.disabled}
        onClick={props.onClick}
        className={`hw-key flex h-12 items-center justify-center rounded-hw border border-b-[3px] disabled:opacity-40 ${cls}`}
        style={{ width: props.w }}
      >
        {props.icon}
      </button>
      <span className={`text-[10px] font-semibold tracking-[0.1em] ${look === 'toggle' && on ? 'text-sig' : look === 'rec' ? 'text-rec' : 'text-dim'}`}>
        {props.label}
      </span>
    </div>
  )
}

export function Transport({ studio, rec, onRec }: { studio: Studio; rec: Recorder; onRec: () => void }) {
  const { player, project, audio } = studio
  const [, tick] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    if (!player.playing) return
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [player.playing])
  const beat = project?.beat
  const raw = project?.analysis
  const fresh = raw && beat && raw.fileId === beat.fileId && !isStale(raw, beat) ? raw : null
  const t = player.currentTime
  const pos = fresh ? positionAt(fresh, t) : null
  const section = fresh && pos ? sectionAt(fresh, pos.bar) : undefined
  const noBeat = !audio || !beat
  const recording = rec.recording
  const grid = fresh ? { firstDownbeat: fresh.firstDownbeat, period: fresh.beatPeriod, beatsPerBar: fresh.beatsPerBar } : null

  return (
    <footer className="flex items-start gap-[6px] border-t border-line bg-ink px-3 pb-2 pt-2">
      <Key label="ANFANG" w={44} icon={<IconToStart size={20} />} disabled={noBeat || rec.busy} onClick={() => player.seek(player.range.start)} />
      <Key
        label={player.playing && !recording ? 'PAUSE' : 'PLAY'}
        w={56}
        look="primary"
        icon={player.playing && !recording ? <IconPause size={22} /> : <IconPlay size={22} />}
        disabled={noBeat || rec.busy}
        onClick={() => player.toggle()}
      />
      <Key
        label={recording ? 'STOP' : rec.phase === 'saving' ? 'SPEICHERT' : 'REC'}
        w={60}
        look="rec"
        on={recording}
        icon={recording ? <IconStop size={22} /> : <IconRec size={24} />}
        disabled={noBeat || rec.phase === 'starting' || rec.phase === 'saving' || rec.measuring}
        aria={recording ? 'Aufnahme stoppen und speichern' : 'Aufnahme starten'}
        onClick={() => (recording ? void rec.stop(true) : onRec())}
      />
      <Key
        label="LOOP"
        w={44}
        look="toggle"
        on={player.loop}
        icon={<IconLoop size={20} />}
        disabled={noBeat || rec.busy}
        onClick={() => player.setLoop(!player.loop)}
      />
      <Key
        label="KLICK"
        w={44}
        look="toggle"
        on={player.clickOn}
        icon={<IconMetronome size={20} />}
        disabled={!grid}
        onClick={() => player.setClick(!player.clickOn, grid)}
      />
      <div className="flex min-w-0 flex-1 flex-col items-end justify-start pt-[2px] font-mono">
        <span className={`text-[10px] tracking-[0.12em] ${recording ? 'text-rec' : 'text-mute'}`}>
          {recording ? '● REC' : pos && pos.bar > 0 ? 'TAKT' : pos ? 'AUFTAKT' : 'ZEIT'}
        </span>
        <span className="text-[21px] font-bold leading-none">{pos && pos.bar > 0 ? `${pos.bar}.${pos.beat}` : formatTime(Math.max(0, t - (beat?.trimStart ?? 0)), false)}</span>
        <span className={`max-w-full truncate text-[10px] ${section?.kind === 'hook' ? 'text-sig' : 'text-dim'}`}>
          {pos ? `${formatTime(Math.max(0, t - (beat?.trimStart ?? 0)), false)} ${section ? `· ${section.label}` : ''}` : ''}
        </span>
      </div>
    </footer>
  )
}
