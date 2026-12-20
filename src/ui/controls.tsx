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
