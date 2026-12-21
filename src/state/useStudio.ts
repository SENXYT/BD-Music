import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { analyzeBeat } from '../analysis/client'
import { BeatPlayer, audioContext, computePeaks, decodeAudio, type VocalClip } from '../audio/engine'
import type { Scale } from '../dsp/autotune'
import { autotuneSamples, stretchBuffer } from '../dsp/client'
import { encodeWavChannels } from '../export/wav'
import { prepareModels, separateBuffer } from '../separate/client'
import { downloadModel, modelInstalled, readModels } from '../separate/models'
import { takeGain } from '../mix/graph'
import { laneMix, normalizeMix } from '../mix/presets'
import { restoreBackup } from '../export/backup'
import { downloadLink, linkImportAvailable, type LinkProgress } from '../import/linkImport'
import { emptyLyrics, setText } from '../lyrics/layout'
import { deleteSharedFile, findUrl, readSharedFile, type SharedItem } from '../native/share'
import { applyManual } from '../analysis/sections'
import { oldStructure } from '../analysis/flow'
import {
  BEAT_ID,
  addTake as addTakeTo,
  emptyRecording,
  isAudible,
  newTrack,
  resolveClips,
  setTakeUsed,
  tracksOf,
  type VocalOpts,
} from '../recording/takes'
import {
  getStorage,
  newId,
  type AnalysisOverrides,
  type BeatAnalysis,
  type BeatInfo,
  type Lyrics,
  type MixSettings,
  type Project,
  type Recording,
  type Take,
  type VocalLane,
  type VocalRole,
  type VocalTrack,
  type ProjectSummary,
  type StorageBackend,
} from '../storage'

export const DEFAULT_NAME = 'Neues Projekt'
const HISTORY_MAX = 40

interface Snapshot {
  label: string
  recording?: Recording
  analysis?: BeatAnalysis
  mix?: MixSettings
}

interface History {
  /** Projekt-ID|Beat-Datei, für die der Verlauf gilt */
  key: string
  past: Snapshot[]
  future: Snapshot[]
  /** letzter bekannter Stand der Aufnahme (zum Aufräumen beim Wechsel) */
  last?: Recording
  /** Take-Dateien aus verworfenen Einträgen (evtl. löschen) */
  dropped: Set<string>
}
const LAST_PROJECT = 'lastProjectId'

export interface ImportState {
  stage: 'download' | 'decode' | 'save' | 'error'
  percent?: number
  etaSeconds?: number
  message: string
}

export interface AnalysisState {
  stage: 'running' | 'error'
  percent?: number
  message: string
}

/** Vocal-Trennung: Fortschritt / Fehler */
export interface SepState {
  stage: 'download' | 'unpack' | 'model' | 'run' | 'save' | 'error'
  percent: number | null
  message: string
}

export interface LoadedAudio {
  buffer: AudioBuffer
  peaks: Float32Array
}

function nameFromFile(name: string) {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || DEFAULT_NAME
}

/** Tonleiter fürs Autotune: aus der Beat-Analyse, sonst alle 12 Töne */
export function scaleOf(p: Project | null | undefined): Scale {
  const a = p?.analysis
  if (a && p?.beat && a.fileId === p.beat.fileId) return { tonic: a.key.tonic, mode: a.key.mode }
  return { tonic: 0, mode: 'chromatic' }
}

const tuneKey = (fileId: string, mode: string, sc: Scale) => `${fileId}|${mode}|${sc.tonic}|${sc.mode}`

function newProject(name = DEFAULT_NAME): Project {
  const now = Date.now()
  return { id: newId(), name, createdAt: now, updatedAt: now, version: 1 }
}

/** Zentrale App-Logik: Speicher, aktuelles Projekt, Beat-Audio, Import. */
export function useStudio() {
  const [storage, setStorage] = useState<StorageBackend | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [audio, setAudio] = useState<LoadedAudio | null>(null)
  const [importState, setImportState] = useState<ImportState | null>(null)
  const [analysisState, setAnalysisState] = useState<AnalysisState | null>(null)
  const audioRef = useRef<LoadedAudio | null>(null)
  audioRef.current = audio
  const analysisRun = useRef(0)
  const analyzeRef = useRef<() => void>(() => {})
  const [, rerender] = useReducer((x: number) => x + 1, 0)
  const playerRef = useRef<BeatPlayer>(null as unknown as BeatPlayer)
  if (!playerRef.current) playerRef.current = new BeatPlayer()
  const player = playerRef.current
  player.onStateChange = rerender
  const projectRef = useRef(project)
  projectRef.current = project
  const storageRef = useRef(storage)
  storageRef.current = storage
  /** Verzögertes Speichern (Text-Editor): Timer + ob noch etwas offen ist */
  const saveTimer = useRef(0)
  /** Dekodierte Takes (fileId → Audio), nur für das offene Projekt */
  const takeBuffers = useRef(new Map<string, AudioBuffer>())
  const takeFailed = useRef(new Set<string>())
  const takeLoading = useRef(new Map<string, Promise<AudioBuffer | null>>())
  const vocalOpts = useRef<VocalOpts>({})
  /** Autotune-Ergebnisse (fileId|Modus|Tonart → Audio) */
  const tunedBuffers = useRef(new Map<string, AudioBuffer>())
  const tuning = useRef(new Map<string, Promise<AudioBuffer | null>>())
  const tuneFailed = useRef(new Set<string>())
  /** Wie viele Takes gerade fürs Autotune berechnet werden */
  const [autotuneBusy, setAutotuneBusy] = useState(0)
  /** Instrumental (Vocal-Trennung) des aktuellen Beats, falls vorhanden */
  const [instBuffer, setInstBuffer] = useState<AudioBuffer | null>(null)
  const instRef = useRef<AudioBuffer | null>(null)
  const [sepState, setSepState] = useState<SepState | null>(null)
  /** Übe-Tempo (1 = original) */
  const [tempo, setTempoState] = useState<{ rate: number; busy: boolean }>({ rate: 1, busy: false })
  const tempoRun = useRef(0)
  /** Läuft gerade eine Aufnahme? Dann sind Moduswechsel gesperrt. */
  const [recBusy, setRecBusy] = useState(false)

  /** Offene Änderungen sofort speichern (vor Projektwechsel, App im Hintergrund). */
  const flushPending = useCallback(async () => {
    if (!saveTimer.current) return
    window.clearTimeout(saveTimer.current)
    saveTimer.current = 0
    const s = storageRef.current
    const p = projectRef.current
    if (s && p) await s.saveProject(p)
  }, [])

  // Wenn die App in den Hintergrund geht, sofort speichern
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushPending()
    }
    const onPageHide = () => void flushPending()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [flushPending])

  const refreshList = useCallback(async (s: StorageBackend) => {
    setProjects(await s.listProjects())
  }, [])

  const loadBeatAudio = useCallback(
    async (s: StorageBackend, p: Project) => {
      setAudio(null)
      audioRef.current = null
      instRef.current = null
      setInstBuffer(null)
      analysisRun.current++
      setAnalysisState(null)
      player.dispose()
      if (!p.beat) return
      const blob = await s.getFile(p.beat.fileId)
      if (!blob) throw new Error('Beat-Datei fehlt im Speicher.')
      const buffer = await decodeAudio(blob)
      const peaks = computePeaks(buffer)
      player.load(buffer, { start: p.beat.trimStart, end: p.beat.trimEnd })
      audioRef.current = { buffer, peaks }
      setAudio(audioRef.current)
      instRef.current = null
      setInstBuffer(null)
      const inst = p.instrumental
      if (inst && inst.sourceFileId === p.beat.fileId) {
        try {
          const ib = await s.getFile(inst.fileId)
          if (ib) {
            const decoded = await decodeAudio(ib)
            if (audioRef.current?.buffer !== buffer) return
            instRef.current = decoded
            setInstBuffer(decoded)
            if (inst.on) player.swapBuffer(decoded)
          }
        } catch {
          /* Instrumental fehlt → Original spielen */
        }
      }
    },
    [player],
  )

  const openProject = useCallback(
    async (id: string) => {
      await flushPending()
      const s = storage ?? (await getStorage())
      const p = await s.getProject(id)
      if (!p) return
      setProject(p)
      await s.setSetting(LAST_PROJECT, id)
      try {
        await loadBeatAudio(s, p)
      } catch (e) {
        setImportState({ stage: 'error', message: (e as Error).message })
      }
    },
    [storage, loadBeatAudio, flushPending],
  )

  // Start
  useEffect(() => {
    ;(async () => {
      try {
        const s = await getStorage()
        setStorage(s)
        const list = await s.listProjects()
        setProjects(list)
        const last = await s.getSetting<string>(LAST_PROJECT)
        const id = list.find((x) => x.id === last)?.id ?? list[0]?.id
        if (id) {
          const p = await s.getProject(id)
          if (p) {
            setProject(p)
            await loadBeatAudio(s, p).catch((e) => setImportState({ stage: 'error', message: e.message }))
          }
        }
      } catch (e) {
        setFatal(`Speicher konnte nicht geöffnet werden: ${(e as Error).message}`)
      }
    })()
  }, [loadBeatAudio])

  const save = useCallback(
    async (p: Project) => {
      if (!storage) return
      await storage.saveProject(p)
      await refreshList(storage)
    },
    [storage, refreshList],
  )

  /** Projekt ändern; `persist=false` für schnelle Zwischenstände (z.B. beim Ziehen). */
  const updateProject = useCallback(
    (fn: (p: Project) => Project, persist = true) => {
      const cur = projectRef.current
      if (!cur) return
      const next = { ...fn(cur), updatedAt: Date.now() }
      projectRef.current = next
      setProject(next)
      if (persist) void save(next)
    },
    [save],
  )

  // ---- Rückgängig / Wiederholen
  // Vor wichtigen Änderungen (Take löschen/verschieben/teilen, Spur löschen, Abschnitte …) wird der
  // Stand von Aufnahme, Analyse und Mix gemerkt. Gilt nur für das offene Projekt und den aktuellen Beat.
  // Gelöschte Take-Dateien werden erst endgültig gelöscht, wenn der Verlauf verworfen wird.
  const hist = useRef<History>({ key: '', past: [], future: [], last: undefined, dropped: new Set() })
  const [, bumpHist] = useReducer((x: number) => x + 1, 0)

  /** Dateien löschen, die nur noch im verworfenen Verlauf vorkamen */
  const purgeHistoryFiles = useCallback(async (old: History, keepAlso?: Recording) => {
    const s = storageRef.current
    if (!s) return
    const cand = new Set(old.dropped)
    for (const snap of [...old.past, ...old.future]) for (const t of snap.recording?.takes ?? []) cand.add(t.fileId)
    const keep = new Set<string>()
    for (const t of old.last?.takes ?? []) keep.add(t.fileId)
    for (const t of keepAlso?.takes ?? []) keep.add(t.fileId)
    for (const f of cand) {
      if (keep.has(f)) continue
      takeBuffers.current.delete(f)
      await s.deleteFile(f).catch(() => {})
    }
  }, [])

  const histKey = project ? `${project.id}|${project.beat?.fileId ?? ''}` : ''
  useEffect(() => {
    const h = hist.current
    const cur = projectRef.current
    if (h.key === histKey) {
      h.last = cur?.recording
      return
    }
    const sameProject = !!cur && h.key.startsWith(`${cur.id}|`)
    hist.current = { key: histKey, past: [], future: [], last: cur?.recording, dropped: new Set() }
    bumpHist()
    if (h.past.length || h.future.length || h.dropped.size) void purgeHistoryFiles(h, sameProject ? cur?.recording : undefined)
  }, [histKey, project, purgeHistoryFiles])

  const snapOf = (p: Project, label: string): Snapshot => ({ label, recording: p.recording, analysis: p.analysis, mix: p.mix })

  /** Stand merken, bevor etwas Wichtiges geändert wird */
  const checkpoint = useCallback((label: string) => {
    const p = projectRef.current
    if (!p) return
    const h = hist.current
    h.past.push(snapOf(p, label))
    if (h.past.length > HISTORY_MAX) {
      const gone = h.past.shift()
      for (const t of gone?.recording?.takes ?? []) h.dropped.add(t.fileId)
    }
    for (const f of h.future) for (const t of f.recording?.takes ?? []) h.dropped.add(t.fileId)
    h.future = []
    bumpHist()
  }, [])

  const applySnapshot = useCallback(
    (snap: Snapshot) =>
      updateProject((x) => ({
        ...x,
        recording: snap.recording,
        // Analyse nur, wenn sie zum selben Beat gehört
        analysis: snap.analysis && snap.analysis.fileId === x.beat?.fileId ? snap.analysis : x.analysis,
        mix: snap.mix,
      })),
    [updateProject],
  )

  /** Letzte Änderung zurücknehmen; liefert, was zurückgenommen wurde */
  const undo = useCallback((): string | null => {
    const p = projectRef.current
    const h = hist.current
    if (!p || !h.past.length) return null
    const snap = h.past.pop()!
    h.future.push(snapOf(p, snap.label))
    applySnapshot(snap)
    bumpHist()
    return snap.label
  }, [applySnapshot])

  const redo = useCallback((): string | null => {
    const p = projectRef.current
    const h = hist.current
    if (!p || !h.future.length) return null
    const snap = h.future.pop()!
    h.past.push(snapOf(p, snap.label))
    applySnapshot(snap)
    bumpHist()
    return snap.label
  }, [applySnapshot])

  const canUndo = hist.current.key === histKey && hist.current.past.length > 0 ? hist.current.past[hist.current.past.length - 1].label : null
  const canRedo = hist.current.key === histKey && hist.current.future.length > 0 ? hist.current.future[hist.current.future.length - 1].label : null

  const createProject = useCallback(
    async (name?: string) => {
      if (!storage) return null
      await flushPending()
      const p = newProject(name)
      await storage.saveProject(p)
      await storage.setSetting(LAST_PROJECT, p.id)
      player.dispose()
      setAudio(null)
      audioRef.current = null
      analysisRun.current++
      setAnalysisState(null)
      setProject(p)
      projectRef.current = p
      await refreshList(storage)
      return p
    },
    [storage, player, refreshList, flushPending],
  )

  const deleteProject = useCallback(
    async (id: string) => {
      if (!storage) return
      if (projectRef.current?.id === id) {
        // offenes Speichern verwerfen, sonst käme das gelöschte Projekt zurück
        window.clearTimeout(saveTimer.current)
        saveTimer.current = 0
      }
      await storage.deleteProject(id)
      const list = await storage.listProjects()
      setProjects(list)
      if (projectRef.current?.id === id) {
        player.dispose()
        setAudio(null)
        setProject(null)
        projectRef.current = null
        if (list[0]) await openProject(list[0].id)
      }
    },
    [storage, player, openProject],
  )

  const renameProject = useCallback(
    async (id: string, name: string) => {
      if (!storage) return
      const clean = name.trim().slice(0, 60) || DEFAULT_NAME
      if (projectRef.current?.id === id) {
        updateProject((p) => ({ ...p, name: clean }))
      } else {
        const p = await storage.getProject(id)
        if (p) await save({ ...p, name: clean, updatedAt: Date.now() })
      }
    },
    [storage, updateProject, save],
  )

  /** Neuen Beat ins aktuelle Projekt setzen (alter Beat wird ersetzt). */
  const attachBeat = useCallback(
    async (s: StorageBackend, p: Project, beat: BeatInfo, buffer: AudioBuffer, title: string) => {
      const old = p.beat?.fileId
      const oldInst = p.instrumental?.fileId
      const next: Project = {
        ...p,
        name: p.name === DEFAULT_NAME ? nameFromFile(title) : p.name,
        beat,
        analysis: undefined,
        instrumental: undefined,
        updatedAt: Date.now(),
      }
      await s.saveProject(next)
      if (old && old !== beat.fileId) await s.deleteFile(old)
      if (oldInst) await s.deleteFile(oldInst)
      instRef.current = null
      setInstBuffer(null)
      projectRef.current = next
      setProject(next)
      player.load(buffer, { start: 0, end: buffer.duration })
      const loaded = { buffer, peaks: computePeaks(buffer) }
      audioRef.current = loaded
      setAudio(loaded)
      await refreshList(s)
    },
    [player, refreshList],
  )

  const ensureProject = useCallback(async () => projectRef.current ?? (await createProject()), [createProject])

  const importFile = useCallback(
    async (file: File) => {
      if (!storage) return
      try {
        setImportState({ stage: 'decode', message: 'Datei wird gelesen …' })
        const buffer = await decodeAudio(file)
        const p = await ensureProject()
        if (!p) return
        setImportState({ stage: 'save', message: 'Wird gespeichert …' })
        const stored = await storage.putFile(
          { id: newId(), projectId: p.id, kind: 'beat', name: file.name, mime: file.type || 'audio/mpeg' },
          file,
        )
        await attachBeat(
          storage,
          p,
          {
            fileId: stored.id,
            fileName: file.name,
            mime: stored.mime,
            duration: buffer.duration,
            source: 'upload',
            trimStart: 0,
            trimEnd: buffer.duration,
          },
          buffer,
          file.name,
        )
        setImportState(null)
        analyzeRef.current()
      } catch (e) {
        setImportState({ stage: 'error', message: (e as Error).message })
      }
    },
    [storage, ensureProject, attachBeat],
  )

  const importLink = useCallback(
    async (url: string) => {
      if (!storage) return
      if (!linkImportAvailable() || !storage.adoptNativeFile) {
        setImportState({
          stage: 'error',
          message: 'Link-Import läuft direkt auf dem Handy und geht nur in der Android-App. Im Browser bitte eine Datei laden.',
        })
        return
      }
      try {
        const p = await ensureProject()
        if (!p) return
        const id = newId()
        setImportState({ stage: 'download', percent: 0, message: 'Verbinde …' })
        const res = await downloadLink(url, id, (pr: LinkProgress) => {
          const msg =
            pr.stage === 'init'
              ? 'Download-Engine startet …'
              : pr.stage === 'update'
                ? 'Download-Engine wird aktualisiert …'
                : pr.stage === 'info'
                  ? 'Video wird gesucht …'
                  : pr.stage === 'convert'
                    ? 'Audio wird umgewandelt …'
                    : 'Audio wird geladen …'
          setImportState({ stage: 'download', percent: pr.percent, etaSeconds: pr.etaSeconds, message: msg })
        })
        setImportState({ stage: 'decode', message: 'Audio wird gelesen …' })
        const ext = res.path.split('.').pop() ?? 'm4a'
        const stored = await storage.adoptNativeFile(
          { id, projectId: p.id, kind: 'beat', name: `${res.title}.${ext}`, mime: res.mime, size: res.size },
          res.path,
        )
        const blob = await storage.getFile(stored.id)
        if (!blob) throw new Error('Heruntergeladene Datei nicht gefunden.')
        const buffer = await decodeAudio(blob)
        await attachBeat(
          storage,
          p,
          {
            fileId: stored.id,
            fileName: stored.name,
            mime: stored.mime,
            duration: buffer.duration,
            source: 'link',
            sourceUrl: url.trim(),
            trimStart: 0,
            trimEnd: buffer.duration,
          },
          buffer,
          res.title,
        )
        setImportState(null)
        analyzeRef.current()
      } catch (e) {
        setImportState({ stage: 'error', message: (e as Error).message || 'Download fehlgeschlagen.' })
      }
    },
    [storage, ensureProject, attachBeat],
  )

  // ---- Übe-Tempo (Phase 6)

  /** Audio, das gerade als Beat spielt (Original oder Instrumental) */
  const currentBeatBuffer = useCallback((): AudioBuffer | null => {
    const p = projectRef.current
    const a = audioRef.current
    if (!a) return null
    return p?.instrumental?.on && instRef.current ? instRef.current : a.buffer
  }, [])

  /** Tempo zum Üben (0,7…1,2). Der Beat wird ohne Tonhöhenänderung gestreckt; Takes sind dann stumm. */
  const setTempo = useCallback(
    async (rate: number) => {
      const run = ++tempoRun.current
      const p = projectRef.current
      const buf = currentBeatBuffer()
      rate = Math.round(rate * 100) / 100
      if (Math.abs(rate - 1) < 0.001 || !buf || !p?.beat) {
        if (player.rate !== 1) player.setTempo(1, null)
        setTempoState({ rate: 1, busy: false })
        return
      }
      setTempoState({ rate, busy: true })
      try {
        const r = await stretchBuffer(audioContext(), buf, p.beat.trimStart, p.beat.trimEnd, rate)
        if (run !== tempoRun.current) return
        player.setTempo(rate, r.buffer, r.origin)
        setTempoState({ rate, busy: false })
      } catch {
        if (run !== tempoRun.current) return
        player.setTempo(1, null)
        setTempoState({ rate: 1, busy: false })
      }
    },
    [player, currentBeatBuffer],
  )

  // ---- Vocal-Trennung (Phase 6)

  /** Stimme aus dem Beat entfernen → Instrumental speichern und gleich abspielen */
  const removeVocals = useCallback(async () => {
    const s = storageRef.current
    const p = projectRef.current
    const a = audioRef.current
    if (!s || !p?.beat || !a) return
    const beatId = p.beat.fileId
    try {
      if (!(await modelInstalled())) {
        setSepState({ stage: 'download', percent: 0, message: 'Modell wird geladen …' })
        await downloadModel((stage, pc) =>
          setSepState({
            stage,
            percent: pc < 0 ? null : pc,
            message: stage === 'download' ? 'Modell wird geladen …' : 'Modell wird entpackt …',
          }),
        )
      }
      setSepState({ stage: 'model', percent: null, message: 'Modell startet …' })
      await prepareModels(readModels)
      player.pause()
      setSepState({ stage: 'run', percent: 0, message: 'Stimme wird entfernt …' })
      const r = await separateBuffer(a.buffer, (pc) => setSepState({ stage: 'run', percent: pc * 100, message: 'Stimme wird entfernt …' }))
      setSepState({ stage: 'save', percent: null, message: 'Wird gespeichert …' })
      const wav = encodeWavChannels(r.channels, r.sampleRate, 16)
      const decoded = audioContext().createBuffer(2, r.channels[0].length, r.sampleRate)
      decoded.getChannelData(0).set(r.channels[0])
      decoded.getChannelData(1).set(r.channels[1])
      const cur = projectRef.current
      if (!cur || cur.id !== p.id || cur.beat?.fileId !== beatId) throw new Error('Projekt wurde gewechselt.')
      const base = p.beat.fileName.replace(/\.[a-z0-9]{1,5}$/i, '')
      const stored = await s.putFile(
        { id: newId(), projectId: p.id, kind: 'beat', name: `${base} (instrumental).wav`, mime: 'audio/wav' },
        new Blob([wav as BlobPart], { type: 'audio/wav' }),
      )
      const oldInst = cur.instrumental?.fileId
      tempoRun.current++
      setTempoState({ rate: 1, busy: false })
      instRef.current = decoded
      setInstBuffer(decoded)
      updateProject((x) => ({ ...x, instrumental: { fileId: stored.id, sourceFileId: beatId, createdAt: Date.now(), on: true } }))
      if (oldInst) await s.deleteFile(oldInst)
      player.swapBuffer(decoded)
      setSepState(null)
    } catch (e) {
      setSepState({ stage: 'error', percent: null, message: `Fehler: ${(e as Error).message}` })
    }
  }, [player, updateProject])

  /** Zwischen Original und Instrumental umschalten */
  const setInstrumentalOn = useCallback(
    (on: boolean) => {
      const a = audioRef.current
      const ib = instRef.current
      if (!a || (on && !ib)) return
      tempoRun.current++
      setTempoState({ rate: 1, busy: false })
      updateProject((p) => (p.instrumental ? { ...p, instrumental: { ...p.instrumental, on } } : p))
      player.swapBuffer(on && ib ? ib : a.buffer)
    },
    [player, updateProject],
  )

  const deleteInstrumental = useCallback(async () => {
    const p = projectRef.current
    const a = audioRef.current
    if (!p?.instrumental) return
    const id = p.instrumental.fileId
    tempoRun.current++
    setTempoState({ rate: 1, busy: false })
    updateProject((x) => ({ ...x, instrumental: undefined }))
    instRef.current = null
    setInstBuffer(null)
    if (a) player.swapBuffer(a.buffer)
    await storageRef.current?.deleteFile(id)
  }, [player, updateProject])

  /** Projekt-Sicherung (ZIP) laden: legt ein neues Projekt an und öffnet es */
  const restoreProject = useCallback(
    async (file: Blob, onProgress?: (f: number) => void) => {
      const s = storageRef.current
      if (!s) throw new Error('Speicher nicht bereit.')
      await flushPending()
      const p = await restoreBackup(s, file, onProgress)
      await refreshList(s)
      await openProject(p.id)
      return p
    },
    [flushPending, refreshList, openProject],
  )

  /**
   * Geteilter Inhalt aus einer anderen App (Android „Teilen“). Ist im offenen Projekt schon etwas drin,
   * wird ein neues Projekt angelegt. Liefert den passenden Modus zum Anzeigen.
   */
  const handleShared = useCallback(
    async (item: SharedItem): Promise<'beat' | 'text' | null> => {
      const s = storageRef.current
      if (!s) return null
      const cur = projectRef.current
      const hasContent = (p: Project | null) =>
        !!p && (!!p.beat || !!p.recording?.takes.length || Object.keys(p.lyrics?.bars ?? {}).length > 0 || !!p.lyrics?.hook.length)
      const fresh = async (name?: string) => (hasContent(cur) || !cur ? await createProject(name) : cur)
      if (item.kind === 'text') {
        const url = findUrl(item.text)
        if (url) {
          const p = await fresh()
          if (!p) return null
          void importLink(url)
          return 'beat'
        }
        // Text ohne Link = Songtext: jede Zeile ein Takt
        const lines = item.text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
        if (!lines.length) return null
        const p = await fresh(item.subject?.slice(0, 60) || undefined)
        if (!p) return null
        let l = emptyLyrics()
        lines.forEach((line, i) => (l = setText(l, { t: 'bar', bar: i + 1 }, line)))
        updateProject((x) => ({ ...x, lyrics: l }))
        return 'text'
      }
      if (item.error || !item.path) {
        setImportState({ stage: 'error', message: item.error ?? 'Geteilte Datei fehlt.' })
        return 'beat'
      }
      const name = item.name ?? 'geteilt'
      const mime = item.mime ?? 'application/octet-stream'
      try {
        const blob = await readSharedFile(item.path, mime)
        if (/\.zip$/i.test(name) || mime.includes('zip')) {
          await restoreProject(blob)
          return 'beat'
        }
        const p = await fresh()
        if (!p) return null
        await importFile(new File([blob], name, { type: mime.startsWith('audio/') ? mime : '' }))
        return 'beat'
      } catch (e) {
        setImportState({ stage: 'error', message: (e as Error).message })
        return 'beat'
      } finally {
        await deleteSharedFile(item.path)
      }
    },
    [createProject, importLink, importFile, restoreProject, updateProject],
  )

  /** Offenes Projekt neu aus dem Speicher lesen (nach dem Aufräumen) */
  const reloadProject = useCallback(async () => {
    const s = storageRef.current
    const cur = projectRef.current
    if (!s) return
    await refreshList(s)
    if (!cur) return
    const p = await s.getProject(cur.id)
    if (p) {
      // Aufräumen kann Take-Dateien gelöscht haben: alter Verlauf passt nicht mehr
      hist.current = { ...hist.current, past: [], future: [], dropped: new Set() }
      bumpHist()
      projectRef.current = p
      setProject(p)
    }
  }, [refreshList])

  const setTrim = useCallback(
    (start: number, end: number, persist: boolean) => {
      const dur = audio?.buffer.duration ?? 0
      const s = Math.max(0, Math.min(start, dur))
      const e = Math.max(s + 0.5, Math.min(end, dur))
      player.setRange(s, e)
      updateProject((p) => (p.beat ? { ...p, beat: { ...p.beat, trimStart: s, trimEnd: e } } : p), persist)
    },
    [audio, player, updateProject],
  )

  /**
   * Beat analysieren (Zuschnitt). `overrides` = Korrekturen des Nutzers; `reuse` nutzt die
   * schon berechneten Merkmale (schnell), wenn sich am Zuschnitt nichts geändert hat.
   */
  const analyze = useCallback(
    async (overrides: AnalysisOverrides = {}, reuse = false) => {
      const p = projectRef.current
      const a = audioRef.current
      if (!p?.beat || !a) return
      const run = ++analysisRun.current
      const job = { fileId: p.beat.fileId, trimStart: p.beat.trimStart, trimEnd: p.beat.trimEnd }
      if (!reuse) setAnalysisState({ stage: 'running', percent: 0, message: 'Beat wird analysiert …' })
      try {
        const result = await analyzeBeat(a.buffer, job, overrides, (pr) => {
          if (run === analysisRun.current)
            setAnalysisState({ stage: 'running', percent: pr * 100, message: 'Beat wird analysiert …' })
        }, reuse)
        if (run !== analysisRun.current) return
        // Projekt könnte inzwischen gewechselt sein
        if (projectRef.current?.id !== p.id || projectRef.current.beat?.fileId !== job.fileId) return
        // selbst eingeteilte Abschnitte bleiben (an derselben Stelle im Beat)
        updateProject((cur) => {
          const prev = cur.analysis?.fileId === job.fileId ? cur.analysis.manualSections : undefined
          return { ...cur, analysis: applyManual(result, prev) }
        })
        setAnalysisState(null)
      } catch (e) {
        if (run === analysisRun.current) setAnalysisState({ stage: 'error', message: (e as Error).message })
      }
    },
    [updateProject],
  )

  analyzeRef.current = () => void analyze()

  /** Korrektur anwenden (½×/2×, Takt 1 verschieben, Taktart) und neu auswerten. */
  const correctAnalysis = useCallback(
    (fn: (o: AnalysisOverrides, bpb: 3 | 4) => AnalysisOverrides) => {
      const a = projectRef.current?.analysis
      if (!a) return
      checkpoint('Korrektur')
      void analyze(fn(a.overrides ?? {}, a.beatsPerBar), true)
    },
    [analyze, checkpoint],
  )

  /** Abschnitte selbst einteilen (null = zurück zur automatischen Erkennung) */
  const setAnalysis = useCallback(
    (fn: (a: BeatAnalysis) => BeatAnalysis) => {
      checkpoint('Abschnitte geändert')
      updateProject((p) => (p.analysis ? { ...p, analysis: fn(p.analysis) } : p))
    },
    [updateProject, checkpoint],
  )

  const resetSections = useCallback(() => {
    const a = projectRef.current?.analysis
    if (!a) return
    checkpoint('Abschnitte automatisch')
    // Einteilung vergessen und automatisch neu auswerten (schnell, Merkmale sind im Zwischenspeicher)
    updateProject((p) => (p.analysis ? { ...p, analysis: { ...p.analysis, manualSections: undefined } } : p))
    void analyze(a.overrides ?? {}, true)
  }, [updateProject, analyze, checkpoint])

  const commitProject = useCallback(() => {
    if (projectRef.current) void save(projectRef.current)
  }, [save])

  /**
   * Songtext ändern. Wird sofort angezeigt und kurz nach dem letzten Tastendruck
   * gespeichert (nicht bei jedem Buchstaben in die Datenbank).
   */
  /** Kurz nach der letzten Änderung speichern (nicht bei jedem Tastendruck/Reglerschritt) */
  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = 0
      if (projectRef.current) void save(projectRef.current)
    }, 800)
  }, [save])

  const updateLyrics = useCallback(
    (fn: (l: Lyrics) => Lyrics) => {
      updateProject((p) => ({ ...p, lyrics: fn(p.lyrics ?? emptyLyrics()) }), false)
      scheduleSave()
    },
    [updateProject, scheduleSave],
  )

  /** Mix-Regler ändern (wirkt sofort, wird kurz danach gespeichert) */
  const updateMix = useCallback(
    (fn: (m: MixSettings) => MixSettings) => {
      updateProject((p) => ({ ...p, mix: fn(normalizeMix(p.mix)) }), false)
      scheduleSave()
    },
    [updateProject, scheduleSave],
  )

  // ---- Takes (Phase 4)

  /** Take-Audio laden (einmal, dann aus dem Zwischenspeicher). */
  const loadTake = useCallback((fileId: string): Promise<AudioBuffer | null> => {
    const have = takeBuffers.current.get(fileId)
    if (have) return Promise.resolve(have)
    const s = storageRef.current
    if (!s || takeFailed.current.has(fileId)) return Promise.resolve(null)
    let p = takeLoading.current.get(fileId)
    if (!p) {
      p = (async () => {
        try {
          const blob = await s.getFile(fileId)
          if (!blob) throw new Error('fehlt')
          const buf = await decodeAudio(blob)
          takeBuffers.current.set(fileId, buf)
          return buf
        } catch {
          takeFailed.current.add(fileId)
          return null
        } finally {
          takeLoading.current.delete(fileId)
        }
      })()
      takeLoading.current.set(fileId, p)
    }
    return p
  }, [])

  /** Autotune-Fassung eines Takes (einmal im Hintergrund berechnen, dann aus dem Zwischenspeicher) */
  const tunedFor = useCallback(
    (fileId: string, raw: AudioBuffer, mode: 'soft' | 'hard', sc: Scale): Promise<AudioBuffer | null> => {
      const key = tuneKey(fileId, mode, sc)
      const have = tunedBuffers.current.get(key)
      if (have) return Promise.resolve(have)
      if (tuneFailed.current.has(key)) return Promise.resolve(null)
      let p = tuning.current.get(key)
      if (!p) {
        setAutotuneBusy((n) => n + 1)
        p = autotuneSamples(raw.getChannelData(0), raw.sampleRate, sc, mode)
          .then((samples) => {
            const b = audioContext().createBuffer(1, Math.max(1, samples.length), raw.sampleRate)
            b.getChannelData(0).set(samples)
            tunedBuffers.current.set(key, b)
            return b
          })
          .catch(() => {
            tuneFailed.current.add(key)
            return null
          })
          .finally(() => {
            tuning.current.delete(key)
            setAutotuneBusy((n) => n - 1)
          })
        tuning.current.set(key, p)
      }
      return p
    },
    [],
  )

  /** Hörbare Takes an den Player geben; fehlendes Audio (oder Autotune) nachladen und dann nochmal. */
  const refreshVocals = useCallback(() => {
    const p = projectRef.current
    const rec = p?.recording
    const clips = rec ? resolveClips(rec, vocalOpts.current) : []
    const mix = normalizeMix(p?.mix)
    const tracks = tracksOf(rec)
    const trackFor = (id: string) => tracks.find((t) => t.id === id) ?? { id, role: 'main' as const }
    const sc = scaleOf(p)
    const ready: VocalClip[] = []
    const missing: Promise<unknown>[] = []
    for (const c of clips) {
      const raw = takeBuffers.current.get(c.fileId)
      if (!raw) {
        if (!takeFailed.current.has(c.fileId)) missing.push(loadTake(c.fileId))
        continue
      }
      let buffer = raw
      const mode = laneMix(mix, trackFor(c.lane)).fx.autotune
      if (mode !== 'off') {
        const tuned = tunedBuffers.current.get(tuneKey(c.fileId, mode, sc))
        if (tuned) buffer = tuned
        else if (!tuneFailed.current.has(tuneKey(c.fileId, mode, sc))) missing.push(tunedFor(c.fileId, raw, mode, sc))
      }
      ready.push({ buffer, start: c.start, from: c.from, to: c.to, lane: c.lane, gain: takeGain(c.peak), fade: { in: c.in, out: c.out, fadeIn: c.fadeIn, fadeOut: c.fadeOut } })
    }
    player.setVocals(ready)
    if (missing.length) {
      const pid = p?.id
      void Promise.all(missing).then(() => {
        if (projectRef.current?.id === pid) refreshVocals()
      })
    }
  }, [player, loadTake, tunedFor])

  /** Alle hörbaren Takes fertig geladen (inkl. Autotune) – für den Export. `lanes` = nur diese Spuren (auch wenn stumm). */
  const collectClips = useCallback(
    async (lanes?: VocalLane[]): Promise<VocalClip[]> => {
      const p = projectRef.current
      const rec = p?.recording
      if (!rec) return []
      const mix = normalizeMix(p.mix)
      const sc = scaleOf(p)
      const out: VocalClip[] = []
      const tracks = tracksOf(rec)
      for (const c of resolveClips(rec, {}, !!lanes)) {
        if (lanes && !lanes.includes(c.lane)) continue
        const raw = await loadTake(c.fileId)
        if (!raw) continue
        const mode = laneMix(mix, tracks.find((t) => t.id === c.lane) ?? { id: c.lane, role: 'main' }).fx.autotune
        const buffer = mode === 'off' ? raw : ((await tunedFor(c.fileId, raw, mode, sc)) ?? raw)
        out.push({ buffer, start: c.start, from: c.from, to: c.to, lane: c.lane, gain: takeGain(c.peak), fade: { in: c.in, out: c.out, fadeIn: c.fadeIn, fadeOut: c.fadeOut } })
      }
      return out
    },
    [loadTake, tunedFor],
  )

  // Neues Projekt: Zwischenspeicher leeren
  const projectId = project?.id
  useEffect(() => {
    takeBuffers.current.clear()
    takeFailed.current.clear()
    tunedBuffers.current.clear()
    tuneFailed.current.clear()
    vocalOpts.current = {}
  }, [projectId])

  // Analyse aus einer älteren App-Version: Abschnitte einmal mit der neuen Erkennung bestimmen
  // (Tempo, Takt 1 und Korrekturen bleiben gleich; selbst eingeteilte Abschnitte werden nie angefasst)
  const upgrade = !!audio && !!project?.analysis && oldStructure(project.analysis, project.beat)
  useEffect(() => {
    if (upgrade) void analyze(projectRef.current?.analysis?.overrides ?? {})
  }, [upgrade, analyze])

  // Neuer Beat / anderer Zuschnitt / Projektwechsel: Übe-Tempo zurück auf 100 %
  const trimKey = `${project?.id}|${project?.beat?.fileId}|${project?.beat?.trimStart}|${project?.beat?.trimEnd}|${audio ? 1 : 0}`
  useEffect(() => {
    tempoRun.current++
    if (player.rate !== 1) player.setTempo(1, null)
    setTempoState((t) => (t.rate === 1 && !t.busy ? t : { rate: 1, busy: false }))
  }, [trimKey, player])

  // Mix-Einstellungen an die Wiedergabe (wirkt in allen Modi)
  const mixSettings = useMemo(() => normalizeMix(project?.mix), [project?.mix])
  const bpm = project?.analysis && project.beat && project.analysis.fileId === project.beat.fileId ? project.analysis.bpm : null
  const recording = project?.recording
  const tracks = useMemo(() => tracksOf(recording), [recording])
  useEffect(() => {
    player.setMix(mixSettings, bpm, tracks)
  }, [player, mixSettings, bpm, tracks])

  // Beat stumm/solo
  const beatAudible = isAudible(recording, BEAT_ID)
  useEffect(() => {
    player.setBeatAudible(beatAudible)
  }, [player, beatAudible])

  // Takes geändert (aufgenommen, gewählt, gelöscht, stumm) oder Autotune/Tonart: neu an den Player
  const sc = scaleOf(project)
  const tuneSig = `${tracks.map((t) => laneMix(mixSettings, t).fx.autotune).join('')}|${sc.tonic}${sc.mode}`
  useEffect(() => {
    refreshVocals()
  }, [recording, projectId, tuneSig, refreshVocals])

  /** Während der Aufnahme / beim Vorhören andere Spur-Auswahl hören. Wirkt sofort. */
  const setVocalOpts = useCallback(
    (opts: VocalOpts) => {
      vocalOpts.current = opts
      refreshVocals()
    },
    [refreshVocals],
  )

  const updateRecording = useCallback(
    (fn: (r: Recording) => Recording, persist = true) => {
      updateProject((p) => ({ ...p, recording: fn(p.recording ?? emptyRecording()) }), persist)
    },
    [updateProject],
  )

  /** Neuen Take speichern (Datei + Eintrag im Projekt, gleich ausgewählt). */
  const saveTake = useCallback(
    async (take: Omit<Take, 'fileId'>, wav: Blob, buffer: AudioBuffer) => {
      const s = storageRef.current
      const p = projectRef.current
      if (!s || !p) throw new Error('Kein Projekt offen.')
      const laneName = (tracksOf(p.recording).find((t) => t.id === take.lane)?.name ?? 'spur').toLowerCase().replace(/[^a-z0-9äöü]+/g, '-')
      const stored = await s.putFile(
        { id: newId(), projectId: p.id, kind: 'take', name: `${laneName}-take-${take.no}.wav`, mime: 'audio/wav' },
        wav,
      )
      takeBuffers.current.set(stored.id, buffer)
      // Projekt könnte inzwischen gewechselt sein (sollte während der Aufnahme nicht gehen)
      if (projectRef.current?.id !== p.id) return
      checkpoint('Aufnahme')
      updateRecording((r) => addTakeTo(r, { ...take, fileId: stored.id }))
    },
    [updateRecording, checkpoint],
  )

  const deleteTake = useCallback(
    async (id: string) => {
      const t = projectRef.current?.recording?.takes.find((x) => x.id === id)
      if (!t) return
      // Datei bleibt bis zum Verwerfen des Verlaufs (RÜCKGÄNGIG soll den Take zurückholen können)
      checkpoint('Take gelöscht')
      updateRecording((r) => ({ ...r, takes: r.takes.filter((x) => x.id !== id) }))
    },
    [updateRecording, checkpoint],
  )

  const chooseTake = useCallback(
    (id: string, used: boolean) => {
      checkpoint(used ? 'Take gewählt' : 'Take abgewählt')
      updateRecording((r) => setTakeUsed(r, id, used))
    },
    [updateRecording, checkpoint],
  )

  /** Take an Songzeit `at` in zwei Takes teilen (beide nutzen dieselbe Datei). Liefert die ID des rechten Teils. */
  const splitTake = useCallback(
    (id: string, at: number): string | null => {
      const t = projectRef.current?.recording?.takes.find((x) => x.id === id)
      if (!t || at <= t.in + 0.05 || at >= t.out - 0.05) return null
      checkpoint('Take geteilt')
      const k = Math.round((t.peaks.length * (at - t.in)) / (t.out - t.in))
      const left: Take = { ...t, out: at, peaks: t.peaks.slice(0, k), fadeOut: undefined }
      const right: Take = { ...t, id: newId(), in: at, peaks: t.peaks.slice(k), fadeIn: undefined }
      updateRecording((r) => ({ ...r, takes: r.takes.flatMap((x) => (x.id === id ? [left, right] : [x])) }))
      return right.id
    },
    [updateRecording, checkpoint],
  )

  /** Ein-/Ausblenden eines Takes (Sekunden, 0 = aus) */
  const setTakeFade = useCallback(
    (id: string, fade: { fadeIn?: number; fadeOut?: number }) => {
      checkpoint('Blende')
      updateRecording((r) => ({
        ...r,
        takes: r.takes.map((t) =>
          t.id === id
            ? {
                ...t,
                fadeIn: fade.fadeIn !== undefined ? fade.fadeIn || undefined : t.fadeIn,
                fadeOut: fade.fadeOut !== undefined ? fade.fadeOut || undefined : t.fadeOut,
              }
            : t,
        ),
      }))
    },
    [updateRecording, checkpoint],
  )

  /** Take zeitlich verschieben (wenn er zu früh/spät klingt). `persist=false` beim Ziehen. */
  const nudgeTake = useCallback(
    (id: string, seconds: number, persist = true) => {
      if (persist) checkpoint('Take verschoben')
      updateRecording(
        (r) => ({
          ...r,
          takes: r.takes.map((t) =>
            t.id === id ? { ...t, start: t.start + seconds, in: t.in + seconds, out: t.out + seconds } : t,
          ),
        }),
        persist,
      )
    },
    [updateRecording, checkpoint],
  )

  /** Spur (oder 'beat') stumm schalten */
  const setLaneMuted = useCallback(
    (lane: string, muted: boolean) =>
      updateRecording((r) => ({
        ...r,
        muted: muted ? [...r.muted.filter((l) => l !== lane), lane] : r.muted.filter((l) => l !== lane),
      })),
    [updateRecording],
  )

  /** Spur (oder 'beat') auf Solo: dann hört man nur Solo-Spuren */
  const setLaneSolo = useCallback(
    (lane: string, solo: boolean) =>
      updateRecording((r) => {
        const cur = r.solo ?? []
        return { ...r, solo: solo ? [...cur.filter((l) => l !== lane), lane] : cur.filter((l) => l !== lane) }
      }),
    [updateRecording],
  )

  /** Neue Gesangs-Spur anlegen (ans Ende) */
  const addTrack = useCallback(
    (role: VocalRole): VocalTrack | null => {
      const rec = projectRef.current?.recording ?? emptyRecording()
      const list = tracksOf(rec)
      const t = newTrack(list, role)
      checkpoint('Spur angelegt')
      updateRecording((r) => ({ ...r, tracks: [...tracksOf(r), t] }))
      return t
    },
    [updateRecording, checkpoint],
  )

  const renameTrack = useCallback(
    (id: string, name: string) => {
      const clean = name.trim().toUpperCase().slice(0, 16)
      if (!clean || tracksOf(projectRef.current?.recording).find((t) => t.id === id)?.name === clean) return
      checkpoint('Spur umbenannt')
      updateRecording((r) => ({ ...r, tracks: tracksOf(r).map((t) => (t.id === id ? { ...t, name: clean } : t)) }))
    },
    [updateRecording, checkpoint],
  )

  /** Spur mit allen Takes löschen */
  const deleteTrack = useCallback(
    async (id: string) => {
      const p = projectRef.current
      if (!p) return
      checkpoint('Spur gelöscht')
      updateProject((x) => {
        const r = x.recording ?? emptyRecording()
        const lanes = { ...(x.mix?.lanes ?? {}) }
        delete lanes[id]
        return {
          ...x,
          recording: {
            ...r,
            takes: r.takes.filter((t) => t.lane !== id),
            tracks: tracksOf(r).filter((t) => t.id !== id),
            muted: r.muted.filter((l) => l !== id),
            solo: (r.solo ?? []).filter((l) => l !== id),
          },
          mix: x.mix ? { ...x.mix, lanes } : x.mix,
        }
      })
      // Dateien bleiben bis zum Verwerfen des Verlaufs (RÜCKGÄNGIG)
    },
    [updateProject, checkpoint],
  )

  return {
    storage,
    fatal,
    project,
    projects,
    audio,
    player,
    importState,
    clearImportState: () => setImportState(null),
    analysisState,
    clearAnalysisState: () => setAnalysisState(null),
    analyze,
    correctAnalysis,
    setAnalysis,
    resetSections,
    openProject,
    createProject,
    deleteProject,
    renameProject,
    importFile,
    importLink,
    restoreProject,
    reloadProject,
    handleShared,
    setTrim,
    commitProject,
    updateLyrics,
    /** Audio, das als Beat spielt (Original oder Instrumental aus der Vocal-Trennung) */
    beatBuffer: (project?.instrumental?.on && instBuffer) || audio?.buffer || null,
    /** Gibt es ein Instrumental zum aktuellen Beat? */
    hasInstrumental: !!instBuffer && project?.instrumental?.sourceFileId === project?.beat?.fileId,
    sepState,
    clearSepState: () => setSepState(null),
    removeVocals,
    setInstrumentalOn,
    deleteInstrumental,
    tempo,
    setTempo,
    mix: mixSettings,
    updateMix,
    autotuneBusy,
    collectClips,
    updateProject,
    scheduleSave,
    flushPending,
    recBusy,
    setRecBusy,
    setVocalOpts,
    loadTake,
    saveTake,
    deleteTake,
    chooseTake,
    nudgeTake,
    setLaneMuted,
    setLaneSolo,
    splitTake,
    setTakeFade,
    checkpoint,
    undo,
    redo,
    canUndo,
    canRedo,
    tracks,
    addTrack,
    renameTrack,
    deleteTrack,
  }
}

export type Studio = ReturnType<typeof useStudio>
