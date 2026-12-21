/**
 * Speicher-Schicht: Datentypen + Schnittstelle.
 *
 * Die App spricht ausschließlich mit `StorageBackend`. Ob darunter IndexedDB
 * (Browser) oder SQLite + Filesystem (Android) liegt – oder später zusätzlich
 * ein Cloud-Backup (Supabase + R2) – ist für die App unsichtbar.
 */

export type FileKind = 'beat' | 'take' | 'export' | 'temp'

export interface BeatInfo {
  fileId: string
  fileName: string
  mime: string
  /** Gesamtlänge der Originaldatei in Sekunden */
  duration: number
  source: 'upload' | 'link'
  sourceUrl?: string
  /** Zuschnitt (nicht-destruktiv) in Sekunden */
  trimStart: number
  trimEnd: number
}

export type SectionKind = 'intro' | 'part' | 'hook' | 'bridge' | 'outro'

export interface BeatSection {
  kind: SectionKind
  label: string
  /** 1-basiert, inklusive */
  startBar: number
  /** 1-basiert, exklusive */
  endBar: number
}

/** Manuelle Korrekturen des Nutzers an der Analyse */
export interface AnalysisOverrides {
  /** Faktor auf das erkannte Tempo (0.5 = halb, 2 = doppelt) */
  tempoFactor?: number
  beatsPerBar?: 3 | 4
  /** Takt 1 um so viele Schläge verschieben */
  downbeatShift?: number
}

/**
 * Ergebnis der Beat-Analyse als kompaktes Raster. Alle Zeiten in Sekunden,
 * bezogen auf die ORIGINALDATEI (nicht auf den Zuschnitt).
 */
export interface BeatAnalysis {
  v: 1
  /** Für welche Datei + welchen Zuschnitt analysiert wurde (sonst veraltet) */
  fileId: string
  trimStart: number
  trimEnd: number
  analyzedAt: number
  /** Version der Abschnitts-Erkennung (fehlt = 1). Ältere werden beim Öffnen einmal neu erkannt. */
  structure?: number
  bpm: number
  /** automatisch erkanntes Tempo ohne Korrektur */
  detectedBpm: number
  /** Sekunden pro Schlag */
  beatPeriod: number
  /** Beginn von Takt 1 */
  firstDownbeat: number
  beatsPerBar: 3 | 4
  barCount: number
  key: { label: string; tonic: number; mode: 'major' | 'minor'; confidence: number }
  sections: BeatSection[]
  /** Takt, in dem man einsteigt (erster Takt nach dem Intro) */
  entryBar: number
  confidence: { tempo: number; downbeat: number }
  overrides: AnalysisOverrides
  /**
   * Vom Nutzer selbst eingeteilte Abschnitte (Art + Beginn in Sekunden der Originaldatei).
   * Gespeichert in Sekunden, damit sie bei Korrekturen am Raster (½×, Takt 1 …) an der
   * richtigen Stelle bleiben. Fehlt = automatische Einteilung.
   */
  manualSections?: { kind: SectionKind; start: number }[]
}

/** Flow-Tempo, nach dem sich das Silben-Ziel pro Takt richtet */
export type FlowId = 'slow' | 'normal' | 'fast'

/**
 * Songtext im Takt-Raster: eine Zeile = ein Takt.
 * Hook-Abschnitte teilen sich standardmäßig einen „Baustein“ (einmal schreiben,
 * überall wiederholt), außer der Nutzer schaltet eine Hook auf eigenen Text.
 */
export interface Lyrics {
  v: 1
  /** Text je Takt; Schlüssel = Taktnummer (1-basiert) als Text */
  bars: Record<string, string>
  /** Hook-Baustein: Eintrag i = i-ter Takt jeder Hook */
  hook: string[]
  /** Hooks (Starttakt) mit eigenem Text statt Baustein */
  ownHooks: number[]
  flow: FlowId
}

/** Art einer Gesangs-Spur: Hauptstimme, Double (gleicher Text nochmal), Adlibs. Bestimmt die Effekt-Vorgaben. */
export type VocalRole = 'main' | 'double' | 'adlib'

/**
 * ID einer Gesangs-Spur. Die ersten Spuren jeder Art heißen wie die Art ('main', 'double',
 * 'adlib' – so war es in älteren Projekten), weitere Spuren bekommen eine eigene ID.
 */
export type VocalLane = string

/** Eine Gesangs-Spur im Studio */
export interface VocalTrack {
  id: VocalLane
  name: string
  role: VocalRole
}

/**
 * Ein aufgenommener Take. Alle Zeiten in Sekunden „Songzeit“ = Zeit in der
 * Beat-ORIGINALDATEI (wie bei der Analyse), damit ein späterer Zuschnitt nichts verschiebt.
 */
export interface Take {
  id: string
  /** Audio-Datei (WAV, mono) im Speicher */
  fileId: string
  lane: VocalLane
  /** Laufende Nummer pro Spur („TAKE 3“) */
  no: number
  createdAt: number
  /** Songzeit des ersten Samples der Datei (Latenz schon abgezogen) */
  start: number
  /** Länge der Datei in Sekunden */
  duration: number
  /** Hörbarer Bereich (Songzeit), inkl. erkanntem Auftakt */
  in: number
  out: number
  /** Gewählter Aufnahme-Bereich in Takten (Ende exklusiv); 0/0 ohne Analyse */
  fromBar: number
  toBar: number
  /** Ausgewählt (zu hören) seit; null = nicht ausgewählt. Bei Überschneidung liegt der zuletzt gewählte oben. */
  usedAt: number | null
  /** Mini-Wellenform des hörbaren Bereichs, Werte 0..255 */
  peaks: number[]
  /** Lauteste Stelle 0..1 (≥ 0,99 = übersteuert) */
  peak: number
  /** Bei der Aufnahme abgezogene Latenz in Sekunden (nur zur Info) */
  latency: number
  /** Einblenden / Ausblenden am Anfang/Ende des hörbaren Bereichs (Sekunden, fehlt = keine) */
  fadeIn?: number
  fadeOut?: number
}

export interface Recording {
  v: 1
  takes: Take[]
  /** Stumm geschaltete Spuren (Spur-IDs, 'beat' = Beat) */
  muted: string[]
  /** Solo-Spuren: ist eine auf Solo, hört man nur die Solo-Spuren ('beat' = Beat) */
  solo?: string[]
  /** Gesangs-Spuren in Reihenfolge. Fehlt bei älteren Projekten (dann aus den Takes abgeleitet). */
  tracks?: VocalTrack[]
}

/** Mix-Vorlagen (Phase 5) */
export type MixPresetId = 'clean' | 'trap' | 'oldschool' | 'melodic'
export type AutotuneMode = 'off' | 'soft' | 'hard'
export type DelayNote = '1/4' | '1/8' | '1/8.'

/** Effekte einer Gesangs-Spur. Alle Werte so, wie sie auf den Reglern stehen. */
export interface VocalFx {
  /** Low-Cut (Hochpass) in Hz */
  lowCut: number
  /** EQ in dB: Tiefen (~200 Hz), Mitten (~3 kHz, Präsenz), Höhen (~10 kHz, Luft) */
  low: number
  mid: number
  high: number
  /** Kompressor 0..1 */
  comp: number
  /** De-Esser (scharfe S-Laute) 0..1 */
  deess: number
  /** Anteil Hall / Echo 0..1 */
  reverb: number
  delay: number
  autotune: AutotuneMode
}

export interface LaneMix {
  /** Lautstärke in dB (0 = unverändert) */
  volume: number
  /** Panorama −1 (links) … +1 (rechts) */
  pan: number
  fx: VocalFx
}

export interface BeatMix {
  volume: number
  /** Bass in dB */
  low: number
  /** „Platz für die Stimme“: Mitten im Beat absenken, 0..1 */
  space: number
}

export interface MixSettings {
  v: 1
  /** zuletzt gewählte Vorlage; `custom`, sobald etwas von Hand geändert wurde */
  preset: MixPresetId | 'custom'
  /** Vorlage, von der die Änderungen ausgingen (für „TRAP · GEÄNDERT“) */
  basePreset: MixPresetId
  beat: BeatMix
  /** Einstellungen je Spur-ID. Fehlt eine Spur, gelten die Vorgaben der Vorlage für ihre Art. */
  lanes: Record<VocalLane, LaneMix>
  /** Hall-Größe 0..1 */
  reverbSize: number
  delayNote: DelayNote
  master: {
    /** Ziel-Lautheit in LUFS; null = nicht anpassen */
    target: number | null
    /** zuletzt gemessene Verstärkung, damit die Wiedergabe ungefähr wie der Export klingt */
    gainDb: number
    /** zuletzt gemessene Lautheit (vor der Anpassung) */
    measuredLufs: number | null
  }
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  /** Schema-Version des Projekts, für spätere Migrationen */
  version: 1
  beat?: BeatInfo
  analysis?: BeatAnalysis
  lyrics?: Lyrics
  recording?: Recording
  mix?: MixSettings
  /** Instrumental aus der Vocal-Trennung (Phase 6): ersetzt beim Abspielen den Original-Beat */
  instrumental?: { fileId: string; sourceFileId: string; createdAt: number; on: boolean }
}

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: number
  hasBeat: boolean
}

export interface StoredFile {
  id: string
  projectId: string | null
  kind: FileKind
  name: string
  mime: string
  size: number
  createdAt: number
}

export interface StorageUsage {
  totalBytes: number
  byKind: Record<FileKind, number>
  fileCount: number
}

export interface StorageBackend {
  /** Name für die Anzeige in den Einstellungen */
  readonly label: string
  init(): Promise<void>

  // Projekte
  listProjects(): Promise<ProjectSummary[]>
  getProject(id: string): Promise<Project | null>
  saveProject(project: Project): Promise<void>
  /** Löscht das Projekt inklusive aller zugehörigen Dateien */
  deleteProject(id: string): Promise<void>

  // Dateien (Audio)
  putFile(meta: Omit<StoredFile, 'size' | 'createdAt'>, data: Blob): Promise<StoredFile>
  /**
   * Nur Android: eine Datei, die ein natives Plugin schon in den App-Speicher
   * geschrieben hat (z.B. Link-Import), in die Datenbank aufnehmen.
   */
  adoptNativeFile?(meta: Omit<StoredFile, 'createdAt'>, nativePath: string): Promise<StoredFile>
  getFile(id: string): Promise<Blob | null>
  /** Nur Android: Pfad der Datei relativ zum App-Datenordner (für Teilen / Musik-Ordner) */
  nativePath?(id: string): Promise<string | null>
  getFileMeta(id: string): Promise<StoredFile | null>
  deleteFile(id: string): Promise<void>
  listFiles(filter?: { projectId?: string; kind?: FileKind }): Promise<StoredFile[]>
  usage(): Promise<StorageUsage>

  // Einstellungen (kleine Werte als JSON)
  getSetting<T>(key: string): Promise<T | undefined>
  setSetting<T>(key: string, value: T): Promise<void>
}

export function emptyUsage(): StorageUsage {
  return { totalBytes: 0, fileCount: 0, byKind: { beat: 0, take: 0, export: 0, temp: 0 } }
}

export function newId(): string {
  return crypto.randomUUID()
}
