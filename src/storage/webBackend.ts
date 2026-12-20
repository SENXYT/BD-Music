import { openDB, type IDBPDatabase } from 'idb'
import {
  emptyUsage,
  type FileKind,
  type Project,
  type ProjectSummary,
  type StorageBackend,
  type StoredFile,
  type StorageUsage,
} from './types'

/** Browser-Speicher (IndexedDB). Wird am PC zum Entwickeln/Testen benutzt. */
export class WebStorageBackend implements StorageBackend {
  readonly label = 'Browser (IndexedDB)'
  private db!: IDBPDatabase

  async init() {
    this.db = await openDB('song-studio', 1, {
      upgrade(db) {
        db.createObjectStore('projects', { keyPath: 'id' })
        const files = db.createObjectStore('files', { keyPath: 'id' })
        files.createIndex('projectId', 'projectId')
        db.createObjectStore('blobs')
        db.createObjectStore('settings')
      },
    })
    // Browser bitten, den Speicher nicht automatisch zu leeren
    navigator.storage?.persist?.().catch(() => {})
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const all = (await this.db.getAll('projects')) as Project[]
    return all
      .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, hasBeat: !!p.beat }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async getProject(id: string) {
    return ((await this.db.get('projects', id)) as Project | undefined) ?? null
  }

  async saveProject(project: Project) {
    await this.db.put('projects', project)
  }

  async deleteProject(id: string) {
    const files = await this.listFiles({ projectId: id })
    for (const f of files) await this.deleteFile(f.id)
    await this.db.delete('projects', id)
  }

  async putFile(meta: Omit<StoredFile, 'size' | 'createdAt'>, data: Blob) {
    const file: StoredFile = { ...meta, size: data.size, createdAt: Date.now() }
    const tx = this.db.transaction(['files', 'blobs'], 'readwrite')
    await Promise.all([tx.objectStore('files').put(file), tx.objectStore('blobs').put(data, file.id), tx.done])
    return file
  }

  async getFile(id: string) {
    return ((await this.db.get('blobs', id)) as Blob | undefined) ?? null
  }

  async getFileMeta(id: string) {
    return ((await this.db.get('files', id)) as StoredFile | undefined) ?? null
  }

  async deleteFile(id: string) {
    const tx = this.db.transaction(['files', 'blobs'], 'readwrite')
    await Promise.all([tx.objectStore('files').delete(id), tx.objectStore('blobs').delete(id), tx.done])
  }

  async listFiles(filter?: { projectId?: string; kind?: FileKind }) {
    let files: StoredFile[]
    if (filter?.projectId) files = await this.db.getAllFromIndex('files', 'projectId', filter.projectId)
    else files = await this.db.getAll('files')
    return filter?.kind ? files.filter((f) => f.kind === filter.kind) : files
  }

  async usage(): Promise<StorageUsage> {
    const u = emptyUsage()
    for (const f of await this.listFiles()) {
      u.totalBytes += f.size
      u.byKind[f.kind] += f.size
      u.fileCount++
    }
    return u
  }

  async getSetting<T>(key: string) {
    return (await this.db.get('settings', key)) as T | undefined
  }

  async setSetting<T>(key: string, value: T) {
    await this.db.put('settings', value, key)
  }
}
