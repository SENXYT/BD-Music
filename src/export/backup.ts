/**
 * Projekt-Sicherung als ZIP (z.B. für Google Drive):
 *   songstudio.json  – Projektdaten + Liste der Audio-Dateien
 *   audio/<id>.<ext> – Beat, Takes, Instrumental (unverändert, ohne Neu-Kodieren)
 *   text.txt         – Songtext zum Lesen (wird beim Laden nicht gebraucht)
 *
 * Beim Laden bekommen Projekt und Dateien neue IDs, damit nichts überschrieben wird.
 */
import { Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate, ZipPassThrough, strToU8, strFromU8 } from 'fflate'
import { buildBlocks, lyricsToText } from '../lyrics/layout'
import { newId, type FileKind, type Project, type StorageBackend, type StoredFile } from '../storage'

export const BACKUP_FORMAT = 'song-studio-projekt'
const MANIFEST = 'songstudio.json'

interface BackupFile {
  id: string
  path: string
  kind: FileKind
  name: string
  mime: string
}

interface Manifest {
  format: typeof BACKUP_FORMAT
  version: 1
  exportedAt: number
  project: Project
  files: BackupFile[]
}

function extOf(name: string) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name)
  return m ? m[1].toLowerCase() : 'bin'
}

/** Alle Datei-IDs, die das Projekt benutzt */
export function projectFileIds(p: Project): string[] {
  const ids = new Set<string>()
  if (p.beat) ids.add(p.beat.fileId)
  for (const t of p.recording?.takes ?? []) ids.add(t.fileId)
  if (p.instrumental) ids.add(p.instrumental.fileId)
  return [...ids]
}

/**
 * ZIP bauen. Audio wird nicht komprimiert (bringt bei MP3/M4A nichts, kostet nur Zeit).
 * `onProgress` bekommt 0..1.
 */
export async function buildBackup(
  storage: StorageBackend,
  project: Project,
  onProgress?: (f: number) => void,
): Promise<Blob> {
  const parts: Uint8Array[] = []
  let failed: Error | null = null
  const zip = new Zip((err, chunk) => {
    if (err) failed = err
    else parts.push(chunk)
  })
  const files: BackupFile[] = []
  const metas: StoredFile[] = []
  for (const id of projectFileIds(project)) {
    const m = await storage.getFileMeta(id)
    if (m) metas.push(m)
  }
  const total = metas.reduce((s, m) => s + m.size, 0) || 1
  let done = 0
  for (const m of metas) {
    const blob = await storage.getFile(m.id)
    if (!blob) continue
    const path = `audio/${m.id}.${extOf(m.name)}`
    files.push({ id: m.id, path, kind: m.kind, name: m.name, mime: m.mime })
    const entry = new ZipPassThrough(path)
    zip.add(entry)
    entry.push(new Uint8Array(await blob.arrayBuffer()), true)
    done += m.size
    onProgress?.(done / total)
  }
  const manifest: Manifest = { format: BACKUP_FORMAT, version: 1, exportedAt: Date.now(), project, files }
  const json = new ZipDeflate(MANIFEST, { level: 6 })
  zip.add(json)
  json.push(strToU8(JSON.stringify(manifest, null, 1)), true)
  if (project.lyrics) {
    const a = project.analysis && project.beat && project.analysis.fileId === project.beat.fileId ? project.analysis : null
    const text = lyricsToText(buildBlocks(project.lyrics, a)).trim()
    if (text) {
      const t = new ZipDeflate('text.txt', { level: 6 })
      zip.add(t)
      t.push(strToU8(`${project.name}\n\n${text}\n`), true)
    }
  }
  zip.end()
  if (failed) throw failed
  return new Blob(parts as BlobPart[], { type: 'application/zip' })
}

/** ZIP lesen (Stück für Stück, damit große Dateien den Speicher nicht sprengen) */
async function readZip(file: Blob): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>()
  const unzip = new Unzip()
  unzip.register(UnzipPassThrough)
  unzip.register(UnzipInflate)
  const pending: Promise<void>[] = []
  unzip.onfile = (f) => {
    const chunks: Uint8Array[] = []
    pending.push(
      new Promise<void>((resolve, reject) => {
        f.ondata = (err, data, final) => {
          if (err) return reject(err)
          chunks.push(data)
          if (final) {
            const len = chunks.reduce((s, c) => s + c.length, 0)
            const all = new Uint8Array(len)
            let o = 0
            for (const c of chunks) {
              all.set(c, o)
              o += c.length
            }
            out.set(f.name, all)
            resolve()
          }
        }
        f.start()
      }),
    )
  }
  const reader = file.stream().getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    unzip.push(value)
  }
  unzip.push(new Uint8Array(0), true)
  await Promise.all(pending)
  return out
}

/**
 * Sicherung laden. Legt ein NEUES Projekt an (neue IDs), auch wenn es das Projekt schon gibt.
 * Liefert das neue Projekt.
 */
export async function restoreBackup(
  storage: StorageBackend,
  file: Blob,
  onProgress?: (f: number) => void,
): Promise<Project> {
  let entries: Map<string, Uint8Array>
  try {
    entries = await readZip(file)
  } catch {
    throw new Error('Die Datei ist keine gültige ZIP-Datei.')
  }
  const raw = entries.get(MANIFEST)
  if (!raw) throw new Error('In der ZIP fehlt songstudio.json – das ist keine Song-Studio-Sicherung.')
  let manifest: Manifest
  try {
    manifest = JSON.parse(strFromU8(raw))
  } catch {
    throw new Error('songstudio.json ist beschädigt.')
  }
  if (manifest.format !== BACKUP_FORMAT || !manifest.project) throw new Error('Unbekanntes Sicherungs-Format.')
  if (manifest.version > 1) throw new Error('Die Sicherung ist von einer neueren App-Version. Bitte App aktualisieren.')

  // Neue IDs: im JSON-Text ersetzen (IDs sind zufällige UUIDs, kommen sonst nirgends vor)
  const projectId = newId()
  const idMap = new Map<string, string>([[manifest.project.id, projectId]])
  for (const f of manifest.files) idMap.set(f.id, newId())
  let json = JSON.stringify(manifest.project)
  for (const [from, to] of idMap) json = json.split(from).join(to)
  const project = JSON.parse(json) as Project

  const existing = await storage.listProjects()
  const names = new Set(existing.map((p) => p.name))
  if (names.has(project.name)) {
    let n = 1
    let name = `${project.name} (Kopie)`
    while (names.has(name)) name = `${project.name} (Kopie ${++n})`
    project.name = name
  }
  project.updatedAt = Date.now()

  const written: string[] = []
  try {
    let i = 0
    for (const f of manifest.files) {
      const data = entries.get(f.path)
      if (!data) throw new Error(`Audio-Datei fehlt in der ZIP: ${f.path}`)
      const id = idMap.get(f.id)!
      await storage.putFile(
        { id, projectId, kind: f.kind, name: f.name, mime: f.mime },
        new Blob([data as BlobPart], { type: f.mime }),
      )
      written.push(id)
      entries.delete(f.path)
      onProgress?.(++i / manifest.files.length)
    }
    await storage.saveProject(project)
  } catch (e) {
    for (const id of written) await storage.deleteFile(id).catch(() => {})
    throw e
  }
  return project
}
