import { Capacitor } from '@capacitor/core'
import type { StorageBackend } from './types'

export * from './types'

let backend: StorageBackend | null = null
let ready: Promise<StorageBackend> | null = null

/**
 * Liefert den passenden Speicher: auf dem Handy SQLite + App-Ordner,
 * im Browser IndexedDB. Später kann hier ein Cloud-Backup eingehängt werden.
 */
export function getStorage(): Promise<StorageBackend> {
  if (!ready) {
    ready = (async () => {
      if (Capacitor.isNativePlatform()) {
        const { NativeStorageBackend } = await import('./nativeBackend')
        backend = new NativeStorageBackend()
      } else {
        const { WebStorageBackend } = await import('./webBackend')
        backend = new WebStorageBackend()
      }
      await backend.init()
      return backend
    })()
  }
  return ready
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}
