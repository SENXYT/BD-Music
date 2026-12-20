import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/**
 * Brücke zum nativen Android-Plugin „LinkImport“ (android/app/src/main/java/.../LinkImportPlugin.kt).
 * Das Plugin nutzt youtubedl-android (yt-dlp + ffmpeg direkt auf dem Handy).
 */
export interface LinkDownloadResult {
  /** Pfad relativ zum App-Datenordner (= Directory.Data) */
  path: string
  title: string
  mime: string
  size: number
  duration: number
}

export interface LinkProgress {
  id: string
  percent: number
  etaSeconds: number
  stage: 'init' | 'update' | 'info' | 'download' | 'convert'
}

interface LinkImportPlugin {
  download(opts: { url: string; id: string }): Promise<LinkDownloadResult>
  cancel(opts: { id: string }): Promise<void>
  updateEngine(): Promise<{ status: string; version: string }>
  addListener(event: 'progress', cb: (p: LinkProgress) => void): Promise<PluginListenerHandle>
}

const LinkImport = registerPlugin<LinkImportPlugin>('LinkImport')

export function linkImportAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LinkImport')
}

export function looksLikeUrl(s: string): boolean {
  return /^https?:\/\/\S+\.\S+/i.test(s.trim())
}

export async function downloadLink(
  url: string,
  id: string,
  onProgress: (p: LinkProgress) => void,
): Promise<LinkDownloadResult> {
  const handle = await LinkImport.addListener('progress', (p) => {
    if (p.id === id) onProgress(p)
  })
  try {
    return await LinkImport.download({ url: url.trim(), id })
  } finally {
    await handle.remove()
  }
}

export function cancelLink(id: string) {
  return LinkImport.cancel({ id })
}

export function updateLinkEngine() {
  return LinkImport.updateEngine()
}
