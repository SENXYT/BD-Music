import { useMemo } from 'react'
import { barStart, positionAt } from '../analysis/flow'
import type { LyricBlock } from '../lyrics/layout'
import type { BeatAnalysis } from '../storage/types'

/**
 * Teleprompter beim Aufnehmen (Studio): aktueller Takt groß, davor klein, danach mittel/klein.
 * Darunter Schlag-Kästchen, die im Takt aufleuchten. Vor dem Bereich: Vorzähler.
 */
export function Teleprompter(props: {
  analysis: BeatAnalysis
  blocks: LyricBlock[]
  /** aktuelle Songzeit */
  time: number
  /** läuft gerade etwas (Wiedergabe oder Aufnahme)? */
  running: boolean
  recording: boolean
  /** gewählter Bereich in Takten, Ende exklusiv */
  fromBar: number
  toBar: number
}) {
  const { analysis: a, blocks, time, running, recording, fromBar, toBar } = props

  // Text und Abschnitt je Takt (Hook-Baustein ist hier schon aufgelöst)
  const { text, section } = useMemo(() => {
    const text = new Map<number, string>()
    const section = new Map<number, string>()
    for (const b of blocks)
      for (const r of b.rows)
        if (r.bar > 0) {
          text.set(r.bar, r.text.trim())
          section.set(r.bar, b.title)
        }
    return { text, section }
  }, [blocks])

  const pos = running ? positionAt(a, time) : null
  // Ruhezustand: Anfang des Bereichs zeigen
  const cur = pos ? pos.bar : fromBar
  const countIn = !!pos && time < barStart(a, fromBar) - 0.03
  const after = !!pos && cur >= toBar

  const line = (bar: number) => {
    if (bar < 1 || bar > a.barCount) return null
    return text.get(bar) ?? ''
  }

  const small = (bar: number, size: string, color: string) => {
    const t = line(bar)
    if (t === null) return <div className={`min-h-[1.4em] ${size}`} />
    const outside = bar < fromBar || bar >= toBar
    return (
      <div className={`flex items-baseline gap-3 ${size} ${outside ? 'opacity-50' : ''}`}>
        <span className="w-7 shrink-0 text-right font-mono text-[12px] text-mute">{String(bar).padStart(2, '0')}</span>
        <span className={`min-w-0 break-words leading-tight ${t ? color : 'text-mute'}`}>{t || '—'}</span>
      </div>
    )
  }

  const beats = Array.from({ length: a.beatsPerBar }, (_, i) => i + 1)
  const litColor = recording ? 'bg-rec border-rec' : 'bg-sig border-sig'

  let big: React.ReactNode
  if (countIn) {
    big = (
      <div className="flex items-baseline gap-3">
        <span className="w-7 shrink-0" />
        <span className="font-mono text-[40px] font-bold leading-none text-fg">
          {pos ? pos.beat : ''}
          <span className="ml-3 font-ui text-[18px] font-bold tracking-[0.12em] text-dim">EINZÄHLEN</span>
        </span>
      </div>
    )
  } else if (after) {
    big = (
      <div className="flex items-baseline gap-3">
        <span className="w-7 shrink-0" />
        <span className="text-[30px] font-extrabold tracking-[0.1em] text-dim">ENDE</span>
      </div>
    )
  } else {
    const t = line(cur) ?? ''
    big = (
      <div className="flex items-baseline gap-3">
        <span className={`w-7 shrink-0 text-right font-mono text-[14px] font-bold ${recording ? 'text-rec' : 'text-sig'}`}>
          {String(cur).padStart(2, '0')}
        </span>
        <span className={`min-w-0 break-words text-[30px] font-bold leading-[1.15] ${t ? 'text-fg' : 'text-mute'}`}>
          {t || '— Pause —'}
        </span>
      </div>
    )
  }

  const nextBar = countIn ? fromBar : cur + 1
  return (
    <div
      className="flex min-h-[262px] flex-col justify-center gap-[10px] rounded-hw border border-line bg-panel px-3 py-3"
      aria-live="off"
    >
      <div className="flex items-baseline justify-between font-mono text-[11px] tracking-[0.1em] text-mute">
        <span className={recording ? 'text-rec' : ''}>
          {recording ? '● AUFNAHME' : running ? 'WIEDERGABE' : 'TELEPROMPTER'}
        </span>
        <span>{section.get(countIn ? fromBar : cur) ?? ''}</span>
      </div>
      {small(countIn ? fromBar - 1 : cur - 1, 'text-[16px]', 'text-dim')}
      {big}
      <div className="flex items-center gap-[6px] pl-10" aria-hidden="true">
        {beats.map((b) => (
          <span
            key={b}
            className={`h-[14px] w-[22px] rounded-[2px] border ${
              pos && !after && b <= pos.beat ? litColor : 'border-line2 bg-transparent'
            }`}
          />
        ))}
        {pos && !countIn && !after && (
          <span className="ml-2 font-mono text-[12px] text-mute">
            TAKT {pos.bar}.{pos.beat}
          </span>
        )}
      </div>
      {small(nextBar, 'text-[21px] font-semibold', 'text-fg')}
      {small(nextBar + 1, 'text-[16px]', 'text-dim')}
    </div>
  )
}
