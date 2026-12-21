import type { ReactNode } from 'react'

/** Hardware-Taste mit Siebdruck-Beschriftung darunter (Mischpult-Stil). */
export function HwKey(props: {
  label: string
  icon: ReactNode
  onClick?: () => void
  variant?: 'normal' | 'primary' | 'toggle' | 'rec'
  active?: boolean
  disabled?: boolean
  wide?: boolean
  ariaLabel?: string
}) {
  const { label, icon, onClick, variant = 'normal', active, disabled, wide, ariaLabel } = props
  const base =
    'hw-key h-[58px] rounded-hw border border-b-[3px] flex items-center justify-center transition-transform disabled:opacity-40'
  const look =
    variant === 'primary'
      ? 'bg-sig border-sigdark text-ink'
      : variant === 'rec'
        ? active
          ? 'bg-rec border-[#A3221B] text-ink'
          : 'bg-key border-rec text-rec'
      : variant === 'toggle' && active
        ? 'bg-key border-sig text-sig'
        : 'bg-key border-line2 text-fg'
  return (
    <div className="flex flex-col items-center gap-[5px]">
      <button
        type="button"
        aria-label={ariaLabel ?? label}
        aria-pressed={variant === 'toggle' ? !!active : undefined}
        disabled={disabled}
        onClick={onClick}
        className={`${base} ${look} ${wide ? 'w-[84px]' : 'w-[58px]'}`}
      >
        {icon}
      </button>
      <span
        className={`text-[12px] font-semibold tracking-[0.1em] ${
          variant === 'toggle' && active ? 'text-sig' : variant === 'rec' ? 'text-rec' : 'text-dim'
        }`}
      >
        {label}
      </span>
    </div>
  )
}

/** Drehregler (nur Anzeige). value 0..1 → -135°..+135° */
export function Knob(props: { value: number; label: string; display: string; disabled?: boolean; hint?: string }) {
  const deg = -135 + Math.max(0, Math.min(1, props.value)) * 270
  return (
    <div className={`flex flex-col items-center gap-[5px] ${props.disabled ? 'opacity-40' : ''}`} title={props.hint}>
      <div
        role="img"
        aria-label={`${props.label} ${props.display}${props.hint ? ' – ' + props.hint : ''}`}
        className="relative h-[58px] w-[58px] rounded-full border border-line2 bg-key"
      >
        <div
          className="absolute left-[27px] top-[5px] h-[16px] w-[3px] bg-fg"
          style={{ transformOrigin: '1.5px 23px', transform: `rotate(${deg}deg)` }}
        />
      </div>
      <span className="text-[12px] font-semibold tracking-[0.1em] text-dim">
        {props.label} <span className="font-mono text-fg">{props.display}</span>
      </span>
    </div>
  )
}

export function SectionLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="text-[15px] font-extrabold tracking-[0.1em]">
      {children}
    </label>
  )
}

/** Kleine Plakette für Funktionen, die erst in einer späteren Phase kommen. */
export function PhaseTag({ phase }: { phase: number }) {
  return (
    <span className="rounded-[2px] border border-line2 px-1 font-mono text-[10px] text-mute">PHASE {phase}</span>
  )
}

/**
 * Schieberegler (Fader) im Mischpult-Stil: Beschriftung links, Wert rechts.
 * `center` zeichnet eine Mittelmarke (z.B. EQ 0 dB, Panorama Mitte); die Füllung geht dann von der Mitte aus.
 * `onCommit` kommt beim Loslassen (zum Speichern).
 */
export function Fader(props: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  center?: number
  display: string
  disabled?: boolean
  onChange: (v: number) => void
  ariaLabel?: string
}) {
  const { label, value, min, max, step = 0.1, center, display, disabled, onChange } = props
  const pos = (v: number) => ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * 100
  const p = pos(value)
  const c = center === undefined ? 0 : pos(center)
  const left = Math.min(p, c)
  const width = Math.abs(p - c)
  return (
    <div className={`grid ${label ? 'grid-cols-[92px_1fr_70px]' : 'grid-cols-[1fr_56px]'} items-center gap-2 ${disabled ? 'opacity-40' : ''}`}>
      {label && <span className="text-[13px] font-bold leading-tight tracking-[0.08em] text-dim">{label}</span>}
      <div className="relative h-11">
        <div className="pointer-events-none absolute left-[9px] right-[9px] top-1/2 h-[4px] -translate-y-1/2 rounded-[1px] bg-line2">
          <div className="absolute top-0 h-full bg-sig" style={{ left: `${left}%`, width: `${width}%` }} />
          {center !== undefined && <div className="absolute top-[-5px] h-[14px] w-px bg-mute" style={{ left: `${c}%` }} />}
        </div>
        <input
          type="range"
          className="fader absolute inset-0 w-full"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-label={props.ariaLabel ?? label}
          aria-valuetext={display}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={() => center !== undefined && onChange(center)}
        />
      </div>
      <span className="text-right font-mono text-[13px] font-bold">{display}</span>
    </div>
  )
}

/** Umschalter mit mehreren Feldern (z.B. AUS | SANFT | HART) */
export function Segmented<T extends string | number | null>(props: {
  options: { id: T; label: string }[]
  value: T
  onChange: (v: T) => void
  disabled?: boolean
  ariaLabel: string
}) {
  return (
    <div role="group" aria-label={props.ariaLabel} className={`grid overflow-hidden rounded-hw border border-line ${props.disabled ? 'opacity-40' : ''}`} style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }}>
      {props.options.map((o, i) => {
        const on = o.id === props.value
        return (
          <button
            key={String(o.id)}
            type="button"
            aria-pressed={on}
            disabled={props.disabled}
            onClick={() => props.onChange(o.id)}
            className={`h-11 truncate px-1 text-[14px] font-bold tracking-[0.06em] ${i > 0 ? 'border-l border-line' : ''} ${on ? 'bg-sig text-ink' : 'text-dim'}`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
