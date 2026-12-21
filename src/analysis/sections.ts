/**
 * Abschnitte (Intro, Part, Hook, Bridge, Outro) selbst einteilen.
 *
 * Die automatische Erkennung liegt manchmal daneben. Der Nutzer kann die Einteilung
 * ändern; gespeichert wird sie in Sekunden (`manualSections`), damit sie bei Korrekturen
 * am Raster (½×, 2×, Takt 1 verschieben) an derselben Stelle im Beat bleibt.
 * Alle Funktionen hier sind rein (ohne Speicher/Oberfläche) und arbeiten mit Takten.
 */
import type { BeatAnalysis, BeatSection, SectionKind } from '../storage/types'
import { barSeconds, barStart } from './flow'

export const SECTION_KINDS: { id: SectionKind; label: string }[] = [
  { id: 'intro', label: 'INTRO' },
  { id: 'part', label: 'PART' },
  { id: 'hook', label: 'HOOK' },
  { id: 'bridge', label: 'BRIDGE' },
  { id: 'outro', label: 'OUTRO' },
]

/** Beschriftungen neu vergeben: Parts werden durchgezählt, Bridges bei mehreren auch. */
export function relabel(sections: BeatSection[]): BeatSection[] {
  const bridges = sections.filter((s) => s.kind === 'bridge').length
  let part = 0
  let bridge = 0
  return sections.map((s) => {
    const label =
      s.kind === 'part'
        ? `PART ${++part}`
        : s.kind === 'bridge'
          ? bridges > 1
            ? `BRIDGE ${++bridge}`
            : 'BRIDGE'
          : (SECTION_KINDS.find((k) => k.id === s.kind)?.label ?? 'PART')
    return { ...s, label }
  })
}

/** Lückenlos machen: erster beginnt bei Takt 1, letzter endet hinter dem letzten Takt, keine leeren. */
function tidy(sections: BeatSection[], barCount: number): BeatSection[] {
  const sorted = [...sections].sort((a, b) => a.startBar - b.startBar)
  const out: BeatSection[] = []
  for (const s of sorted) {
    const start = Math.max(1, Math.min(barCount, s.startBar))
    if (out.length && start <= out[out.length - 1].startBar) continue
    out.push({ ...s, startBar: start })
  }
  if (!out.length) return barCount > 0 ? [{ kind: 'part', label: 'PART 1', startBar: 1, endBar: barCount + 1 }] : []
  out[0].startBar = 1
  for (let i = 0; i < out.length; i++) out[i].endBar = i + 1 < out.length ? out[i + 1].startBar : barCount + 1
  return relabel(out)
}

/** Einsatz-Takt: erster Takt nach dem Intro */
export function entryBarOf(sections: BeatSection[]): number {
  return sections[0]?.kind === 'intro' ? sections[0].endBar : 1
}

/** Abschnitte (Takte) → zum Speichern (Sekunden) */
export function toManual(a: BeatAnalysis, sections: BeatSection[]): NonNullable<BeatAnalysis['manualSections']> {
  return sections.map((s) => ({ kind: s.kind, start: barStart(a, s.startBar) }))
}

/**
 * Gespeicherte Einteilung (Sekunden) auf das Raster der Analyse übertragen und als
 * gültige Abschnitte eintragen. Ohne Einteilung bleibt die Analyse, wie sie ist.
 */
export function applyManual(a: BeatAnalysis, manual: BeatAnalysis['manualSections']): BeatAnalysis {
  if (!manual?.length || a.barCount <= 0) return a
  const bl = barSeconds(a)
  const sections = tidy(
    manual.map((m) => ({
      kind: m.kind,
      label: '',
      startBar: Math.round((m.start - a.firstDownbeat) / bl) + 1,
      endBar: 0,
    })),
    a.barCount,
  )
  return { ...a, sections, entryBar: entryBarOf(sections), manualSections: manual }
}

/** Neue Einteilung übernehmen (speichert sie gleich mit) */
export function withSections(a: BeatAnalysis, sections: BeatSection[]): BeatAnalysis {
  const clean = tidy(sections, a.barCount)
  return { ...a, sections: clean, entryBar: entryBarOf(clean), manualSections: toManual(a, clean) }
}

// ---- Bearbeiten (alle liefern die neue Liste, Index = Position in `sections`)

/** Art eines Abschnitts ändern */
export function setKind(sections: BeatSection[], i: number, kind: SectionKind): BeatSection[] {
  return sections.map((s, k) => (k === i ? { ...s, kind } : s))
}

/** Grenze zwischen Abschnitt i und i+1 verschieben (in Takten). Beide behalten mindestens einen Takt. */
export function moveBoundary(sections: BeatSection[], i: number, delta: number): BeatSection[] {
  if (i < 0 || i >= sections.length - 1) return sections
  const a = sections[i]
  const b = sections[i + 1]
  const at = Math.max(a.startBar + 1, Math.min(b.endBar - 1, a.endBar + delta))
  if (at === a.endBar) return sections
  return sections.map((s, k) => (k === i ? { ...s, endBar: at } : k === i + 1 ? { ...s, startBar: at } : s))
}

/** Neuen Abschnitt ab Takt `bar` beginnen (teilt den Abschnitt, in dem der Takt liegt) */
export function splitAt(sections: BeatSection[], bar: number, kind?: SectionKind): BeatSection[] {
  const i = sections.findIndex((s) => bar > s.startBar && bar < s.endBar)
  if (i < 0) return sections
  const s = sections[i]
  const first = { ...s, endBar: bar }
  const second = { ...s, kind: kind ?? s.kind, startBar: bar }
  return [...sections.slice(0, i), first, second, ...sections.slice(i + 1)]
}

/** Abschnitt i mit dem nächsten zusammenlegen (die Art von i bleibt) */
export function mergeNext(sections: BeatSection[], i: number): BeatSection[] {
  if (i < 0 || i >= sections.length - 1) return sections
  const merged = { ...sections[i], endBar: sections[i + 1].endBar }
  return [...sections.slice(0, i), merged, ...sections.slice(i + 2)]
}

/** Abschnitt in dem der Takt liegt */
export function sectionIndexAt(sections: BeatSection[], bar: number): number {
  return sections.findIndex((s) => bar >= s.startBar && bar < s.endBar)
}
