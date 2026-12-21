import { strToU8, Zip, ZipPassThrough } from 'fflate'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fmtNum } from '../analysis/flow'
import { formatTime } from '../audio/engine'
import { buildBackup } from '../export/backup'
import { encodeAudio } from '../export/encode'
import { encodeWavChannels } from '../export/wav'
import { LOUDNESS_TARGETS } from '../mix/presets'
import { renderMaster } from '../mix/render'
import { downloadBlob, nativeFiles, safeFileName, saveToDevice, shareStored } from '../native/files'
import { BEAT_ID, isAudible } from '../recording/takes'
import type { Studio } from '../state/useStudio'
import { formatBytes, newId, type StoredFile, type VocalLane } from '../storage'
import { SectionLabel, Segmented } from '../ui/controls'

type Content = 'song' | 'vocals' | 'beat'
type Format = 'mp3' | 'wav'

const CONTENT: { id: Content; label: string }[] = [
  { id: 'song', label: 'GANZER SONG' },
  { id: 'vocals', label: 'NUR GESANG' },
  { id: 'beat', label: 'INSTRUMENTAL' },
]

const SUFFIX: Record<Content, string> = { song: '', vocals: ' - Acapella', beat: ' - Instrumental' }

interface Progress {
  step: string
  /** 0..1 oder null (unbestimmt) */
  p: number | null
}

interface Result {
  file: StoredFile
  duration: number
  lufs: number | null
  peakDb: number | null
}

const btn = 'h-11 rounded-hw border border-line2 bg-key px-3 text-[14px] font-bold tracking-[0.06em] disabled:opacity-40'

function mimeOf(name: string) {
  if (name.endsWith('.mp3')) return 'audio/mpeg'
  if (name.endsWith('.wav')) return 'audio/wav'
  if (name.endsWith('.zip')) return 'application/zip'
  return 'application/octet-stream'
}

/** Kleiner Player für eine gespeicherte Datei */
function Listen({ studio, file }: { studio: Studio; file: StoredFile }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])
  if (!file.name.match(/\.(mp3|wav)$/)) return null
  if (url) return <audio controls autoPlay src={url} className="h-11 w-full" />
  return (
    <button
      type="button"
      className={btn}
      onClick={async () => {
        studio.player.pause()
        const blob = await studio.storage?.getFile(file.id)
        if (blob) setUrl(URL.createObjectURL(blob))
      }}
    >
      ANHÖREN
    </button>
  )
}

export function ExportScreen({ studio }: { studio: Studio }) {
  const { project, storage, audio } = studio
  const [content, setContent] = useState<Content>('song')
  const [format, setFormat] = useState<Format>('mp3')
  const [busy, setBusy] = useState<Progress | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [notice, setNotice] = useState<{ text: string; warn?: boolean } | null>(null)
  const [exports, setExports] = useState<StoredFile[]>([])
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => () => void (alive.current = false), [])

  const refresh = useCallback(async () => {
    if (!storage || !project) return setExports([])
    const list = await storage.listFiles({ projectId: project.id, kind: 'export' })
    setExports(list.sort((a, b) => b.createdAt - a.createdAt))
  }, [storage, project?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refresh()
    setResult(null)
    setNotice(null)
  }, [refresh])

  if (!project || !storage) return <div className="p-4 text-[17px] text-dim">Kein Projekt offen.</div>

  const beat = project.beat
  const takes = project.recording?.takes.filter((t) => t.usedAt != null) ?? []
  const rec = project.recording
  const tracks = studio.tracks
  const lanesWithTakes = tracks.filter((l) => takes.some((t) => t.lane === l.id)).map((l) => l.id)
  // Stumm/Solo aus dem Studio gilt auch hier (der Beat ist beim Export immer dabei)
  const audibleLanes = lanesWithTakes.filter((l) => isAudible(rec, l))
  const trackName = (id: VocalLane) => {
    const n = tracks.find((t) => t.id === id)?.name ?? 'Spur'
    return n.charAt(0) + n.slice(1).toLowerCase()
  }
  const beatMuted = !isAudible(rec, BEAT_ID)
  const target = studio.mix.master.target
  const targetInfo = LOUDNESS_TARGETS.find((t) => t.id === target)
  const baseName = safeFileName(project.name)

  const canExport =
    !!beat && !!audio && (content === 'beat' || audibleLanes.length > 0) && !busy && !studio.recBusy
  const why = !beat
    ? 'Erst einen Beat laden (Reiter BEAT).'
    : content !== 'beat' && !audibleLanes.length
      ? 'Noch keine hörbaren Takes – im STUDIO aufnehmen (oder stumme Spuren mit M wieder anschalten).'
      : null

  /** Song/Gesang/Instrumental berechnen, kodieren und im App-Speicher ablegen */
  const doExport = async () => {
    if (!beat || !audio) return
    studio.player.pause()
    setResult(null)
    setNotice(null)
    try {
      setBusy({ step: 'Takes werden vorbereitet …', p: null })
      const lanes = content === 'beat' ? [] : audibleLanes
      const clips = lanes.length ? await studio.collectClips(lanes) : []
      setBusy({ step: 'Mix wird berechnet …', p: null })
      // Gesang allein nicht auf Song-Lautheit hochziehen (nur Spitzen schützen)
      const r = await renderMaster(
        {
          beat: studio.beatBuffer ?? audio.buffer,
          range: { start: beat.trimStart, end: beat.trimEnd },
          clips,
          mix: studio.mix,
          bpm: project.analysis?.bpm ?? null,
          include: { beat: content !== 'vocals', lanes },
          tracks,
          tail: content === 'beat' ? 0.3 : 1.5,
        },
        content === 'vocals' ? null : target,
      )
      const duration = r.channels[0].length / r.sampleRate
      const name = `${baseName}${SUFFIX[content]}.${format}`
      const step = format === 'mp3' ? 'MP3 wird erstellt …' : 'WAV wird erstellt …'
      setBusy({ step, p: 0 })
      const blob = await encodeAudio(r.channels, r.sampleRate, format, (p) => alive.current && setBusy({ step, p }), 320)
      setBusy({ step: 'Wird gespeichert …', p: null })
      const file = await storage.putFile({ id: newId(), projectId: project.id, kind: 'export', name, mime: blob.type }, blob)
      if (!alive.current) return
      setResult({ file, duration, lufs: content === 'vocals' ? null : r.info.lufs, peakDb: r.info.peakDb })
      await refresh()
    } catch (e) {
      setNotice({ text: `Fehler beim Export: ${(e as Error).message}`, warn: true })
    }
    setBusy(null)
  }

  /** Jede Spur einzeln als WAV (ohne Lautheits-Anpassung), zusammen in einer ZIP */
  const doStems = async () => {
    if (!beat || !audio) return
    studio.player.pause()
    setResult(null)
    setNotice(null)
    try {
      const parts: Uint8Array[] = []
      const zip = new Zip((err, chunk) => {
        if (err) throw err
        parts.push(chunk)
      })
      const jobs: { name: string; beat: boolean; lanes: VocalLane[] }[] = [
        { name: 'Beat', beat: true, lanes: [] },
        ...lanesWithTakes.map((l, i) => ({ name: `${String(i + 1).padStart(2, '0')} ${trackName(l)}`, beat: false, lanes: [l] })),
      ]
      let duration = 0
      for (let i = 0; i < jobs.length; i++) {
        const j = jobs[i]
        setBusy({ step: `Spur ${i + 1}/${jobs.length}: ${j.name.toUpperCase()} …`, p: i / jobs.length })
        const clips = j.lanes.length ? await studio.collectClips(j.lanes) : []
        const r = await renderMaster(
          {
            beat: studio.beatBuffer ?? audio.buffer,
            range: { start: beat.trimStart, end: beat.trimEnd },
            clips,
            mix: studio.mix,
            bpm: project.analysis?.bpm ?? null,
            include: { beat: j.beat, lanes: j.lanes },
            tracks,
            tail: 1.5,
          },
          null,
        )
        duration = r.channels[0].length / r.sampleRate
        const entry = new ZipPassThrough(`${baseName} - ${j.name}.wav`)
        zip.add(entry)
        entry.push(encodeWavChannels(r.channels, r.sampleRate, 24), true)
      }
      const info = new ZipPassThrough('LIESMICH.txt')
      zip.add(info)
      info.push(
        strToU8(
          `${project.name}\n\nAlle Spuren beginnen gleichzeitig (Takt 1 = Anfang des Zuschnitts).\n` +
            `WAV 24 Bit, ${44100} Hz, mit den Effekten aus dem MIX, ohne Lautheits-Anpassung.\n` +
            (project.analysis ? `Tempo: ${fmtNum(project.analysis.bpm)} BPM\n` : ''),
        ),
        true,
      )
      zip.end()
      setBusy({ step: 'Wird gespeichert …', p: null })
      const blob = new Blob(parts as BlobPart[], { type: 'application/zip' })
      const file = await storage.putFile(
        { id: newId(), projectId: project.id, kind: 'export', name: `${baseName} - Spuren.zip`, mime: 'application/zip' },
        blob,
      )
      if (!alive.current) return
      setResult({ file, duration, lufs: null, peakDb: null })
      await refresh()
    } catch (e) {
      setNotice({ text: `Fehler beim Export: ${(e as Error).message}`, warn: true })
    }
    setBusy(null)
  }

  const save = async (f: StoredFile) => {
    setNotice(null)
    try {
      const where = await saveToDevice(storage, f.id, f.name, mimeOf(f.name), f.name.endsWith('.zip') ? 'downloads' : 'music')
      setNotice({ text: `Gespeichert: ${where}` })
    } catch (e) {
      setNotice({ text: (e as Error).message, warn: true })
    }
  }

  const share = async (f: StoredFile) => {
    setNotice(null)
    try {
      const r = await shareStored(storage, f.id, f.name, mimeOf(f.name))
      if (r === 'downloaded') setNotice({ text: 'Teilen geht hier nicht – Datei wurde heruntergeladen.' })
    } catch (e) {
      setNotice({ text: (e as Error).message, warn: true })
    }
  }

  /** Projekt-Sicherung bauen, kurz ablegen, speichern/teilen, wieder löschen */
  const backup = async (how: 'save' | 'share') => {
    setNotice(null)
    studio.player.pause()
    let tmp: StoredFile | null = null
    try {
      await studio.flushPending()
      setBusy({ step: 'Sicherung wird gepackt …', p: 0 })
      const blob = await buildBackup(storage, project, (p) => alive.current && setBusy({ step: 'Sicherung wird gepackt …', p }))
      const date = new Date().toISOString().slice(0, 10)
      const name = `${baseName} - Sicherung ${date}.zip`
      if (!nativeFiles()) {
        // Browser: direkt herunterladen / teilen, ohne Umweg über den Speicher
        const file = new File([blob], name, { type: 'application/zip' })
        const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean }
        if (how === 'share' && nav.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name })
        else downloadBlob(blob, name)
        setNotice({ text: `Sicherung erstellt (${formatBytes(blob.size)}).` })
      } else {
        setBusy({ step: 'Wird abgelegt …', p: null })
        tmp = await storage.putFile({ id: newId(), projectId: project.id, kind: 'temp', name, mime: 'application/zip' }, blob)
        if (how === 'save') {
          const where = await saveToDevice(storage, tmp.id, name, 'application/zip', 'downloads')
          setNotice({ text: `Sicherung gespeichert (${formatBytes(blob.size)}): ${where}` })
        } else {
          await shareStored(storage, tmp.id, name, 'application/zip')
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setNotice({ text: `Fehler bei der Sicherung: ${(e as Error).message}`, warn: true })
    }
    if (tmp) await storage.deleteFile(tmp.id).catch(() => {})
    setBusy(null)
  }

  const contentHint =
    content === 'song'
      ? `Beat + alle hörbaren Spuren mit Mix. Lautheit: ${target !== null ? `${target} LUFS, ${targetInfo?.hint ?? ''}` : 'nicht angepasst'} – änderbar im MIX.`
      : content === 'vocals'
        ? 'Nur die Stimmen mit allen Effekten, ohne Beat (Acapella).'
        : studio.project?.instrumental?.on
          ? 'Nur der Beat (Instrumental aus VOCALS ENTFERNEN) mit BASS/PLATZ aus dem MIX.'
          : 'Nur der Beat mit BASS/PLATZ aus dem MIX.'

  return (
    <div className="flex flex-col gap-5 px-4 pb-8 pt-4">
      <section className="flex flex-col gap-2">
        <SectionLabel>SONG EXPORTIEREN</SectionLabel>
        <Segmented ariaLabel="Inhalt" options={CONTENT} value={content} onChange={setContent} disabled={!!busy} />
        <Segmented
          ariaLabel="Format"
          options={[
            { id: 'mp3', label: 'MP3 320' },
            { id: 'wav', label: 'WAV 16 BIT' },
          ]}
          value={format}
          onChange={setFormat}
          disabled={!!busy}
        />
        <p className="m-0 text-[15px] leading-snug text-dim">
          {contentHint} {format === 'mp3' ? 'MP3: klein, zum Teilen.' : 'WAV: volle Qualität, ca. 10 MB pro Minute.'}
        </p>
        {beat && (
          <div className="flex justify-between font-mono text-[12px] text-mute">
            <span>{`${baseName}${SUFFIX[content]}.${format}`}</span>
            <span>{formatTime(beat.trimEnd - beat.trimStart)}</span>
          </div>
        )}
        <button
          type="button"
          disabled={!canExport}
          onClick={() => void doExport()}
          className="hw-key h-[58px] rounded-hw border border-b-[3px] border-sigdark bg-sig text-[18px] font-extrabold tracking-[0.08em] text-ink disabled:opacity-40"
        >
          EXPORTIEREN
        </button>
        {why && <p className="m-0 text-[15px] text-warn">{why}</p>}
        {!why && beatMuted && content === 'song' && (
          <p className="m-0 text-[14px] leading-snug text-mute">Der Beat ist im Studio stumm geschaltet – im Export ist er trotzdem dabei.</p>
        )}
        {busy && (
          <div className="flex flex-col gap-1" role="status">
            <div className="flex justify-between font-mono text-[12px]">
              <span>{busy.step}</span>
              <span>{busy.p !== null ? `${Math.round(busy.p * 100)} %` : ''}</span>
            </div>
            <div className="h-[8px] overflow-hidden rounded-[2px] border border-line bg-wavebg">
              <span
                className={`block h-full bg-sig ${busy.p === null ? 'opacity-50' : ''}`}
                style={{ width: `${busy.p === null ? 100 : Math.max(2, busy.p * 100)}%` }}
              />
            </div>
          </div>
        )}
        {result && (
          <div className="flex flex-col gap-2 rounded-hw border border-sig bg-panel p-3">
            <div className="font-mono text-[13px] font-bold text-sig">FERTIG: {result.file.name}</div>
            <div className="grid grid-cols-2 gap-y-1 font-mono text-[12px]">
              <span className="text-mute">LÄNGE</span>
              <span className="text-right">{formatTime(result.duration)}</span>
              <span className="text-mute">GRÖSSE</span>
              <span className="text-right">{formatBytes(result.file.size)}</span>
              {result.lufs !== null && (
                <>
                  <span className="text-mute">LAUTHEIT</span>
                  <span className="text-right">{fmtNum(Math.round(result.lufs * 10) / 10)} LUFS</span>
                </>
              )}
              {result.peakDb !== null && (
                <>
                  <span className="text-mute">SPITZE</span>
                  <span className="text-right">{fmtNum(Math.round(result.peakDb * 10) / 10)} dBFS</span>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={btn} onClick={() => void save(result.file)}>
                {nativeFiles() ? (result.file.name.endsWith('.zip') ? 'IN DOWNLOADS' : 'IN MUSIK SPEICHERN') : 'HERUNTERLADEN'}
              </button>
              <button type="button" className={btn} onClick={() => void share(result.file)}>
                TEILEN
              </button>
            </div>
            <Listen key={result.file.id} studio={studio} file={result.file} />
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionLabel>SPUREN EINZELN</SectionLabel>
        <p className="m-0 text-[15px] leading-snug text-dim">
          Beat und jede Gesangs-Spur als eigene WAV (24 Bit) in einer ZIP – z.B. für ein Studio oder ein anderes Programm.
          Alle beginnen gleichzeitig.
        </p>
        <button type="button" className={btn} disabled={!beat || !audio || !!busy || studio.recBusy} onClick={() => void doStems()}>
          SPUREN EXPORTIEREN ({1 + lanesWithTakes.length})
        </button>
      </section>

      {notice && (
        <p role="status" className={`m-0 text-[15px] leading-snug ${notice.warn ? 'text-warn' : 'text-sig'}`}>
          {notice.text}
        </p>
      )}

      <section className="flex flex-col gap-2">
        <SectionLabel>LETZTE EXPORTE</SectionLabel>
        {!exports.length && <p className="m-0 text-[15px] text-mute">Noch keine Exporte in diesem Projekt.</p>}
        {exports.map((f) => (
          <div key={f.id} className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-[16px] font-bold">{f.name}</span>
              <span className="shrink-0 font-mono text-[11px] text-mute">
                {formatBytes(f.size)} · {new Date(f.createdAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button type="button" className={btn} onClick={() => void save(f)}>
                {nativeFiles() ? 'SPEICHERN' : 'LADEN'}
              </button>
              <button type="button" className={btn} onClick={() => void share(f)}>
                TEILEN
              </button>
              <button
                type="button"
                className={`${btn} ${confirmDel === f.id ? 'border-warn text-warn' : ''}`}
                onClick={async () => {
                  if (confirmDel !== f.id) return setConfirmDel(f.id)
                  setConfirmDel(null)
                  await storage.deleteFile(f.id)
                  if (result?.file.id === f.id) setResult(null)
                  await refresh()
                }}
              >
                {confirmDel === f.id ? 'WIRKLICH?' : 'LÖSCHEN'}
              </button>
            </div>
            <Listen studio={studio} file={f} />
          </div>
        ))}
        {exports.length > 0 && (
          <p className="m-0 text-[13px] leading-snug text-mute">
            Exporte bleiben in der App, bis du sie löschst. {nativeFiles() ? 'SPEICHERN legt eine Kopie in Musik/Song-Studio (ZIP: Download/Song-Studio).' : ''}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionLabel>PROJEKT SICHERN</SectionLabel>
        <p className="m-0 text-[15px] leading-snug text-dim">
          Das ganze Projekt (Beat, Text, alle Takes, Mix) als eine ZIP-Datei – z.B. für Google Drive. Laden über PROJEKTE → SICHERUNG LADEN.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn} disabled={!!busy} onClick={() => void backup('save')}>
            {nativeFiles() ? 'IN DOWNLOADS' : 'HERUNTERLADEN'}
          </button>
          <button type="button" className={btn} disabled={!!busy} onClick={() => void backup('share')}>
            TEILEN / DRIVE
          </button>
        </div>
      </section>
    </div>
  )
}
