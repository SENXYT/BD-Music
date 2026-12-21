/**
 * Mix-Vorlagen (Presets) und Standardwerte.
 * Eine Vorlage setzt alle Regler; danach kann man frei weiterdrehen („GEÄNDERT“).
 */
import type { LaneMix, MixPresetId, MixSettings, VocalFx, VocalRole, VocalTrack } from '../storage/types'

export const PRESETS: { id: MixPresetId; label: string; hint: string }[] = [
  { id: 'clean', label: 'CLEAN', hint: 'Natürlich und klar, wenig Effekte' },
  { id: 'trap', label: 'TRAP', hint: 'Hartes Autotune, helle Stimme, Echo auf Adlibs' },
  { id: 'oldschool', label: 'OLD SCHOOL', hint: 'Trocken und druckvoll, wie 90er Rap' },
  { id: 'melodic', label: 'MELODIC', hint: 'Sanftes Autotune, viel Hall, zum Singen' },
]

function fx(p: Partial<VocalFx>): VocalFx {
  return { lowCut: 90, low: 0, mid: 0, high: 0, comp: 0.5, deess: 0.4, reverb: 0.15, delay: 0, autotune: 'off', ...p }
}

function lane(volume: number, pan: number, f: VocalFx): LaneMix {
  return { volume, pan, fx: f }
}

/** Alle Regler für eine Vorlage */
export function presetSettings(id: MixPresetId, keepMaster?: MixSettings['master']): MixSettings {
  const master = keepMaster ?? { target: -14, gainDb: 0, measuredLufs: null }
  const base = { v: 1 as const, preset: id, basePreset: id, master }
  switch (id) {
    case 'trap':
      return {
        ...base,
        beat: { volume: -2, low: 1, space: 0.45 },
        lanes: {
          main: lane(0, 0, fx({ lowCut: 110, low: -1, mid: 2, high: 4, comp: 0.7, deess: 0.55, reverb: 0.16, delay: 0.12, autotune: 'hard' })),
          double: lane(-6, 0, fx({ lowCut: 150, low: -3, mid: 1, high: 4, comp: 0.75, deess: 0.6, reverb: 0.2, delay: 0, autotune: 'hard' })),
          adlib: lane(-4, -0.4, fx({ lowCut: 180, low: -3, mid: 2, high: 3, comp: 0.65, deess: 0.5, reverb: 0.3, delay: 0.4, autotune: 'hard' })),
        },
        reverbSize: 0.45,
        delayNote: '1/8',
      }
    case 'oldschool':
      return {
        ...base,
        beat: { volume: -1.5, low: 2, space: 0.3 },
        lanes: {
          main: lane(0, 0, fx({ lowCut: 120, low: 1.5, mid: 3, high: -1, comp: 0.8, deess: 0.3, reverb: 0.07, delay: 0.04 })),
          double: lane(-7, 0, fx({ lowCut: 150, low: 0, mid: 2, high: -1, comp: 0.8, deess: 0.3, reverb: 0.07 })),
          adlib: lane(-5, 0.3, fx({ lowCut: 160, low: 0, mid: 3, high: 0, comp: 0.7, deess: 0.3, reverb: 0.12, delay: 0.15 })),
        },
        reverbSize: 0.25,
        delayNote: '1/4',
      }
    case 'melodic':
      return {
        ...base,
        beat: { volume: -2.5, low: 0, space: 0.4 },
        lanes: {
          main: lane(0, 0, fx({ lowCut: 90, low: 0, mid: 1, high: 3, comp: 0.5, deess: 0.45, reverb: 0.38, delay: 0.22, autotune: 'soft' })),
          double: lane(-7, 0, fx({ lowCut: 130, low: -2, mid: 0, high: 3, comp: 0.6, deess: 0.5, reverb: 0.45, delay: 0.1, autotune: 'soft' })),
          adlib: lane(-5, 0.35, fx({ lowCut: 150, low: -2, mid: 1, high: 3, comp: 0.55, deess: 0.5, reverb: 0.5, delay: 0.35, autotune: 'soft' })),
        },
        reverbSize: 0.75,
        delayNote: '1/4',
      }
    case 'clean':
    default:
      return {
        ...base,
        preset: 'clean',
        basePreset: 'clean',
        beat: { volume: -3, low: 0, space: 0.3 },
        lanes: {
          main: lane(0, 0, fx({ lowCut: 90, low: 0, mid: 1.5, high: 2, comp: 0.45, deess: 0.4, reverb: 0.14, delay: 0 })),
          double: lane(-7, 0, fx({ lowCut: 120, low: -2, mid: 1, high: 2, comp: 0.5, deess: 0.45, reverb: 0.18 })),
          adlib: lane(-5, 0.35, fx({ lowCut: 150, low: -2, mid: 1.5, high: 2, comp: 0.5, deess: 0.45, reverb: 0.25, delay: 0.1 })),
        },
        reverbSize: 0.4,
        delayNote: '1/8',
      }
  }
}

export function defaultMix(): MixSettings {
  return presetSettings('clean')
}

const ROLE_IDS: VocalRole[] = ['main', 'double', 'adlib']

/** Vorgabe der Vorlage für eine Spur-Art */
export function roleLane(preset: MixPresetId, role: VocalRole): LaneMix {
  return presetSettings(preset).lanes[role]
}

/** Einstellungen einer Spur: gespeichert, sonst Vorgabe der Vorlage für ihre Art */
export function laneMix(m: MixSettings, track: Pick<VocalTrack, 'id' | 'role'>): LaneMix {
  const own = m.lanes[track.id]
  if (own) return own
  return roleLane(m.basePreset ?? 'clean', track.role)
}

/** Ältere oder unvollständige Projektdaten auffüllen */
export function normalizeMix(m: MixSettings | undefined): MixSettings {
  if (!m) return defaultMix()
  const d = presetSettings(m.basePreset ?? 'clean')
  const lanes: Record<string, LaneMix> = {}
  // Spur-IDs 'main'/'double'/'adlib' haben die gleichnamige Art, eigene Spuren werden mit
  // der Hauptstimme aufgefüllt (sie haben immer alle Werte, weil sie erst beim Ändern entstehen).
  const ids = new Set<string>([...ROLE_IDS, ...Object.keys(m.lanes ?? {})])
  for (const l of ids) {
    const base = d.lanes[(ROLE_IDS as string[]).includes(l) ? (l as VocalRole) : 'main']
    const src = m.lanes?.[l]
    lanes[l] = src ? { ...base, ...src, fx: { ...base.fx, ...src.fx } } : base
  }
  return {
    ...d,
    ...m,
    beat: { ...d.beat, ...m.beat },
    lanes,
    master: { ...d.master, ...m.master },
  }
}

export const DELAY_NOTES: { id: MixSettings['delayNote']; label: string; beats: number }[] = [
  { id: '1/4', label: '1/4', beats: 1 },
  { id: '1/8', label: '1/8', beats: 0.5 },
  { id: '1/8.', label: '1/8 PUNKT.', beats: 0.75 },
]

export const LOUDNESS_TARGETS: { id: number | null; label: string; hint: string }[] = [
  { id: -14, label: '-14 LUFS', hint: 'Streaming (Spotify, YouTube)' },
  { id: -10, label: '-10 LUFS', hint: 'Laut (wie viele Rap-Releases)' },
  { id: null, label: 'AUS', hint: 'Nicht anpassen' },
]
