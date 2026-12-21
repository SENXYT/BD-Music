import { useCallback, useEffect, useState } from 'react'
import { linkImportAvailable, updateLinkEngine } from '../import/linkImport'
import { formatBytes, type StorageUsage } from '../storage'
import { canDownloadModel, deleteModel, modelBytes } from '../separate/models'
import { deleteExports, deleteJunk, deleteUnusedTakes, storageReport, type StorageReport } from '../storage/cleanup'
import type { Studio } from '../state/useStudio'
import { IconClose } from '../ui/icons'

type CleanKind = 'takes' | 'exports' | 'junk'

/** Aufräumen: nicht gewählte Takes, Exporte, Temp/verwaiste Dateien – mit Nachfrage */
function Cleanup({ studio, onDone }: { studio: Studio; onDone: () => void }) {
  const [report, setReport] = useState<StorageReport | null>(null)
  const [confirm, setConfirm] = useState<CleanKind | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const s = studio.storage

  const load = useCallback(async () => {
    if (!s) return
    await studio.flushPending()
    setReport(await storageReport(s))
  }, [s, studio])

  useEffect(() => {
    void load()
  }, [load])

  if (!s || !report) return null

  const run = async (k: CleanKind) => {
    if (confirm !== k) return setConfirm(k)
    setConfirm(null)
    setBusy(true)
    try {
      await studio.flushPending()
      const n = k === 'takes' ? await deleteUnusedTakes(s) : k === 'exports' ? await deleteExports(s) : await deleteJunk(s)
      setMsg(`${n} ${n === 1 ? 'Datei' : 'Dateien'} gelöscht.`)
      await studio.reloadProject()
    } catch (e) {
      setMsg(`Fehler: ${(e as Error).message}`)
    }
    await load()
    onDone()
    setBusy(false)
  }

  const rows: { k: CleanKind; label: string; n: number; bytes: number; hint: string }[] = [
    {
      k: 'takes',
      label: 'NICHT GEWÄHLTE TAKES',
      n: report.unusedTakes,
      bytes: report.unusedBytes,
      hint: 'Takes, die in keinem Projekt zu hören sind (nicht auf NEHMEN). Gewählte Takes bleiben.',
    },
    {
      k: 'exports',
      label: 'EXPORTE',
      n: report.exports,
      bytes: report.exportBytes,
      hint: 'Fertige Songs in der App. Kopien im Musik-/Download-Ordner bleiben erhalten.',
    },
    { k: 'junk', label: 'TEMP / VERWAIST', n: report.junk.length, bytes: report.junkBytes, hint: 'Reste von abgebrochenen Vorgängen.' },
  ]

  return (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 mt-2 text-[15px] font-extrabold tracking-[0.1em]">AUFRÄUMEN</h3>
      {rows.map((r) => (
        <div key={r.k} className="flex flex-col gap-1 border-b border-line pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col">
              <span className="text-[15px] font-bold tracking-[0.04em]">{r.label}</span>
              <span className="font-mono text-[12px] text-mute">
                {r.n} · {formatBytes(r.bytes)}
              </span>
            </div>
            <button
              type="button"
              disabled={!r.n || busy}
              onClick={() => void run(r.k)}
              className={`h-11 shrink-0 rounded-hw border px-3 text-[14px] font-bold tracking-[0.06em] disabled:opacity-40 ${
                confirm === r.k ? 'border-warn text-warn' : 'border-line2 bg-key'
              }`}
            >
              {confirm === r.k ? 'WIRKLICH LÖSCHEN?' : 'LÖSCHEN'}
            </button>
          </div>
          <span className="text-[13px] leading-snug text-mute">{r.hint}</span>
        </div>
      ))}
      {msg && <span className="font-mono text-[12px] text-sig">{msg}</span>}
      {report.projects.length > 0 && (
        <>
          <h3 className="m-0 mt-2 text-[15px] font-extrabold tracking-[0.1em]">PRO PROJEKT</h3>
          <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 font-mono text-[12px]">
            {report.projects.map((p) => (
              <div key={p.id} className="contents">
                <span className="truncate uppercase">{p.name}</span>
                <span className="text-right">
                  {formatBytes(p.bytes)}
                  <span className="text-mute"> · {p.takes} {p.takes === 1 ? 'TAKE' : 'TAKES'}</span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

const KIND_LABEL = { beat: 'BEATS', take: 'TAKES', export: 'EXPORTE', temp: 'TEMP' } as const

/** KI-Modell der Vocal-Trennung: Größe anzeigen, löschen (wird bei Bedarf neu geladen) */
function ModelInfo() {
  const [bytes, setBytes] = useState<number | null>(null)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    void modelBytes().then(setBytes)
  }, [])
  if (!canDownloadModel() || !bytes) return null
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
      <div className="flex min-w-0 flex-col">
        <span className="text-[15px] font-bold tracking-[0.04em]">KI-MODELL (VOCALS ENTFERNEN)</span>
        <span className="font-mono text-[12px] text-mute">{formatBytes(bytes)} · wird bei Bedarf neu geladen</span>
      </div>
      <button
        type="button"
        onClick={async () => {
          if (!confirm) return setConfirm(true)
          await deleteModel()
          setConfirm(false)
          setBytes(await modelBytes())
        }}
        className={`h-11 shrink-0 rounded-hw border px-3 text-[14px] font-bold tracking-[0.06em] ${confirm ? 'border-warn text-warn' : 'border-line2 bg-key'}`}
      >
        {confirm ? 'WIRKLICH LÖSCHEN?' : 'LÖSCHEN'}
      </button>
    </div>
  )
}

export function SettingsScreen({ studio, onClose }: { studio: Studio; onClose: () => void }) {
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [engine, setEngine] = useState<string | null>(null)

  const [tick, setTick] = useState(0)
  useEffect(() => {
    studio.storage?.usage().then(setUsage)
  }, [studio.storage, studio.projects, tick])

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-line px-4 py-[10px]">
        <h2 className="m-0 text-[26px] font-extrabold uppercase leading-none tracking-[0.04em]">Einstellungen</h2>
        <button
          type="button"
          aria-label="Schließen"
          onClick={onClose}
          className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel"
        >
          <IconClose size={20} />
        </button>
      </header>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-[15px] font-extrabold tracking-[0.1em]">SPEICHER</h3>
          <div className="rounded-hw border border-line bg-panel p-3 font-mono">
            <div className="flex items-baseline justify-between">
              <span className="text-[10px] tracking-[0.12em] text-mute">BELEGT</span>
              <span className="text-[28px] font-bold text-sig">{usage ? formatBytes(usage.totalBytes) : '…'}</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-y-1 text-[12px]">
              {usage &&
                (Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (
                  <div key={k} className="contents">
                    <span className="text-mute">{KIND_LABEL[k]}</span>
                    <span className="text-right">{formatBytes(usage.byKind[k])}</span>
                  </div>
                ))}
              <span className="text-mute">DATEIEN</span>
              <span className="text-right">{usage?.fileCount ?? '…'}</span>
              <span className="text-mute">PROJEKTE</span>
              <span className="text-right">{studio.projects.length}</span>
            </div>
            <div className="mt-2 border-t border-line pt-2 text-[10px] text-mute">ORT: {studio.storage?.label}</div>
          </div>
          <Cleanup studio={studio} onDone={() => setTick((t) => t + 1)} />
          <ModelInfo />
          <p className="m-0 text-[13px] leading-snug text-mute">
            Projekt als ZIP sichern: Reiter EXPORT → PROJEKT SICHERN. Laden: PROJEKTE → SICHERUNG LADEN.
          </p>
        </section>

        {linkImportAvailable() && (
          <section className="flex flex-col gap-2">
            <h3 className="m-0 text-[15px] font-extrabold tracking-[0.1em]">LINK-IMPORT</h3>
            <p className="m-0 text-[15px] leading-snug text-dim">
              Wenn YouTube-Links nicht mehr klappen: Download-Engine (yt-dlp) aktualisieren. Braucht Internet.
            </p>
            <button
              type="button"
              onClick={async () => {
                setEngine('Aktualisiere …')
                try {
                  const r = await updateLinkEngine()
                  setEngine(r.status === 'ALREADY_UP_TO_DATE' ? `Aktuell (${r.version})` : `Aktualisiert (${r.version})`)
                } catch (e) {
                  setEngine(`Fehler: ${(e as Error).message}`)
                }
              }}
              className="h-11 rounded-hw border border-line2 bg-key text-[15px] font-bold tracking-[0.06em]"
            >
              ENGINE AKTUALISIEREN
            </button>
            {engine && <span className="font-mono text-[11px] text-mute">{engine}</span>}
          </section>
        )}

        <section className="flex flex-col gap-1">
          <h3 className="m-0 text-[15px] font-extrabold tracking-[0.1em]">LIZENZEN</h3>
          <p className="m-0 text-[13px] leading-snug text-mute">
            Vocal-Trennung: Spleeter (Deezer, MIT) als ONNX aus sherpa-onnx (Apache-2.0), ONNX Runtime Web (MIT). MP3: LAME (LGPL)
            über wasm-media-encoders (MIT). Reim-Wortliste: FrequencyWords von Hermit Dave aus OpenSubtitles, CC BY-SA 4.0. Link-Import:
            youtubedl-android (yt-dlp, ffmpeg). Schriften: Barlow Condensed, IBM Plex Mono (OFL).
          </p>
        </section>

        <section className="mt-auto font-mono text-[10px] text-mute">SONG-STUDIO {__APP_VERSION__}</section>
      </div>
    </div>
  )
}
