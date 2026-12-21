import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite'
import {
  emptyUsage,
  type FileKind,
  type Project,
  type ProjectSummary,
  type StorageBackend,
  type StoredFile,
  type StorageUsage,
} from './types'

const DB_NAME = 'songstudio'
const AUDIO_DIR = 'audio'
/** Vielfaches von 3, damit die Base64-Stücke sauber aneinanderpassen */
const CHUNK = 3 * 1024 * 1024

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  has_beat INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  path TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS files_project ON files(project_id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`

interface FileRow {
  id: string
  project_id: string | null
  kind: FileKind
  name: string
  mime: string
  size: number
  created_at: number
  path: string
}

function rowToFile(r: FileRow): StoredFile {
  return {
    id: r.id,
    projectId: r.project_id,
    kind: r.kind,
    name: r.name,
    mime: r.mime,
    size: r.size,
    createdAt: r.created_at,
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(bin)
}

function extFromName(name: string) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name)
  return m ? m[1].toLowerCase() : 'bin'
}

/** Android-Speicher: SQLite für Daten, App-Ordner für Audio. */
export class NativeStorageBackend implements StorageBackend {
  readonly label = 'Handy (SQLite + App-Speicher)'
  private sqlite = new SQLiteConnection(CapacitorSQLite)
  private db!: SQLiteDBConnection

  async init() {
    await this.sqlite.checkConnectionsConsistency().catch(() => {})
    const exists = (await this.sqlite.isConnection(DB_NAME, false)).result
    this.db = exists
      ? await this.sqlite.retrieveConnection(DB_NAME, false)
      : await this.sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false)
    await this.db.open()
    await this.db.execute(SCHEMA)
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const res = await this.db.query('SELECT id, name, updated_at, has_beat FROM projects ORDER BY updated_at DESC')
    return (res.values ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      updatedAt: r.updated_at,
      hasBeat: !!r.has_beat,
    }))
  }

  async getProject(id: string) {
    const res = await this.db.query('SELECT data FROM projects WHERE id = ?', [id])
    const row = res.values?.[0]
    return row ? (JSON.parse(row.data) as Project) : null
  }

  async saveProject(p: Project) {
    await this.db.run(
      'INSERT OR REPLACE INTO projects (id, name, updated_at, has_beat, data) VALUES (?, ?, ?, ?, ?)',
      [p.id, p.name, p.updatedAt, p.beat ? 1 : 0, JSON.stringify(p)],
    )
  }

  async deleteProject(id: string) {
    for (const f of await this.listFiles({ projectId: id })) await this.deleteFile(f.id)
    await this.db.run('DELETE FROM projects WHERE id = ?', [id])
  }

  async putFile(meta: Omit<StoredFile, 'size' | 'createdAt'>, data: Blob) {
    const path = `${AUDIO_DIR}/${meta.id}.${extFromName(meta.name)}`
    // In Stücken schreiben, damit große Dateien die Brücke nicht sprengen
    for (let off = 0; off < Math.max(data.size, 1); off += CHUNK) {
      const b64 = await blobToBase64(data.slice(off, off + CHUNK))
      if (off === 0) {
        await Filesystem.writeFile({ path, data: b64, directory: Directory.Data, recursive: true })
      } else {
        await Filesystem.appendFile({ path, data: b64, directory: Directory.Data })
      }
    }
    return this.insertFileRow({ ...meta, size: data.size }, path)
  }

  async adoptNativeFile(meta: Omit<StoredFile, 'createdAt'>, nativePath: string) {
    return this.insertFileRow(meta, nativePath)
  }

  private async insertFileRow(meta: Omit<StoredFile, 'createdAt'>, path: string) {
    const file: StoredFile = { ...meta, createdAt: Date.now() }
    await this.db.run(
      'INSERT OR REPLACE INTO files (id, project_id, kind, name, mime, size, created_at, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [file.id, file.projectId, file.kind, file.name, file.mime, file.size, file.createdAt, path],
    )
    return file
  }

  private async row(id: string): Promise<FileRow | null> {
    const res = await this.db.query('SELECT * FROM files WHERE id = ?', [id])
    return (res.values?.[0] as FileRow | undefined) ?? null
  }

  async getFile(id: string) {
    const r = await this.row(id)
    if (!r) return null
    // Über den WebView-Server lesen: schnell, ohne Base64 über die Brücke
    const { uri } = await Filesystem.getUri({ path: r.path, directory: Directory.Data })
    const res = await fetch(Capacitor.convertFileSrc(uri))
    if (!res.ok) return null
    const blob = await res.blob()
    return blob.type ? blob : new Blob([blob], { type: r.mime })
  }

  /** Pfad relativ zum App-Datenordner (für native Plugins: Teilen, Musik-Ordner) */
  async nativePath(id: string) {
    const r = await this.row(id)
    return r ? r.path : null
  }

  async getFileMeta(id: string) {
    const r = await this.row(id)
    return r ? rowToFile(r) : null
  }

  async deleteFile(id: string) {
    const r = await this.row(id)
    if (!r) return
    await Filesystem.deleteFile({ path: r.path, directory: Directory.Data }).catch(() => {})
    await this.db.run('DELETE FROM files WHERE id = ?', [id])
  }

  async listFiles(filter?: { projectId?: string; kind?: FileKind }) {
    const where: string[] = []
    const vals: unknown[] = []
    if (filter?.projectId) {
      where.push('project_id = ?')
      vals.push(filter.projectId)
    }
    if (filter?.kind) {
      where.push('kind = ?')
      vals.push(filter.kind)
    }
    const sql = `SELECT * FROM files${where.length ? ' WHERE ' + where.join(' AND ') : ''}`
    const res = await this.db.query(sql, vals)
    return ((res.values ?? []) as FileRow[]).map(rowToFile)
  }

  async usage(): Promise<StorageUsage> {
    const u = emptyUsage()
    const res = await this.db.query('SELECT kind, SUM(size) AS bytes, COUNT(*) AS n FROM files GROUP BY kind')
    for (const r of res.values ?? []) {
      u.byKind[r.kind as FileKind] = r.bytes
      u.totalBytes += r.bytes
      u.fileCount += r.n
    }
    return u
  }

  async getSetting<T>(key: string) {
    const res = await this.db.query('SELECT value FROM settings WHERE key = ?', [key])
    const row = res.values?.[0]
    return row ? (JSON.parse(row.value) as T) : undefined
  }

  async setSetting<T>(key: string, value: T) {
    await this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)])
  }
}
