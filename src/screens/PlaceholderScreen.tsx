import { PhaseTag } from '../ui/controls'

export function PlaceholderScreen(props: { title: string; phase: number; items: string[] }) {
  return (
    <div className="flex flex-col gap-4 px-4 py-6">
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[30px] font-extrabold tracking-[0.06em]">{props.title}</h2>
        <PhaseTag phase={props.phase} />
      </div>
      <p className="m-0 text-[17px] text-dim">Dieser Bereich wird in Phase {props.phase} gebaut. Geplant:</p>
      <ul className="m-0 flex list-none flex-col gap-0 p-0">
        {props.items.map((it, i) => (
          <li key={it} className="flex gap-3 border-b border-line py-2 text-[17px]">
            <span className="w-6 font-mono text-[12px] leading-[26px] text-mute">{String(i + 1).padStart(2, '0')}</span>
            {it}
          </li>
        ))}
      </ul>
    </div>
  )
}
