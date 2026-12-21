/**
 * Teilen-Ziel (Android): Links, Text, Audio und Projekt-ZIPs aus anderen Apps empfangen.
 * SharePlugin.java kopiert Dateien nach <App-Daten>/incoming/ und meldet sie hier.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

export type SharedItem =
  | { kind: 'text'; text: string; subject?: string }
  | { kind: 'file'; path?: string; name?: string; mime?: string; error?: string }

interface SharePluginApi {
  addListener(e: 'shared', cb: (item: SharedItem) => void): Promise<PluginListenerHandle>
}
const Share = registerPlugin<SharePluginApi>('Share')

/** Auf geteilte Inhalte hören. Liefert eine Funktion zum Abmelden. */
export function onShared(cb: (item: SharedItem) => void): () => void {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('Share')) return () => {}
  let handle: PluginListenerHandle | null = null
  let gone = false
  void Share.addListener('shared', cb).then((h) => {
    if (gone) void h.remove()
    else handle = h
  })
  return () => {
    gone = true
    void handle?.remove()
  }
}

export async function readSharedFile(path: string, mime: string): Promise<Blob> {
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Data })
  const r = await fetch(Capacitor.convertFileSrc(uri))
  if (!r.ok) throw new Error('Geteilte Datei nicht lesbar.')
  const b = await r.blob()
  return b.type ? b : new Blob([b], { type: mime })
}

export async function deleteSharedFile(path: string) {
  await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {})
}

/** Ersten Link aus einem geteilten Text holen (YouTube schickt oft „Titel https://youtu.be/…“) */
export function findUrl(text: string): string | null {
  const m = /https?:\/\/[^\s<>"']+/i.exec(text)
  return m ? m[0].replace(/[).,;!?]+$/, '') : null
}
