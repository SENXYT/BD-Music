import { useEffect, useState } from 'react'
import { linkImportAvailable, updateLinkEngine } from '../import/linkImport'
import { formatBytes, type StorageUsage } from '../storage'
import type { Studio } from '../state/useStudio'
import { PhaseTag } from '../ui/controls'
import { IconClose } from '../ui/icons'

const KIND_LABEL = { beat: 'BEATS', take: 'TAKES', export: 'EXPORTE', temp: 'TEMP' } as const

export function SettingsScreen({ studio, onClose }: { studio: Studio; onClose: () => void }) {
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [engine, setEngine] = useState<string | null>(null)

  useEffect(() => {
    studio.storage?.usage().then(setUsage)
  }, [studio.storage, studio.projects])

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
          <div className="flex items-center justify-between text-[15px] text-dim">
            Alte Takes / Temp-Dateien löschen, ZIP-Sicherung <PhaseTag phase={6} />
          </div>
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

        <section className="mt-auto font-mono text-[10px] text-mute">SONG-STUDIO {__APP_VERSION__}</section>
      </div>
    </div>
  )
}
