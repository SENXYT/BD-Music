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

export type SectionKind = 'intro' | 'part' | 'hook' | 'outro'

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
