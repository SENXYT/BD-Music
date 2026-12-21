/**
 * Hilfen rund um das Takt-Raster: Takt/Schlag an einer Zeit, Taktbeginn,
 * Abschnitt eines Takts, Silben pro Takt.
 */
import type { AnalysisOverrides, BeatAnalysis, BeatInfo, BeatSection } from '../storage/types'

/** Silben pro Sekunde für drei Flow-Tempi (Richtwerte für Rap/Gesang). */
export const FLOW_RATES = [
  { id: 'slow', label: 'LANGSAM', rate: 3.2 },
  { id: 'normal', label: 'NORMAL', rate: 4.8 },
  { id: 'fast', label: 'SCHNELL', rate: 6.6 },
] as const

export const barSeconds = (a: BeatAnalysis) => a.beatPeriod * a.beatsPerBar

/** Beginn eines Takts (1-basiert) in Sekunden der Originaldatei. */
export const barStart = (a: BeatAnalysis, bar: number) => a.firstDownbeat + (bar - 1) * barSeconds(a)

/** Takt und Schlag (beide 1-basiert) an Zeit t; Takt 0 = Auftakt vor Takt 1. */
export function positionAt(a: BeatAnalysis, t: number): { bar: number; beat: number } {
  // 30 ms Toleranz: knapp vor einem Schlag zählt schon als dieser Schlag
  const rel = t - a.firstDownbeat + 0.03
  const bl = barSeconds(a)
  const bar = Math.floor(rel / bl) + 1
  const within = rel - (bar - 1) * bl
  const beat = Math.min(a.beatsPerBar, Math.floor(within / a.beatPeriod + 1e-6) + 1)
  return { bar: Math.max(0, bar), beat: bar < 1 ? Math.max(1, beat) : beat }
}

export function sectionAt(a: BeatAnalysis, bar: number): BeatSection | undefined {
  return a.sections.find((s) => bar >= s.startBar && bar < s.endBar)
}

export function syllablesPerBar(a: BeatAnalysis) {
  const s = barSeconds(a)
  return FLOW_RATES.map((r) => ({ ...r, count: Math.round(r.rate * s) }))
}

/** Version der Abschnitts-Erkennung (2 = Phrasen-Raster, `structure.ts`). Ältere Analysen werden einmal neu erkannt. */
export const STRUCTURE_VERSION = 2

/** Abschnitte stammen aus einer älteren Erkennung und sind nicht selbst eingeteilt → neu erkennen lohnt */
export function oldStructure(a: BeatAnalysis, beat: BeatInfo | undefined): boolean {
  return !a.manualSections?.length && !isStale(a, beat) && (a.structure ?? 1) < STRUCTURE_VERSION
}

/** Analyse passt nicht mehr zum Beat (anderer Beat oder Zuschnitt geändert). */
export function isStale(a: BeatAnalysis, beat: BeatInfo | undefined): boolean {
  if (!beat || beat.fileId !== a.fileId) return true
  return Math.abs(beat.trimStart - a.trimStart) > 0.01 || Math.abs(beat.trimEnd - a.trimEnd) > 0.01
}

/** Zahl mit deutschem Komma */
export function fmtNum(v: number, digits = 1): string {
  const r = Number.isInteger(v) ? String(v) : v.toFixed(digits)
  return r.replace('.', ',')
}

/** Hat der Nutzer etwas an der erkannten Analyse korrigiert? */
export function hasOverrides(o: AnalysisOverrides | undefined): boolean {
  if (!o) return false
  return (o.tempoFactor ?? 1) !== 1 || o.beatsPerBar !== undefined || (o.downbeatShift ?? 0) !== 0
}
