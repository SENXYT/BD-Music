/**
 * Abschnitte selbst einteilen: Art ändern (Intro/Part/Hook/Bridge/Outro), Grenzen
 * verschieben, an der Abspielposition teilen, mit dem nächsten verbinden.
 * `only` = nur diesen einen Abschnitt zeigen (im Studio beim gewählten Bereich).
 */
import { useState } from 'react'
import { barSeconds, barStart, positionAt } from '../analysis/flow'
import { SECTION_KINDS, mergeNext, moveBoundary, sectionIndexAt, setKind, splitAt, withSections } from '../analysis/sections'
import { formatTime } from '../audio/engine'
import type { Studio } from '../state/useStudio'
import type { BeatAnalysis, BeatSection } from '../storage'
import { SectionLabel, Segmented } from '../ui/controls'

const btn = 'h-11 rounded-hw border border-line2 bg-key px-2 text-[13px] font-bold tracking-[0.06em] disabled:opacity-40'

function Stepper(props: { label: string; value: number; onMinus: () => void; onPlus: () => void; minusOk: boolean; plusOk: boolean; aria: string }) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="font-mono text-[10px] tracking-[0.1em] text-mute">{props.label}</span>
      <div className="grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-hw border border-line2">
        <button type="button" aria-label={`${props.aria} einen Takt früher`} disabled={!props.minusOk} onClick={props.onMinus} className="h-11 bg-key font-mono text-[16px] font-bold disabled:opacity-30">
          ◂
        </button>
        <span className="flex items-center justify-center border-x border-line2 font-mono text-[16px] font-bold">T {props.value}</span>
        <button type="button" aria-label={`${props.aria} einen Takt später`} disabled={!props.plusOk} onClick={props.onPlus} className="h-11 bg-key font-mono text-[16px] font-bold disabled:opacity-30">
          ▸
        </button>
      </div>
    </div>
  )
}

export function SectionEditor(props: {
  studio: Studio
  analysis: BeatAnalysis
  /** nur diesen Abschnitt (Index) zeigen */
  only?: number
  /** nach dem Ändern: neuer Bereich dieses Abschnitts (damit eine Auswahl im Studio mitgeht) */
  onChanged?: (sections: BeatSection[], focus: number) => void
}) {
  const { studio, analysis: a, only } = props
  const { player } = studio
  const [open, setOpen] = useState<number | null>(only ?? null)
  const sections = a.sections
  const manual = !!a.manualSections?.length
  const playBar = Math.max(1, Math.min(a.barCount, positionAt(a, player.currentTime).bar))

  const apply = (next: BeatSection[], focus: number) => {
    studio.setAnalysis((x) => withSections(x, next))
    props.onChanged?.(next, focus)
  }

  const listen = (s: BeatSection) => {
    const from = Math.max(player.range.start, barStart(a, s.startBar))
    if (player.playing) player.seek(from)
    else void player.play(from)
  }

  const rows = only !== undefined ? [only] : sections.map((_, i) => i)
  const splitIdx = sectionIndexAt(sections, playBar)
  const canSplitHere = splitIdx >= 0 && playBar > sections[splitIdx].startBar

  return (
    <div className="flex flex-col gap-2">
      {only === undefined && (
        <>
          <div className="flex items-baseline justify-between">
            <SectionLabel>ABSCHNITTE</SectionLabel>
            <span className="font-mono text-[11px] text-mute">{manual ? 'SELBST EINGETEILT' : 'AUTOMATISCH ERKANNT'}</span>
          </div>
          <p className="m-0 text-[13px] leading-snug text-mute">
            Falsch erkannt? Abschnitt antippen und Art oder Grenzen ändern. Oder Beat abspielen, an der richtigen Stelle anhalten und
            „NEUER ABSCHNITT AB T …“ drücken.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={btn}
              disabled={!canSplitHere}
              onClick={() => {
                const next = splitAt(sections, playBar)
                apply(next, splitIdx + 1)
                setOpen(splitIdx + 1)
              }}
            >
              NEUER ABSCHNITT AB T {playBar}
            </button>
            <button type="button" className={`${btn} text-dim`} disabled={!manual} onClick={() => studio.resetSections()}>
              AUTOMATISCH (ZURÜCK)
            </button>
          </div>
        </>
      )}

      {rows.map((i) => {
        const s = sections[i]
        if (!s) return null
        const isOpen = only !== undefined || open === i
        const len = s.endBar - s.startBar
        const tStart = barStart(a, s.startBar) - a.trimStart
        return (
          <div key={`${i}-${s.startBar}`} className={`flex flex-col gap-2 rounded-hw border ${isOpen ? 'border-line2 bg-panel p-2' : 'border-line'}`}>
            {only === undefined && (
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : i)}
                className="flex min-h-11 items-center gap-2 px-2 text-left"
              >
                <span className={`text-[16px] font-extrabold tracking-[0.06em] ${s.kind === 'hook' ? 'text-sig' : s.kind === 'bridge' ? 'text-warn' : s.kind === 'part' ? 'text-fg' : 'text-dim'}`}>
                  {s.label}
                </span>
                <span className="font-mono text-[11px] text-mute">
                  T {s.startBar}–{s.endBar - 1} · {len} {len === 1 ? 'TAKT' : 'TAKTE'} · {formatTime(Math.max(0, tStart), false)}
                </span>
                <span className="ml-auto font-mono text-[12px] text-mute">{isOpen ? '▴' : '▾'}</span>
              </button>
            )}
            {isOpen && (
              <>
                <Segmented
                  ariaLabel={`Art von ${s.label}`}
                  options={SECTION_KINDS.map((k) => ({ id: k.id, label: k.label }))}
                  value={s.kind}
                  onChange={(k) => apply(setKind(sections, i, k), i)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Stepper
                    label="BEGINNT BEI"
                    aria={`Beginn von ${s.label}`}
                    value={s.startBar}
                    minusOk={i > 0 && s.startBar - 1 > sections[i - 1].startBar}
                    plusOk={i > 0 && s.startBar + 1 < s.endBar}
                    onMinus={() => apply(moveBoundary(sections, i - 1, -1), i)}
                    onPlus={() => apply(moveBoundary(sections, i - 1, 1), i)}
                  />
                  <Stepper
                    label="ENDET NACH"
                    aria={`Ende von ${s.label}`}
                    value={s.endBar - 1}
                    minusOk={i < sections.length - 1 && s.endBar - 1 > s.startBar}
                    plusOk={i < sections.length - 1 && s.endBar + 1 < sections[i + 1].endBar}
                    onMinus={() => apply(moveBoundary(sections, i, -1), i)}
                    onPlus={() => apply(moveBoundary(sections, i, 1), i)}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" className={btn} onClick={() => listen(s)}>
                    ANHÖREN
                  </button>
                  <button
                    type="button"
                    className={btn}
                    disabled={!(playBar > s.startBar && playBar < s.endBar)}
                    onClick={() => apply(splitAt(sections, playBar), i)}
                    aria-label={`${s.label} bei Takt ${playBar} teilen`}
                  >
                    TEILEN T {playBar}
                  </button>
                  <button type="button" className={btn} disabled={i >= sections.length - 1} onClick={() => apply(mergeNext(sections, i), i)}>
                    + NÄCHSTER
                  </button>
                </div>
                <p className="m-0 text-[12px] leading-snug text-mute">
                  TEILEN = neuer Abschnitt ab der Abspielposition. + NÄCHSTER = mit dem folgenden Abschnitt verbinden. Ein Takt ={' '}
                  {(Math.round(barSeconds(a) * 100) / 100).toString().replace('.', ',')} s. Der Text bleibt in seinen Takten.
                </p>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
