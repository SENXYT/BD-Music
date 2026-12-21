import { useRef, useState } from 'react'
import type { Studio } from '../state/useStudio'
import { IconClose, IconEdit, IconPlus, IconTrash } from '../ui/icons'

function fmtDate(ms: number) {
  const d = new Date(ms)
  const p = (n: number) => n.toString().padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear().toString().slice(2)} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function ProjectsScreen({ studio, onClose }: { studio: Studio; onClose: () => void }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [restore, setRestore] = useState<{ text: string; warn?: boolean } | null>(null)
  const zipInput = useRef<HTMLInputElement>(null)

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-line px-4 py-[10px]">
        <h2 className="m-0 text-[26px] font-extrabold uppercase leading-none tracking-[0.04em]">Projekte</h2>
        <button
          type="button"
          aria-label="Schließen"
          onClick={onClose}
          className="flex h-11 w-11 items-center justify-center rounded-hw border border-line bg-panel"
        >
          <IconClose size={20} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        <button
          type="button"
          onClick={async () => {
            await studio.createProject()
            onClose()
          }}
          className="hw-key mb-3 flex h-12 w-full items-center justify-center gap-2 rounded-hw border border-b-[3px] border-sigdark bg-sig text-[17px] font-extrabold tracking-[0.08em] text-ink"
        >
          <IconPlus size={20} /> NEUES PROJEKT
        </button>
        <button
          type="button"
          onClick={() => zipInput.current?.click()}
          className="mb-1 h-11 w-full rounded-hw border border-line2 bg-key text-[15px] font-bold tracking-[0.06em]"
        >
          SICHERUNG LADEN (ZIP)
        </button>
        <input
          ref={zipInput}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          className="hidden"
          aria-label="Sicherung wählen"
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            setRestore({ text: 'Sicherung wird geladen …' })
            try {
              const p = await studio.restoreProject(f, (x) => setRestore({ text: `Sicherung wird geladen … ${Math.round(x * 100)} %` }))
              setRestore(null)
              void p
              onClose()
            } catch (err) {
              setRestore({ text: `Fehler: ${(err as Error).message}`, warn: true })
            }
          }}
        />
        {restore && (
          <p role="status" className={`m-0 mb-1 text-[15px] ${restore.warn ? 'text-warn' : 'text-dim'}`}>
            {restore.text}
          </p>
        )}
        <div className="mb-3" />

        {studio.projects.length === 0 && (
          <p className="text-center text-[16px] text-dim">Noch keine Projekte.</p>
        )}

        <ul className="m-0 flex list-none flex-col p-0">
          {studio.projects.map((p, i) => {
            const active = studio.project?.id === p.id
            return (
              <li key={p.id} className="flex items-center gap-2 border-b border-line py-2">
                <span className="w-7 font-mono text-[11px] text-mute">{String(i + 1).padStart(2, '0')}</span>
                {editing === p.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      await studio.renameProject(p.id, name)
                      setEditing(null)
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="Projektname"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="h-11 min-w-0 flex-1 rounded-hw border border-sig bg-panel px-3 text-[17px] text-fg outline-none"
                    />
                    <button type="submit" className="h-11 rounded-hw bg-fg px-3 font-extrabold tracking-[0.08em] text-ink">
                      OK
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      await studio.openProject(p.id)
                      onClose()
                    }}
                    className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center text-left"
                  >
                    <span
                      className={`w-full truncate text-[19px] font-bold uppercase tracking-[0.03em] ${active ? 'text-sig' : 'text-fg'}`}
                    >
                      {p.name}
                    </span>
                    <span className="font-mono text-[10px] text-mute">
                      {fmtDate(p.updatedAt)} · {p.hasBeat ? 'BEAT' : 'OHNE BEAT'}
                    </span>
                  </button>
                )}
                {editing !== p.id && confirmDelete !== p.id && (
                  <>
                    <button
                      type="button"
                      aria-label={`${p.name} umbenennen`}
                      onClick={() => {
                        setEditing(p.id)
                        setName(p.name)
                      }}
                      className="flex h-11 w-11 items-center justify-center rounded-hw border border-line text-dim"
                    >
                      <IconEdit size={18} />
                    </button>
                    <button
                      type="button"
                      aria-label={`${p.name} löschen`}
                      onClick={() => setConfirmDelete(p.id)}
                      className="flex h-11 w-11 items-center justify-center rounded-hw border border-line text-dim"
                    >
                      <IconTrash size={18} />
                    </button>
                  </>
                )}
                {confirmDelete === p.id && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await studio.deleteProject(p.id)
                        setConfirmDelete(null)
                      }}
                      className="h-11 rounded-hw border border-rec px-3 text-[14px] font-bold tracking-[0.06em] text-rec"
                    >
                      LÖSCHEN
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(null)}
                      className="h-11 rounded-hw border border-line px-3 text-[14px] font-bold tracking-[0.06em] text-dim"
                    >
                      NEIN
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
