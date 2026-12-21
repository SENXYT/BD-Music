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

/** Abschnitt i löschen: seine Takte gehen an den vorigen (beim ersten an den nächsten). */
export function removeAt(sections: BeatSection[], i: number): BeatSection[] {
  if (sections.length <= 1 || i < 0 || i >= sections.length) return sections
  if (i === 0) return [{ ...sections[1], startBar: sections[0].startBar }, ...sections.slice(2)]
  const prev = { ...sections[i - 1], endBar: sections[i].endBar }
  return [...sections.slice(0, i - 1), prev, ...sections.slice(i + 1)]
}

/** Index, unter dem der Inhalt von Abschnitt i nach `removeAt` liegt */
export function removedFocus(i: number): number {
  return Math.max(0, i - 1)
}

/** Alle löschen: ein einziger Abschnitt über den ganzen Beat */
export function clearSections(barCount: number): BeatSection[] {
  return barCount > 0 ? [{ kind: 'part', label: 'PART 1', startBar: 1, endBar: barCount + 1 }] : []
}

/**
 * Neuer Abschnitt (Art `kind`) ab Takt `bar`, bis zur nächsten Grenze.
 * Beginnt dort schon einer, wird nur dessen Art geändert.
 */
export function insertAt(sections: BeatSection[], bar: number, kind: SectionKind): BeatSection[] {
  const at = sections.findIndex((s) => s.startBar === bar)
  if (at >= 0) return setKind(sections, at, kind)
  return splitAt(sections, bar, kind)
}

/** Schnell einteilen: Intro, dann abwechselnd Part/Hook, am Ende Outro */
export interface QuickPlan {
  /** Takte Intro (0 = keins) */
  intro: number
  /** womit es nach dem Intro losgeht */
  first: 'part' | 'hook'
  part: number
  hook: number
  /** Takte Outro (0 = keins; ein kurzer Rest am Ende wird trotzdem Outro) */
  outro: number
}

export const QUICK_DEFAULT: QuickPlan = { intro: 4, first: 'part', part: 16, hook: 8, outro: 0 }

/**
 * Einteilung nach Bauplan. Passt der letzte Block nicht mehr ganz hinein: ab halber Länge
 * wird er gekürzt, sonst wird der Rest zum Outro.
 */
export function buildSections(barCount: number, p: QuickPlan): BeatSection[] {
  if (barCount <= 0) return []
  const end = barCount + 1
  const out: BeatSection[] = []
  const push = (kind: SectionKind, startBar: number, endBar: number) => {
    if (endBar > startBar) out.push({ kind, label: '', startBar, endBar })
  }
  let pos = 1
  if (p.intro > 0 && p.intro < barCount) {
    push('intro', 1, 1 + p.intro)
    pos = 1 + p.intro
  }
  let outroStart = p.outro > 0 && end - p.outro > pos ? end - p.outro : end
  let kind: 'part' | 'hook' = p.first
  const body = () => out.filter((s) => s.kind === 'part' || s.kind === 'hook').length
  while (pos < outroStart) {
    const len = Math.max(1, kind === 'part' ? p.part : p.hook)
    const rest = outroStart - pos
    if (rest >= len) {
      push(kind, pos, pos + len)
      pos += len
    } else if (rest * 2 >= len || body() === 0) {
      push(kind, pos, outroStart)
      pos = outroStart
    } else {
      outroStart = pos
    }
    kind = kind === 'part' ? 'hook' : 'part'
  }
  push('outro', outroStart, end)
  return relabel(out)
}

/** Bauplan, der zur jetzigen Einteilung passt (Vorschlag beim Öffnen) */
export function guessPlan(sections: BeatSection[]): QuickPlan {
  const lenOf = (k: SectionKind) => {
    const l = sections.filter((s) => s.kind === k).map((s) => s.endBar - s.startBar)
    if (!l.length) return 0
    l.sort((a, b) => a - b)
    return l[l.length >> 1]
  }
  const pick = (v: number, options: number[], fallback: number) => (options.includes(v) ? v : fallback)
  const intro = sections[0]?.kind === 'intro' ? sections[0].endBar - sections[0].startBar : 0
  const last = sections[sections.length - 1]
  const outro = sections.length > 1 && last.kind === 'outro' ? last.endBar - last.startBar : 0
  const firstBody = sections.find((s) => s.kind === 'part' || s.kind === 'hook')
  return {
    intro: pick(intro, QUICK_OPTIONS.intro, QUICK_DEFAULT.intro),
    first: firstBody?.kind === 'hook' ? 'hook' : 'part',
    part: pick(lenOf('part'), QUICK_OPTIONS.part, QUICK_DEFAULT.part),
    hook: pick(lenOf('hook'), QUICK_OPTIONS.hook, QUICK_DEFAULT.hook),
    outro: pick(outro, QUICK_OPTIONS.outro, QUICK_DEFAULT.outro),
  }
}

/** Auswahl im Bauplan (in Takten) */
export const QUICK_OPTIONS = {
  intro: [0, 2, 4, 8],
  part: [8, 12, 16, 24],
  hook: [4, 8, 12, 16],
  outro: [0, 4, 8],
}
