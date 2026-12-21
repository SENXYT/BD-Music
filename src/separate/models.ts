/**
 * Spleeter-Modell (2 Dateien, zusammen ~39 MB) besorgen.
 *  - Android: einmalig von GitHub (sherpa-onnx, Apache-2.0; Spleeter von Deezer, MIT) herunterladen
 *    und im App-Speicher ablegen (ModelPlugin.java).
 *  - Browser (nur zum Entwickeln): aus /models/… des Servers oder per Dateiauswahl.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

export const MODEL_URL =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/sherpa-onnx-spleeter-2stems-fp16.tar.bz2'
export const MODEL_DOWNLOAD_MB = 35
const DIR = 'models/spleeter-2stems-fp16'
const FILES = { vocals: 'vocals.fp16.onnx', accompaniment: 'accompaniment.fp16.onnx' } as const

export interface SepModels {
  vocals: ArrayBuffer
  accompaniment: ArrayBuffer
}

interface ModelPluginApi {
  download(o: { url: string; dir: string }): Promise<{ files: string[] }>
  cancel(): Promise<void>
  addListener(e: 'progress', cb: (p: { stage: 'download' | 'unpack'; percent: number }) => void): Promise<PluginListenerHandle>
}
const Model = registerPlugin<ModelPluginApi>('Model')

const native = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Model')

/** Im Browser gewählte Dateien (gelten bis zum Neuladen) */
let picked: SepModels | null = null

async function nativeSize(name: string): Promise<number> {
  try {
    const s = await Filesystem.stat({ path: `${DIR}/${name}`, directory: Directory.Data })
    return s.size
  } catch {
    return 0
  }
}

const webUrl = (name: string) => `${import.meta.env.BASE_URL}models/spleeter-2stems-fp16/${name}`

/** Liegt das Modell schon bereit? */
export async function modelInstalled(): Promise<boolean> {
  if (native()) {
    return (await nativeSize(FILES.vocals)) > 1e6 && (await nativeSize(FILES.accompaniment)) > 1e6
  }
  if (picked) return true
  try {
    const r = await fetch(webUrl(FILES.vocals), { method: 'HEAD' })
    return r.ok && (r.headers.get('content-type') ?? '').indexOf('html') < 0
  } catch {
    return false
  }
}

/** Kann die App das Modell selbst herunterladen? (nur Android) */
export const canDownloadModel = native

export async function downloadModel(onProgress: (stage: 'download' | 'unpack', percent: number) => void) {
  if (!native()) throw new Error('Herunterladen geht nur in der Android-App.')
  const h = await Model.addListener('progress', (p) => onProgress(p.stage, p.percent))
  try {
    await Model.download({ url: MODEL_URL, dir: DIR })
  } finally {
    await h.remove()
  }
}

export function cancelModelDownload() {
  if (native()) void Model.cancel()
}

export async function deleteModel() {
  if (native()) {
    await Filesystem.rmdir({ path: DIR, directory: Directory.Data, recursive: true }).catch(() => {})
  }
  picked = null
}

/** Belegter Platz des Modells (Bytes) */
export async function modelBytes(): Promise<number> {
  if (!native()) return 0
  return (await nativeSize(FILES.vocals)) + (await nativeSize(FILES.accompaniment))
}

async function readNative(name: string): Promise<ArrayBuffer> {
  const { uri } = await Filesystem.getUri({ path: `${DIR}/${name}`, directory: Directory.Data })
  const r = await fetch(Capacitor.convertFileSrc(uri))
  if (!r.ok) throw new Error('Modell-Datei nicht lesbar.')
  return r.arrayBuffer()
}

export async function readModels(): Promise<SepModels> {
  if (native()) {
    return { vocals: await readNative(FILES.vocals), accompaniment: await readNative(FILES.accompaniment) }
  }
  if (picked) return picked
  const get = async (name: string) => {
    const r = await fetch(webUrl(name))
    if (!r.ok) throw new Error('Modell nicht gefunden.')
    return r.arrayBuffer()
  }
  return { vocals: await get(FILES.vocals), accompaniment: await get(FILES.accompaniment) }
}

/** Browser: die zwei .onnx-Dateien von Hand wählen */
export async function pickModelFiles(files: FileList | File[]): Promise<void> {
  const list = [...files]
  const v = list.find((f) => /vocals.*\.onnx$/i.test(f.name))
  const a = list.find((f) => /accompaniment.*\.onnx$/i.test(f.name))
  if (!v || !a) throw new Error('Bitte beide Dateien wählen: vocals…onnx und accompaniment…onnx.')
  picked = { vocals: await v.arrayBuffer(), accompaniment: await a.arrayBuffer() }
}
