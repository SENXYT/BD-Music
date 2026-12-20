import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { analyzeBeat } from '../analysis/client'
import { BeatPlayer, computePeaks, decodeAudio } from '../audio/engine'
import { downloadLink, linkImportAvailable, type LinkProgress } from '../import/linkImport'
import { emptyLyrics } from '../lyrics/layout'
import {
  getStorage,
  newId,
  type AnalysisOverrides,
  type BeatInfo,
  type Lyrics,
  type Project,
  type ProjectSummary,
  type StorageBackend,
} from '../storage'

export const DEFAULT_NAME = 'Neues Projekt'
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

export interface LoadedAudio {
  buffer: AudioBuffer
  peaks: Float32Array
}

function nameFromFile(name: string) {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || DEFAULT_NAME
}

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
      const next: Project = {
        ...p,
        name: p.name === DEFAULT_NAME ? nameFromFile(title) : p.name,
        beat,
        analysis: undefined,
        updatedAt: Date.now(),
      }
      await s.saveProject(next)
      if (old && old !== beat.fileId) await s.deleteFile(old)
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
        updateProject((cur) => ({ ...cur, analysis: result }))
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
      void analyze(fn(a.overrides ?? {}, a.beatsPerBar), true)
    },
    [analyze],
  )

  const commitProject = useCallback(() => {
    if (projectRef.current) void save(projectRef.current)
  }, [save])

  /**
   * Songtext ändern. Wird sofort angezeigt und kurz nach dem letzten Tastendruck
   * gespeichert (nicht bei jedem Buchstaben in die Datenbank).
   */
  const updateLyrics = useCallback(
    (fn: (l: Lyrics) => Lyrics) => {
      updateProject((p) => ({ ...p, lyrics: fn(p.lyrics ?? emptyLyrics()) }), false)
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = 0
        if (projectRef.current) void save(projectRef.current)
      }, 800)
    },
    [updateProject, save],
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
    openProject,
    createProject,
    deleteProject,
    renameProject,
    importFile,
    importLink,
    setTrim,
    commitProject,
    updateLyrics,
    flushPending,
  }
}

export type Studio = ReturnType<typeof useStudio>
