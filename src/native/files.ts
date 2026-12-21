/**
 * Dateien nach draußen bringen: in den Musik-/Download-Ordner speichern oder teilen.
 * Android: eigenes Plugin „Export“ (ExportPlugin.java). Browser: Download bzw. Web-Share.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { StorageBackend } from '../storage'

interface ExportPluginApi {
  saveToPublic(o: { path: string; name: string; mime: string; target: 'music' | 'downloads' }): Promise<{ location: string }>
  share(o: { path: string; name: string; mime: string; title: string }): Promise<void>
}

const Export = registerPlugin<ExportPluginApi>('Export')

export function nativeFiles(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Export')
}

/** Datei im Browser herunterladen */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** Dateiname ohne verbotene Zeichen */
export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Song'
}

/**
 * Gespeicherte Datei in den öffentlichen Ordner legen. Liefert den Ort für die Anzeige.
 * Im Browser wird sie heruntergeladen.
 */
export async function saveToDevice(
  storage: StorageBackend,
  fileId: string,
  name: string,
  mime: string,
  target: 'music' | 'downloads',
): Promise<string> {
  if (nativeFiles() && storage.nativePath) {
    const path = await storage.nativePath(fileId)
    if (!path) throw new Error('Datei nicht gefunden.')
    const r = await Export.saveToPublic({ path, name, mime, target })
    return r.location.replace(/^Music\//, 'Musik/').replace(/^Download\//, 'Download/')
  }
  const blob = await storage.getFile(fileId)
  if (!blob) throw new Error('Datei nicht gefunden.')
  downloadBlob(blob, name)
  return 'Downloads (Browser)'
}

/** Teilen-Menü öffnen (WhatsApp, Drive, …). Im Browser: Web-Share oder Download. */
export async function shareStored(storage: StorageBackend, fileId: string, name: string, mime: string): Promise<'shared' | 'downloaded'> {
  if (nativeFiles() && storage.nativePath) {
    const path = await storage.nativePath(fileId)
    if (!path) throw new Error('Datei nicht gefunden.')
    await Export.share({ path, name, mime, title: 'Teilen' })
    return 'shared'
  }
  const blob = await storage.getFile(fileId)
  if (!blob) throw new Error('Datei nicht gefunden.')
  const file = new File([blob], name, { type: mime })
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean }
  if (nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name })
      return 'shared'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'shared'
    }
  }
  downloadBlob(blob, name)
  return 'downloaded'
}
