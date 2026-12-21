/**
 * Speicherverwaltung: wie viel Platz belegt welches Projekt, und was kann weg.
 *  - nicht gewählte Takes (stehen in der Take-Liste, sind aber nicht zu hören)
 *  - Exporte (fertige Songs liegen ja zusätzlich im Musik-Ordner / wurden geteilt)
 *  - Temp-Dateien und verwaiste Dateien (gehören zu keinem Projekt mehr)
 */
import { projectFileIds } from '../export/backup'
import type { Project, StorageBackend, StoredFile } from './types'

export interface ProjectUsage {
  id: string
  name: string
  bytes: number
  takes: number
  takeBytes: number
  /** nicht gewählte Takes */
  unusedTakes: number
  unusedBytes: number
  exports: number
  exportBytes: number
}

export interface StorageReport {
  projects: ProjectUsage[]
  /** Temp + Dateien ohne Projekt + Dateien, die das Projekt nicht mehr kennt */
  junk: StoredFile[]
  junkBytes: number
  exports: number
  exportBytes: number
  unusedTakes: number
  unusedBytes: number
}

export async function storageReport(storage: StorageBackend): Promise<StorageReport> {
  const files = await storage.listFiles()
  const projects = await storage.listProjects()
  const byProject = new Map<string, StoredFile[]>()
  const junk: StoredFile[] = []
  const known = new Set(projects.map((p) => p.id))
  for (const f of files) {
    if (f.kind === 'temp' || !f.projectId || !known.has(f.projectId)) {
      junk.push(f)
      continue
    }
    const list = byProject.get(f.projectId) ?? []
    list.push(f)
    byProject.set(f.projectId, list)
  }
  const out: ProjectUsage[] = []
  for (const s of projects) {
    const p = await storage.getProject(s.id)
    const list = byProject.get(s.id) ?? []
    const used = new Set(p ? projectFileIds(p) : [])
    // Dateien nicht gewählter Takes (nicht, wenn ein gewählter Take dieselbe Datei nutzt, z.B. nach TEILEN)
    const usedTakeFiles = new Set((p?.recording?.takes ?? []).filter((t) => t.usedAt != null).map((t) => t.fileId))
    const unusedIds = new Set(
      (p?.recording?.takes ?? []).filter((t) => t.usedAt == null && !usedTakeFiles.has(t.fileId)).map((t) => t.fileId),
    )
    const u: ProjectUsage = {
      id: s.id,
      name: s.name,
      bytes: 0,
      takes: 0,
      takeBytes: 0,
      unusedTakes: 0,
      unusedBytes: 0,
      exports: 0,
      exportBytes: 0,
    }
    for (const f of list) {
      if (f.kind !== 'export' && !used.has(f.id)) {
        // gehört dem Projekt, wird aber nirgends benutzt (z.B. abgebrochene Aufnahme)
        junk.push(f)
        continue
      }
      u.bytes += f.size
      if (f.kind === 'take') {
        u.takes++
        u.takeBytes += f.size
        if (unusedIds.has(f.id)) {
          u.unusedTakes++
          u.unusedBytes += f.size
        }
      } else if (f.kind === 'export') {
        u.exports++
        u.exportBytes += f.size
      }
    }
    out.push(u)
  }
  out.sort((a, b) => b.bytes - a.bytes)
  const sum = (k: keyof ProjectUsage) => out.reduce((s, p) => s + (p[k] as number), 0)
  return {
    projects: out,
    junk,
    junkBytes: junk.reduce((s, f) => s + f.size, 0),
    exports: sum('exports'),
    exportBytes: sum('exportBytes'),
    unusedTakes: sum('unusedTakes'),
    unusedBytes: sum('unusedBytes'),
  }
}

/** Nicht gewählte Takes löschen (Datei + Eintrag). `onlyProject` = nur dieses Projekt. */
export async function deleteUnusedTakes(storage: StorageBackend, onlyProject?: string): Promise<number> {
  let n = 0
  for (const s of await storage.listProjects()) {
    if (onlyProject && s.id !== onlyProject) continue
    const p = await storage.getProject(s.id)
    const rec = p?.recording
    if (!p || !rec) continue
    const drop = rec.takes.filter((t) => t.usedAt == null)
    if (!drop.length) continue
    const keep = new Set(rec.takes.filter((t) => t.usedAt != null).map((t) => t.fileId))
    for (const fid of new Set(drop.map((t) => t.fileId))) if (!keep.has(fid)) await storage.deleteFile(fid)
    const next: Project = { ...p, recording: { ...rec, takes: rec.takes.filter((t) => t.usedAt != null) } }
    await storage.saveProject(next)
    n += drop.length
  }
  return n
}

export async function deleteExports(storage: StorageBackend, onlyProject?: string): Promise<number> {
  const list = await storage.listFiles({ kind: 'export', projectId: onlyProject })
  for (const f of list) await storage.deleteFile(f.id)
  return list.length
}

export async function deleteJunk(storage: StorageBackend): Promise<number> {
  const r = await storageReport(storage)
  for (const f of r.junk) await storage.deleteFile(f.id)
  return r.junk.length
}
