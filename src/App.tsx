import { useState } from 'react'
import { BeatScreen } from './screens/BeatScreen'
import { PlaceholderScreen } from './screens/PlaceholderScreen'
import { ProjectsScreen } from './screens/ProjectsScreen'
import { SettingsScreen } from './screens/SettingsScreen'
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
            className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel"
          >
            <IconFolder size={20} />
          </button>
          <button
            type="button"
            aria-label="Einstellungen"
            onClick={() => setOverlay('settings')}
            className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel"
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
              onClick={() => setMode(m.id)}
              className={`flex h-11 items-center justify-center gap-[5px] text-[16px] tracking-[0.08em] ${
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
        {mode === 'text' && (
          <PlaceholderScreen
            title="TEXT"
            phase={3}
            items={['Eine Zeile = ein Takt, in 4/8/16er-Blöcken', 'Live-Silbenzähler mit Warnung', 'Hook als Baustein', 'Reimvorschläge']}
          />
        )}
        {mode === 'rec' && (
          <PlaceholderScreen
            title="REC"
            phase={4}
            items={['Vorzähler & Metronom', 'Teleprompter im Takt', 'Mehrere Takes, Punch-in', 'Adlibs & Doubles', 'Latenz-Kalibrierung']}
          />
        )}
        {mode === 'mix' && (
          <PlaceholderScreen
            title="MIX"
            phase={5}
            items={['Lautstärke, EQ, Kompressor, De-Esser, Hall, Delay', 'Autotune in der Tonart', 'Presets: Clean, Trap, Old School, Melodic', 'Master auf -14 LUFS']}
          />
        )}
        {mode === 'exp' && (
          <PlaceholderScreen
            title="EXPORT"
            phase={6}
            items={['Song als mp3/wav in den Musik-Ordner', 'Nur Vocals / einzelne Spuren', 'Projekt als ZIP sichern & laden']}
          />
        )}
      </main>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="safe-top safe-bottom mx-auto flex h-full max-w-[560px] flex-col bg-ink">{children}</div>
  )
}
