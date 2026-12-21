import { useEffect, useRef, useState } from 'react'
import { isStale } from './analysis/flow'
import { onShared } from './native/share'
import { useRecorder } from './recording/useRecorder'
import { BeatScreen } from './screens/BeatScreen'
import { ExportScreen } from './screens/ExportScreen'
import { MixScreen } from './screens/MixScreen'
import { ProjectsScreen } from './screens/ProjectsScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { StudioScreen } from './screens/StudioScreen'
import { TextScreen } from './screens/TextScreen'
import { Transport } from './screens/Transport'
import { useStudio } from './state/useStudio'
import { IconFolder, IconMenu, IconRedo, IconUndo } from './ui/icons'

type Tab = 'studio' | 'text' | 'mix' | 'beat' | 'exp'
const TABS: { id: Tab; label: string }[] = [
  { id: 'studio', label: 'STUDIO' },
  { id: 'text', label: 'TEXT' },
  { id: 'mix', label: 'MIX' },
  { id: 'beat', label: 'BEAT' },
  { id: 'exp', label: 'EXPORT' },
]

export default function App() {
  const studio = useStudio()
  const rec = useRecorder(studio)
  const [tab, setTabState] = useState<Tab>('studio')
  const [mixChannel, setMixChannel] = useState<string | null>(null)
  const [overlay, setOverlay] = useState<null | 'projects' | 'settings'>(null)
  /** kurze Meldung nach RÜCKGÄNGIG / WIEDERHOLEN */
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast(null), 2500)
    return () => window.clearTimeout(id)
  }, [toast])
  const mainRef = useRef<HTMLElement>(null)
  const studioRef = useRef(studio)
  studioRef.current = studio
  const ready = !!studio.storage
  const { player, project } = studio

  const setTab = (t: Tab) => {
    // Übe-Tempo nur in TEXT/BEAT; Studio, Mix und Export immer im Originaltempo
    if (t === 'studio' || t === 'mix' || t === 'exp') void studio.setTempo(1)
    if (t !== 'studio' && rec.micOpen && !rec.busy) rec.closeMic()
    setTabState(t)
  }

  // Neuer Reiter beginnt oben
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0)
  }, [tab])

  // Klick-Raster passend zur aktuellen Analyse (für alle Ansichten)
  const beat = project?.beat
  const raw = project?.analysis
  const fresh = raw && beat && raw.fileId === beat.fileId && !isStale(raw, beat) ? raw : null
  useEffect(() => {
    player.setClick(player.clickOn, fresh ? { firstDownbeat: fresh.firstDownbeat, period: fresh.beatPeriod, beatsPerBar: fresh.beatsPerBar } : null)
  }, [player, fresh])

  // Inhalte aus dem Android-Teilen-Menü (YouTube-Link, Audio, Songtext, Projekt-ZIP)
  useEffect(() => {
    if (!ready) return
    return onShared(async (item) => {
      const st = studioRef.current
      if (st.recBusy) return
      setOverlay(null)
      const m = await st.handleShared(item)
      if (m) setTabState(m)
    })
  }, [ready])

  if (studio.fatal) {
    return <div className="p-6 text-[17px] text-warn">{studio.fatal}</div>
  }

  if (overlay === 'projects')
    return (
      <Shell>
        <ProjectsScreen studio={studio} onClose={() => setOverlay(null)} />
      </Shell>
    )
  if (overlay === 'settings')
    return (
      <Shell>
        <SettingsScreen studio={studio} onClose={() => setOverlay(null)} />
      </Shell>
    )

  const locked = studio.recBusy || rec.busy

  return (
    <Shell>
      <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-[8px]">
        <button
          type="button"
          onClick={() => setOverlay('projects')}
          disabled={locked}
          className="flex min-w-0 items-center gap-2 text-left disabled:opacity-60"
          aria-label="Projekte öffnen"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-hw border border-line bg-panel">
            <IconFolder size={20} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="font-mono text-[10px] tracking-[0.12em] text-mute">PROJEKT</span>
            <h1 className="m-0 truncate text-[22px] font-extrabold uppercase leading-none tracking-[0.04em]">
              {project?.name ?? (studio.storage ? 'Kein Projekt' : '…')}
            </h1>
          </span>
        </button>
        <div className="flex shrink-0 gap-2">
          {(studio.canUndo || studio.canRedo) && (
            <>
              <button
                type="button"
                aria-label={studio.canUndo ? `Rückgängig: ${studio.canUndo}` : 'Rückgängig'}
                disabled={locked || !studio.canUndo}
                onClick={() => {
                  const l = studio.undo()
                  if (l) setToast(`RÜCKGÄNGIG: ${l}`)
                }}
                className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel disabled:opacity-30"
              >
                <IconUndo size={20} />
              </button>
              <button
                type="button"
                aria-label={studio.canRedo ? `Wiederholen: ${studio.canRedo}` : 'Wiederholen'}
                disabled={locked || !studio.canRedo}
                onClick={() => {
                  const l = studio.redo()
                  if (l) setToast(`WIEDERHOLT: ${l}`)
                }}
                className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel disabled:opacity-30"
              >
                <IconRedo size={20} />
              </button>
            </>
          )}
        <button
          type="button"
          aria-label="Einstellungen"
          onClick={() => setOverlay('settings')}
          disabled={locked}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-hw border border-line bg-panel disabled:opacity-40"
        >
          <IconMenu size={20} />
        </button>
        </div>
      </header>
      {toast && (
        <div role="status" className="pointer-events-none fixed inset-x-0 bottom-[92px] z-30 flex justify-center px-3">
          <span className="rounded-hw border border-sig bg-ink px-3 py-2 font-mono text-[12px] tracking-[0.06em] text-sig">{toast}</span>
        </div>
      )}

      <nav aria-label="Ansicht" className="grid grid-cols-5 border-b border-line">
        {TABS.map((m, i) => {
          const active = m.id === tab
          return (
            <button
              key={m.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setTab(m.id)}
              disabled={locked && !active}
              className={`flex h-11 items-center justify-center gap-[5px] text-[15px] tracking-[0.06em] disabled:opacity-40 ${
                i > 0 ? 'border-l border-line' : ''
              } ${active ? 'border-b-[3px] border-b-sig bg-panel font-extrabold text-sig' : 'font-bold text-dim'}`}
            >
              {m.label}
            </button>
          )
        })}
      </nav>

      <main ref={mainRef} className="flex-1 overflow-y-auto">
        {tab === 'studio' && (
          <StudioScreen
            studio={studio}
            rec={rec}
            onGoto={(t, ch) => {
              if (t === 'mix') setMixChannel(ch ?? null)
              setTab(t)
            }}
          />
        )}
        {tab === 'text' && <TextScreen studio={studio} rec={rec} />}
        {tab === 'mix' && <MixScreen studio={studio} initialChannel={mixChannel} />}
        {tab === 'beat' && <BeatScreen studio={studio} />}
        {tab === 'exp' && <ExportScreen studio={studio} />}
      </main>

      <Transport
        studio={studio}
        rec={rec}
        onRec={() => {
          // Aufnehmen geht im Studio (dort sind Spuren und Teleprompter)
          if (tab !== 'studio') setTab('studio')
          void rec.start()
        }}
      />
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="safe-top safe-bottom mx-auto flex h-full max-w-[560px] flex-col bg-ink">{children}</div>
}
