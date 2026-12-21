import { useEffect, useRef, useState } from 'react'
import { onShared } from './native/share'
import { BeatScreen } from './screens/BeatScreen'
import { MixScreen } from './screens/MixScreen'
import { ExportScreen } from './screens/ExportScreen'
import { RecScreen } from './screens/RecScreen'
import { ProjectsScreen } from './screens/ProjectsScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { TextScreen } from './screens/TextScreen'
import { useStudio } from './state/useStudio'
import { IconFolder, IconMenu } from './ui/icons'

type Mode = 'beat' | 'text' | 'rec' | 'mix' | 'exp'
const MODES: { id: Mode; label: string }[] = [
  { id: 'beat', label: 'BEAT' },
  { id: 'text', label: 'TEXT' },
  { id: 'rec', label: 'REC' },
  { id: 'mix', label: 'MIX' },
  { id: 'exp', label: 'EXP' },
]

export default function App() {
  const studio = useStudio()
  const [mode, setMode] = useState<Mode>('beat')
  const [overlay, setOverlay] = useState<null | 'projects' | 'settings'>(null)
  const studioRef = useRef(studio)
  studioRef.current = studio
  const ready = !!studio.storage

  // Inhalte aus dem Android-Teilen-Menü (YouTube-Link, Audio, Songtext, Projekt-ZIP)
  useEffect(() => {
    if (!ready) return
    return onShared(async (item) => {
      const st = studioRef.current
      if (st.recBusy) return
      setOverlay(null)
      const m = await st.handleShared(item)
      if (m) setMode(m)
    })
  }, [ready])

  if (studio.fatal) {
    return <div className="p-6 text-[17px] text-warn">{studio.fatal}</div>
  }

  if (overlay === 'projects') return <Shell><ProjectsScreen studio={studio} onClose={() => setOverlay(null)} /></Shell>
  if (overlay === 'settings') return <Shell><SettingsScreen studio={studio} onClose={() => setOverlay(null)} /></Shell>

  return (
    <Shell>
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-[10px]">
        <button
          type="button"
          onClick={() => setOverlay('projects')}
          disabled={studio.recBusy}
          className="min-w-0 text-left"
          aria-label="Projekte öffnen"
        >
          <h1 className="m-0 truncate text-[26px] font-extrabold uppercase leading-none tracking-[0.04em]">
            {studio.project?.name ?? (studio.storage ? 'Kein Projekt' : '…')}
          </h1>
        </button>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            aria-label="Projekte"
            onClick={() => setOverlay('projects')}
            disabled={studio.recBusy}
            className="flex h-11 w-11 disabled:opacity-40 items-center justify-center rounded-hw border border-line bg-panel"
          >
            <IconFolder size={20} />
          </button>
          <button
            type="button"
            aria-label="Einstellungen"
            onClick={() => setOverlay('settings')}
            disabled={studio.recBusy}
            className="flex h-11 w-11 disabled:opacity-40 items-center justify-center rounded-hw border border-line bg-panel"
          >
            <IconMenu size={20} />
          </button>
        </div>
      </header>

      <nav aria-label="Modus" className="mx-4 mt-[10px] grid grid-cols-5 overflow-hidden rounded-hw border border-line">
        {MODES.map((m, i) => {
          const active = m.id === mode
          return (
            <button
              key={m.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                // Übe-Tempo nur in BEAT/TEXT; Aufnahme, Mix und Export immer im Originaltempo
                if (m.id === 'rec' || m.id === 'mix' || m.id === 'exp') void studio.setTempo(1)
                setMode(m.id)
              }}
              disabled={studio.recBusy && !active}
              className={`flex h-11 disabled:opacity-40 items-center justify-center gap-[5px] text-[16px] tracking-[0.08em] ${
                i > 0 ? 'border-l border-line' : ''
              } ${active ? 'bg-sig font-extrabold text-ink' : 'font-bold text-dim'}`}
            >
              {m.id === 'rec' && <span className="h-[7px] w-[7px] rounded-full bg-rec" />}
              {m.label}
            </button>
          )
        })}
      </nav>

      <main className="flex-1 overflow-y-auto">
        {mode === 'beat' && <BeatScreen studio={studio} />}
        {mode === 'text' && <TextScreen studio={studio} />}
        {mode === 'rec' && <RecScreen studio={studio} />}
        {mode === 'mix' && <MixScreen studio={studio} />}
        {mode === 'exp' && <ExportScreen studio={studio} />}
      </main>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="safe-top safe-bottom mx-auto flex h-full max-w-[560px] flex-col bg-ink">{children}</div>
  )
}
