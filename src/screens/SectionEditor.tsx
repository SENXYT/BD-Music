/**
 * Abschnitte selbst einteilen: Art ändern (Intro/Part/Hook/Bridge/Outro), Grenzen
 * verschieben, teilen, verbinden, löschen, alle löschen, neuen Abschnitt ab Takt x
 * einfügen und „SCHNELL EINTEILEN“ (Bauplan: Intro, dann abwechselnd Part/Hook).
 * `only` = nur diesen einen Abschnitt zeigen (im Studio beim gewählten Bereich).
 * Jede Änderung geht über `studio.setAnalysis` → RÜCKGÄNGIG oben im Kopf geht immer.
 */
import { useState } from 'react'
import { barSeconds, barStart, positionAt } from '../analysis/flow'
import {
  QUICK_OPTIONS,
  SECTION_KINDS,
  buildSections,
  clearSections,
  guessPlan,
  insertAt,
  mergeNext,
  moveBoundary,
  removeAt,
  removedFocus,
  setKind,
  splitAt,
  withSections,
  type QuickPlan,
} from '../analysis/sections'
import { formatTime } from '../audio/engine'
import type { Studio } from '../state/useStudio'
import type { BeatAnalysis, BeatSection, SectionKind } from '../storage'
import { SectionLabel, Segmented } from '../ui/controls'

const btn = 'h-11 rounded-hw border border-line2 bg-key px-2 text-[13px] font-bold tracking-[0.06em] disabled:opacity-40'
const small = 'font-mono text-[10px] tracking-[0.1em] text-mute'

/** Farbe der Beschriftung je Art (wie im Studio-Lineal) */
export const kindText = (k: SectionKind) =>
  k === 'hook' ? 'text-sig' : k === 'bridge' ? 'text-warn' : k === 'part' ? 'text-fg' : 'text-dim'
const kindBlock = (k: SectionKind) =>
  k === 'hook'
    ? 'border-sig/60 bg-sigbg text-sig'
    : k === 'part'
      ? 'border-line2 bg-key text-fg'
      : k === 'bridge'
        ? 'border-warn/50 bg-[#1F1608] text-warn'
        : 'border-line bg-panel text-mute'

function Stepper(props: { label: string; value: number; onMinus: () => void; onPlus: () => void; minusOk: boolean; plusOk: boolean; aria: string }) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className={small}>{props.label}</span>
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

/** Kurzname im Streifen (schmale Blöcke) */
const stripLabel = (s: BeatSection) =>
  s.kind === 'part' ? s.label.replace('PART ', 'P') : s.kind === 'bridge' ? 'BR' : s.kind === 'intro' ? 'IN' : s.kind === 'outro' ? 'OUT' : 'HOOK'

/** Einteilung als schmaler Streifen (Breite = Länge), z.B. als Vorschau */
export function SectionStrip({ sections, barCount }: { sections: BeatSection[]; barCount: number }) {
  return (
    <div className="flex h-9 w-full overflow-hidden rounded-hw border border-line" aria-hidden>
      {sections.map((s, i) => (
        <div
          key={`${i}-${s.startBar}`}
          className={`flex min-w-0 items-center justify-center border-r last:border-r-0 ${kindBlock(s.kind)}`}
          style={{ width: `${((s.endBar - s.startBar) / Math.max(1, barCount)) * 100}%` }}
        >
          <span className="truncate px-[2px] text-[10px] font-bold tracking-[0.04em]">
            {stripLabel(s)}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Bauplan: Intro, dann abwechselnd Part/Hook, Rest = Outro */
function QuickBuilder(props: { a: BeatAnalysis; onApply: (s: BeatSection[]) => void; onClose: () => void }) {
  const { a } = props
  const [plan, setPlan] = useState<QuickPlan>(() => guessPlan(a.sections))
  const preview = buildSections(a.barCount, plan)
  const set = (p: Partial<QuickPlan>) => setPlan({ ...plan, ...p })
  const bars = (v: number, none?: string) => ({ id: v, label: v === 0 && none ? none : String(v) })
  return (
    <div className="flex flex-col gap-2 rounded-hw border border-sig/60 bg-panel p-2">
      <div className="flex items-baseline justify-between">
        <span className="text-[15px] font-extrabold tracking-[0.1em]">SCHNELL EINTEILEN</span>
        <span className="font-mono text-[11px] text-mute">{a.barCount} TAKTE</span>
      </div>
      <p className="m-0 text-[13px] leading-snug text-mute">
        Die meisten Beats laufen so: Intro, dann immer abwechselnd Part und Hook. Längen in Takten wählen, Vorschau prüfen, ÜBERNEHMEN.
      </p>
      <span className={small}>INTRO</span>
      <Segmented ariaLabel="Intro in Takten" options={QUICK_OPTIONS.intro.map((v) => bars(v, 'KEINS'))} value={plan.intro} onChange={(v) => set({ intro: v })} />
      <span className={small}>DANACH ZUERST</span>
      <Segmented
        ariaLabel="Nach dem Intro zuerst"
        options={[
          { id: 'part', label: 'PART' },
          { id: 'hook', label: 'HOOK' },
        ]}
        value={plan.first}
        onChange={(v) => set({ first: v })}
      />
      <span className={small}>PART (TAKTE)</span>
      <Segmented ariaLabel="Part in Takten" options={QUICK_OPTIONS.part.map((v) => bars(v))} value={plan.part} onChange={(v) => set({ part: v })} />
      <span className={small}>HOOK (TAKTE)</span>
      <Segmented ariaLabel="Hook in Takten" options={QUICK_OPTIONS.hook.map((v) => bars(v))} value={plan.hook} onChange={(v) => set({ hook: v })} />
      <span className={small}>OUTRO</span>
      <Segmented ariaLabel="Outro in Takten" options={QUICK_OPTIONS.outro.map((v) => bars(v, 'NUR REST'))} value={plan.outro} onChange={(v) => set({ outro: v })} />
      <span className={small}>VORSCHAU</span>
      <SectionStrip sections={preview} barCount={a.barCount} />
      <p className="m-0 font-mono text-[11px] leading-relaxed text-dim" aria-label="Vorschau der Einteilung">
        {preview.map((s) => `${s.label} ${s.endBar - s.startBar}`).join(' · ')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={`${btn} text-dim`} onClick={props.onClose}>
          ABBRECHEN
        </button>
        <button type="button" className="h-11 rounded-hw border border-sigdark bg-sig px-2 text-[13px] font-extrabold tracking-[0.06em] text-ink" onClick={() => props.onApply(preview)}>
          ÜBERNEHMEN
        </button>
      </div>
      <p className="m-0 text-[12px] leading-snug text-mute">Danach kannst du jeden Abschnitt noch einzeln ändern oder löschen. Der Text bleibt in seinen Takten.</p>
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
  const [quick, setQuick] = useState(false)
  const [addKind, setAddKind] = useState<SectionKind>('hook')
  /** gewählter Takt für „NEUER ABSCHNITT“ (null = folgt der Abspielposition) */
  const [addBar, setAddBar] = useState<number | null>(null)
  const sections = a.sections
  const manual = !!a.manualSections?.length
  const playBar = Math.max(1, Math.min(a.barCount, positionAt(a, player.currentTime).bar))
  const newBar = Math.max(2, Math.min(a.barCount, addBar ?? playBar))

  const apply = (next: BeatSection[], focus: number) => {
    studio.setAnalysis((x) => withSections(x, next))
    props.onChanged?.(next, focus)
  }

  const remove = (i: number) => {
    apply(removeAt(sections, i), removedFocus(i))
    setOpen(null)
  }

  const listen = (s: BeatSection) => {
    const from = Math.max(player.range.start, barStart(a, s.startBar))
    if (player.playing) player.seek(from)
    else void player.play(from)
  }

  const rows = only !== undefined ? [only] : sections.map((_, i) => i)

  return (
    <div className="flex flex-col gap-2">
      {only === undefined && (
        <>
          <div className="flex items-baseline justify-between">
            <SectionLabel>ABSCHNITTE</SectionLabel>
            <span className="font-mono text-[11px] text-mute">{manual ? 'SELBST EINGETEILT' : 'AUTOMATISCH ERKANNT'}</span>
          </div>
          <SectionStrip sections={sections} barCount={a.barCount} />
          <p className="m-0 text-[13px] leading-snug text-mute">
            Falsch erkannt? Abschnitt antippen und ändern oder LÖSCHEN. Ganz neu: SCHNELL EINTEILEN oder ALLE LÖSCHEN und dann eigene
            Abschnitte ab Takt x einfügen. Vertippt: RÜCKGÄNGIG oben.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-expanded={quick} className={`${btn} ${quick ? 'border-sig text-sig' : ''}`} onClick={() => setQuick(!quick)}>
              SCHNELL EINTEILEN
            </button>
            <button
              type="button"
              className={btn}
              disabled={sections.length <= 1}
              onClick={() => {
                apply(clearSections(a.barCount), 0)
                setOpen(null)
                setQuick(false)
              }}
            >
              ALLE LÖSCHEN
            </button>
          </div>
          {manual && (
            <button type="button" className={`${btn} text-dim`} onClick={() => studio.resetSections()}>
              AUTOMATISCH ERKENNEN (EIGENE EINTEILUNG WEG)
            </button>
          )}

          {quick && (
            <QuickBuilder
              a={a}
              onClose={() => setQuick(false)}
              onApply={(next) => {
                apply(next, 0)
                setQuick(false)
                setOpen(null)
              }}
            />
          )}

          {/* Neuer Abschnitt ab Takt x */}
          <div className="flex flex-col gap-2 rounded-hw border border-line p-2">
            <span className={small}>NEUER ABSCHNITT</span>
            <Segmented ariaLabel="Art des neuen Abschnitts" options={SECTION_KINDS.map((k) => ({ id: k.id, label: k.label }))} value={addKind} onChange={setAddKind} />
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <Stepper
                label={addBar === null ? 'AB TAKT (ABSPIELPOSITION)' : 'AB TAKT'}
                aria="Neuer Abschnitt"
                value={newBar}
                minusOk={newBar > 2}
                plusOk={newBar < a.barCount}
                onMinus={() => setAddBar(newBar - 1)}
                onPlus={() => setAddBar(newBar + 1)}
              />
              <button
                type="button"
                className="h-11 rounded-hw border border-sigdark bg-sig px-3 text-[13px] font-extrabold tracking-[0.06em] text-ink disabled:opacity-40"
                disabled={a.barCount < 2}
                onClick={() => {
                  const next = insertAt(sections, newBar, addKind)
                  const at = next.findIndex((s) => s.startBar === newBar)
                  apply(next, Math.max(0, at))
                  setOpen(at >= 0 ? at : null)
                  setAddBar(null)
                }}
              >
                EINFÜGEN
              </button>
            </div>
            <p className="m-0 text-[12px] leading-snug text-mute">
              Läuft bis zum nächsten Abschnitt. Tipp: Beat abspielen, an der Stelle anhalten – der Takt steht dann schon hier.
            </p>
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
              <div className="flex items-stretch">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : i)}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-2 text-left"
                >
                  <span className={`text-[16px] font-extrabold tracking-[0.06em] ${kindText(s.kind)}`}>{s.label}</span>
                  <span className="truncate font-mono text-[11px] text-mute">
                    T {s.startBar}–{s.endBar - 1} · {len} · {formatTime(Math.max(0, tStart), false)}
                  </span>
                  <span className="ml-auto font-mono text-[12px] text-mute">{isOpen ? '▴' : '▾'}</span>
                </button>
                {!isOpen && (
                  <button
                    type="button"
                    aria-label={`${s.label} löschen`}
                    disabled={sections.length <= 1}
                    onClick={() => remove(i)}
                    className="h-11 shrink-0 border-l border-line px-3 text-[12px] font-bold tracking-[0.06em] text-dim disabled:opacity-30"
                  >
                    LÖSCHEN
                  </button>
                )}
              </div>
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
                <div className="grid grid-cols-2 gap-2">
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
                  <button
                    type="button"
                    className={`${btn} text-warn`}
                    disabled={sections.length <= 1}
                    aria-label={`${s.label} löschen`}
                    onClick={() => remove(i)}
                  >
                    LÖSCHEN
                  </button>
                </div>
                <p className="m-0 text-[12px] leading-snug text-mute">
                  LÖSCHEN = die Takte gehen an den Abschnitt davor{i === 0 ? ' (beim ersten: an den nächsten)' : ''}. TEILEN = neuer Abschnitt
                  ab der Abspielposition. + NÄCHSTER = mit dem folgenden verbinden. Ein Takt ={' '}
                  {(Math.round(barSeconds(a) * 100) / 100).toString().replace('.', ',')} s. Der Text bleibt in seinen Takten.
                </p>
              </>
            )}
          </div>
        )
      })}

      {only === undefined && sections.length <= 1 && (
        <p className="m-0 text-[13px] leading-snug text-mute">
          Nur noch ein Abschnitt. Lege oben mit NEUER ABSCHNITT deine eigenen an (z.B. HOOK ab Takt 9) oder nimm SCHNELL EINTEILEN.
        </p>
      )}
    </div>
  )
}
