/**
 * Aufnahme-Steuerung für das ganze Studio (liegt über allen Ansichten, damit die REC-Taste
 * in der Transport-Leiste überall geht).
 *
 * Wo aufgenommen wird:
 *  - Ist ein Bereich gewählt (Abschnitt im Studio angetippt): genau dieser Bereich mit einem
 *    Takt Vorzähler, Ende automatisch (Punch-in).
 *  - Sonst: ab dem Takt, in dem die Abspielposition steht, mit einem Takt Vorzähler, bis STOP.
 *  - Beat stumm (Beat läuft auf einem anderen Gerät): sofort ab der Abspielposition, ohne
 *    Vorzähler. Ein Klatscher auf die EINS legt den Take danach automatisch auf den Beat.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { barSeconds, barStart, isStale, positionAt } from '../analysis/flow'
import { audioContext } from '../audio/engine'
import { keepScreenOn } from '../native/screen'
import type { Studio } from '../state/useStudio'
import { newId, type BeatAnalysis, type Take } from '../storage'
import { clapShift, findClap } from './clap'
import { CLAP_CLICKS, CLAP_COUNT_IN, estimateLatency, measureByClapping, measureLatency } from './latency'
import { Mic } from './mic'
import { beatElsewhere, detectBounds, makePeaks, nextTakeNo, peakOf } from './takes'
import { encodeWav } from './wav'

/** Latenz getrennt je Aufnahme-Weg (App rechnet Aus-/Eingang selbst ein, Browser nicht) */
const LATENCY_KEY_WEB = 'recLatency'
const LATENCY_KEY_APP = 'recLatencyApp'
export interface LatencySetting {
  ms: number
  source: 'measured' | 'manual'
}

/** Gewählter Bereich in Takten (Ende exklusiv) */
export interface BarRegion {
  from: number
  to: number
}

interface Session {
  lane: string
  no: number
  fromT: number
  /** Ende des Bereichs; Infinity = bis STOP */
  toT: number
  preFrom: number
  stopAt: number
  fromBar: number
  toBar: number
  latency: number
  /** Beat war stumm (läuft woanders) → Klatscher suchen */
  external: boolean
}

export type RecPhase = 'idle' | 'starting' | 'rec' | 'saving'

export interface Notice {
  text: string
  warn?: boolean
}

export function useRecorder(studio: Studio) {
  const { player, project } = studio
  const micRef = useRef<Mic>(null as unknown as Mic)
  if (!micRef.current) micRef.current = new Mic()
  const mic = micRef.current
  const [micOpen, setMicOpen] = useState(false)
  const [phase, setPhase] = useState<RecPhase>('idle')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [latency, setLatency] = useState<LatencySetting | null>(null)
  const [measuring, setMeasuring] = useState(false)
  const [armedRaw, setArmed] = useState<string | null>(null)
  const [region, setRegionState] = useState<BarRegion | null>(null)
  /** Zuletzt aufgenommener Take (zum Markieren im Studio) */
  const [lastTake, setLastTake] = useState<string | null>(null)
  const session = useRef<Session | null>(null)
  const loopWas = useRef(false)
  // Klick vor der Aufnahme (bei stummem Beat aus: sonst hört das Mikro den Klick und hält ihn für den Klatscher)
  const clickWas = useRef<boolean | null>(null)

  const beat = project?.beat
  const raw = project?.analysis
  const analysis: BeatAnalysis | null = raw && beat && raw.fileId === beat.fileId ? raw : null
  const fresh = analysis && !isStale(analysis, beat) ? analysis : null
  const tracks = studio.tracks
  const armed = armedRaw && tracks.some((t) => t.id === armedRaw) ? armedRaw : (tracks[0]?.id ?? 'main')

  // Bereich passt nicht mehr (andere Analyse) → vergessen
  const reg = region && fresh && region.from >= 1 && region.to <= fresh.barCount + 1 && region.to > region.from ? region : null

  // ---- Latenz
  const storage = studio.storage
  const latencyKey = mic.native ? LATENCY_KEY_APP : LATENCY_KEY_WEB
  useEffect(() => {
    storage?.getSetting<LatencySetting>(latencyKey).then((v) => setLatency(v ?? null))
  }, [storage, latencyKey])
  const latencySec = latency ? latency.ms / 1000 : estimateLatency(mic)
  const saveLatency = useCallback(
    (v: LatencySetting) => {
      setLatency(v)
      void storage?.setSetting(latencyKey, v)
    },
    [storage, latencyKey],
  )

  // ---- Klick-Lautstärke (gilt für Klick und Vorzähler, überall)
  const [clickVolume, setClickVolumeState] = useState(1)
  useEffect(() => {
    storage?.getSetting<number>('clickVolume').then((v) => {
      const x = typeof v === 'number' && v > 0 ? v : 1
      player.clickVolume = x
      setClickVolumeState(x)
    })
  }, [storage, player])
  const setClickVolume = useCallback(
    (v: number) => {
      player.clickVolume = v
      setClickVolumeState(v)
      void storage?.setSetting('clickVolume', v)
    },
    [storage, player],
  )

  // ---- Bereich + Schleife: Mit LOOP und Bereich spielt nur der Bereich in Schleife
  const regionTimes = useCallback(
    (r: BarRegion | null) => {
      if (!beat) return null
      if (!r || !fresh) return { start: beat.trimStart, end: beat.trimEnd }
      return {
        start: Math.max(beat.trimStart, barStart(fresh, r.from)),
        end: Math.min(beat.trimEnd, barStart(fresh, r.to)),
      }
    },
    [beat, fresh],
  )
  const loopOn = player.loop
  useEffect(() => {
    if (phase !== 'idle' || !beat || !studio.audio) return
    const want = loopOn ? regionTimes(reg) : { start: beat.trimStart, end: beat.trimEnd }
    if (!want || want.end - want.start < 0.3) return
    const cur = player.range
    if (Math.abs(cur.start - want.start) > 0.001 || Math.abs(cur.end - want.end) > 0.001) player.setRange(want.start, want.end)
  }, [phase, beat, studio.audio, loopOn, reg, regionTimes, player])

  const setRegion = useCallback(
    (r: BarRegion | null) => {
      setRegionState(r)
      // Bereich gewählt: Abspielposition an seinen Anfang
      if (r && fresh && beat && !player.playing) player.seek(Math.max(beat.trimStart, barStart(fresh, r.from)))
    },
    [fresh, beat, player],
  )

  // ---- Mikro
  const openMic = useCallback(async () => {
    try {
      await mic.open()
      setMicOpen(true)
      return true
    } catch (e) {
      setNotice({ text: (e as Error).message, warn: true })
      setMicOpen(false)
      return false
    }
  }, [mic])

  const closeMic = useCallback(() => {
    mic.close()
    setMicOpen(false)
  }, [mic])

  // ---- Aufnahme beenden
  const stop = useCallback(
    async (save: boolean) => {
      const sess = session.current
      if (!sess) return
      session.current = null
      setPhase('saving')
      const clock = player.clock
      const stoppedAt = player.currentTime
      const capture = mic.stopCapture()
      player.pause()
      const cap = await capture
      player.countInUntil = -Infinity
      player.loop = loopWas.current
      if (clickWas.current !== null) {
        player.clickOn = clickWas.current
        clickWas.current = null
      }
      studio.setVocalOpts({})
      studio.setRecBusy(false)
      void keepScreenOn(false)
      // Mikro gleich wieder zu: bei offenem Mikro schaltet Android in den Telefon-Modus
      closeMic()
      if (!save) {
        setNotice({ text: 'Aufnahme verworfen.' })
        setPhase('idle')
        return
      }
      try {
        const sr = cap.sampleRate
        // Frame → AudioContext-Zeit → Songzeit; die Latenz abziehen, damit der Take auf dem Beat liegt
        let fileStart = clock.songTime + (cap.startTime - clock.ctxTime) - sess.latency
        let samples = cap.samples
        // Alles vor dem Vorzähler weglassen (das Mikro lief schon kurz vorher)
        const cut = Math.floor((sess.preFrom - 0.05 - fileStart) * sr)
        if (cut > 0) {
          samples = samples.subarray(Math.min(cut, samples.length))
          fileStart += cut / sr
        }
        const fileEnd = fileStart + samples.length / sr
        const early = stoppedAt < sess.toT - 0.05
        const regionTo = Math.min(sess.toT, fileEnd, early ? stoppedAt : Infinity)
        if (regionTo - sess.fromT < 0.5) {
          setNotice({ text: 'Zu kurz – nichts gespeichert.', warn: true })
          setPhase('idle')
          return
        }
        const parts: string[] = []
        let warn = false
        let b: { in: number; out: number; pickup: boolean }
        if (sess.external) {
          // Beat lief woanders: Klatscher suchen und den Take damit auf den Beat legen
          b = { in: Math.max(sess.fromT, fileStart), out: regionTo, pickup: false }
          const clap = analysis ? findClap(samples, sr) : null
          if (clap && analysis) {
            const shift = clapShift(fileStart + clap.at, analysis.firstDownbeat, barSeconds(analysis))
            fileStart += shift
            // Hörbar erst nach dem Klatscher
            b = { in: Math.min(fileStart + clap.end, fileEnd + shift - 0.1), out: regionTo + shift, pickup: false }
            const bar = positionAt(analysis, fileStart + clap.at).bar
            parts.push(`Klatscher gefunden: Take liegt jetzt auf dem Beat (Klatscher = Takt ${bar}). Klingt es um einen Takt verschoben, im Take mit ◂ TAKT / TAKT ▸ korrigieren.`)
          } else {
            warn = true
            parts.push('Kein Klatscher gefunden. Take antippen und von Hand auf den Beat schieben (ANHÖREN, dann verschieben).')
          }
        } else {
          b = analysis
            ? detectBounds(samples, sr, fileStart, sess.fromT, regionTo, 2 * analysis.beatPeriod, early ? 0 : analysis.beatPeriod)
            : { in: Math.max(sess.fromT, fileStart), out: regionTo, pickup: false }
        }
        const i0 = Math.max(0, Math.floor((b.in - fileStart) * sr))
        const i1 = Math.min(samples.length, Math.ceil((b.out - fileStart) * sr))
        if (i1 - i0 < sr * 0.3) {
          setNotice({ text: 'Zu kurz – nichts gespeichert.', warn: true })
          setPhase('idle')
          return
        }
        const peak = peakOf(samples.subarray(i0, i1))
        const ctx = audioContext()
        const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sr)
        buffer.getChannelData(0).set(samples)
        const now = Date.now()
        const toBar = analysis && sess.toT === Infinity ? Math.max(sess.fromBar + 1, positionAt(analysis, b.out).bar + 1) : sess.toBar
        const take: Omit<Take, 'fileId'> = {
          id: newId(),
          lane: sess.lane,
          no: sess.no,
          createdAt: now,
          start: fileStart,
          duration: samples.length / sr,
          in: b.in,
          out: b.out,
          fromBar: sess.fromBar,
          toBar,
          usedAt: now,
          peaks: makePeaks(samples, sr, fileStart, b.in, b.out),
          peak,
          latency: sess.latency,
        }
        await studio.saveTake(take, encodeWav(samples, sr), buffer)
        setLastTake(take.id)
        const laneName = studio.tracks.find((t) => t.id === sess.lane)?.name ?? 'SPUR'
        parts.unshift(`${laneName} TAKE ${sess.no} gespeichert.`)
        if (b.pickup) parts.push('Auftakt erkannt: Der Take beginnt etwas vor dem Takt.')
        if (peak >= 0.99) {
          warn = true
          parts.push('Achtung: übersteuert (zu laut). Etwas weiter weg vom Mikro nochmal aufnehmen.')
        } else if (peak < 0.05) {
          warn = true
          parts.push('Sehr leise. Ist das richtige Mikrofon aktiv und nah genug?')
        }
        setNotice({ text: parts.join(' '), warn })
      } catch (e) {
        setNotice({ text: `Fehler beim Speichern: ${(e as Error).message}`, warn: true })
      }
      setPhase('idle')
    },
    [player, mic, studio, analysis, closeMic],
  )

  // ---- Aufnahme starten
  const start = useCallback(async () => {
    if (!studio.audio || !beat || phase !== 'idle') return
    setNotice(null)
    setPhase('starting')
    if (!(await openMic())) {
      setPhase('idle')
      return
    }
    player.pause()
    // Aufnahme immer im Originaltempo
    if (player.rate !== 1) await studio.setTempo(1)
    studio.setVocalOpts({})
    const external = beatElsewhere(project?.recording)
    // SOLO aus: beim Aufnehmen soll man den Beat (und die anderen Spuren) hören
    if (project?.recording?.solo?.length) {
      for (const id of project.recording.solo) studio.setLaneSolo(id, false)
      setNotice({ text: 'SOLO ist für die Aufnahme ausgeschaltet.' })
    }
    player.setBeatAudible(!external)
    const t = Math.max(beat.trimStart, Math.min(player.currentTime, beat.trimEnd - 1))
    let fromT: number
    let toT: number
    let fromBar = 0
    let toBar = 0
    if (external) {
      fromT = t
      toT = reg && fresh ? Math.min(beat.trimEnd, barStart(fresh, reg.to)) : Infinity
      if (fresh) {
        fromBar = Math.max(1, positionAt(fresh, fromT).bar)
        toBar = reg ? reg.to : 0
      }
    } else if (fresh && reg) {
      fromT = Math.max(beat.trimStart, barStart(fresh, reg.from))
      toT = Math.min(beat.trimEnd, barStart(fresh, reg.to))
      fromBar = reg.from
      toBar = reg.to
    } else if (fresh) {
      // ab dem Takt der Abspielposition (im Auftakt: Takt 1)
      fromBar = Math.max(1, Math.min(fresh.barCount, positionAt(fresh, t).bar))
      fromT = Math.max(beat.trimStart, barStart(fresh, fromBar))
      toT = Infinity
    } else {
      fromT = t
      toT = Infinity
    }
    const barLen = fresh ? barSeconds(fresh) : 0
    // Vorzähler: ein Takt vor dem Start (darf vor dem Beat-Anfang liegen, dann nur Klick)
    const preFrom = !external && fresh ? fromT - barLen : fromT
    loopWas.current = player.loop
    player.loop = false
    if (external && player.clickOn) {
      clickWas.current = true
      player.clickOn = false
    }
    // während der Aufnahme immer der ganze Beat (Vorzähler mit Beat, auch mitten im Song)
    player.setRange(beat.trimStart, beat.trimEnd)
    player.countInUntil = !external && fresh ? fromT : -Infinity
    const lane = armed
    const rec = project?.recording
    studio.setVocalOpts({ exclude: { lane, from: fromT, to: toT === Infinity ? beat.trimEnd + 10 : toT } })
    session.current = {
      lane,
      no: rec ? nextTakeNo(rec, lane) : 1,
      fromT,
      toT,
      preFrom,
      // nach dem Bereich noch einen Schlag weiter aufnehmen (Ausklingen)
      stopAt: toT === Infinity ? Infinity : toT + (fresh ? fresh.beatPeriod : 0.3),
      fromBar,
      toBar,
      // Beat woanders: nur die Eingangs-Latenz zählt (der Klatscher richtet den Rest)
      latency: external ? mic.reportedInputLatency || 0.01 : latencySec,
      external,
    }
    mic.resetClip()
    try {
      await mic.startCapture()
    } catch (e) {
      session.current = null
      studio.setVocalOpts({})
      player.loop = loopWas.current
      if (clickWas.current !== null) {
        player.clickOn = clickWas.current
        clickWas.current = null
      }
      setNotice({ text: (e as Error).message, warn: true })
      closeMic()
      setPhase('idle')
      return
    }
    studio.setRecBusy(true)
    void keepScreenOn(true)
    await player.play(preFrom, { preRoll: true })
    setPhase('rec')
  }, [studio, beat, phase, openMic, player, project?.recording, reg, fresh, armed, mic, latencySec])

  // Automatisch stoppen: Bereich zu Ende oder Beat zu Ende
  useEffect(() => {
    if (phase !== 'rec') return
    const id = window.setInterval(() => {
      const s = session.current
      if (!s) return
      if (!player.playing || player.currentTime >= s.stopAt) void stop(true)
    }, 30)
    return () => window.clearInterval(id)
  }, [phase, player, stop])

  // App in den Hintergrund: Aufnahme beenden und speichern, Mikro zu
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return
      if (session.current) void stop(true)
      else closeMic()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [stop, closeMic])

  // Projektwechsel: Bereich und Auswahl vergessen
  const pid = project?.id
  useEffect(() => {
    setRegionState(null)
    setLastTake(null)
    setNotice(null)
  }, [pid])

  /** Latenz messen: 'auto' = Klicks über Lautsprecher, 'clap' = im Kopfhörer-Takt mitklatschen (Bluetooth) */
  const [clapBeat, setClapBeat] = useState<number | null>(null)
  const measure = useCallback(
    async (how: 'auto' | 'clap' = 'auto'): Promise<Notice> => {
      setMeasuring(true)
      player.pause()
      let res: Notice
      try {
        if (how === 'clap') {
          const r = await measureByClapping(mic, (i) => setClapBeat(i))
          saveLatency({ ms: Math.round(r.seconds * 1000), source: 'measured' })
          res = {
            text: `Gemessen: ${Math.round(r.seconds * 1000)} ms (${r.hits} von ${CLAP_CLICKS - 1} Klatschern passten). Gilt für neue Takes.`,
          }
        } else {
          const r = await measureLatency(mic)
          saveLatency({ ms: Math.round(r.seconds * 1000), source: 'measured' })
          res = { text: `Latenz gemessen: ${Math.round(r.seconds * 1000)} ms (${r.hits} von 8 Klicks erkannt). Gilt für neue Takes.` }
        }
      } catch (e) {
        res = { text: (e as Error).message, warn: true }
      }
      setClapBeat(null)
      closeMic()
      setMeasuring(false)
      return res
    },
    [player, mic, saveLatency, closeMic],
  )

  return {
    mic,
    micOpen,
    openMic,
    closeMic,
    phase,
    recording: phase === 'rec',
    busy: phase !== 'idle',
    start,
    stop,
    notice,
    setNotice,
    latency,
    latencySec,
    saveLatency,
    measure,
    measuring,
    clickVolume,
    setClickVolume,
    /** beim Mitklatschen: aktueller Schlag (0..3 Einzählen, danach Klatschen) */
    clapBeat,
    clapCountIn: CLAP_COUNT_IN,
    clapTotal: CLAP_COUNT_IN + CLAP_CLICKS,
    armed,
    setArmed,
    region: reg,
    setRegion,
    lastTake,
    setLastTake,
    /** Ist der Beat stumm (Aufnahme mit Beat auf einem anderen Gerät)? */
    external: beatElsewhere(project?.recording),
    /** Bereich der laufenden Aufnahme in Takten (für den Teleprompter) */
    sessionBars: () => {
      const s = session.current
      if (!s || !fresh) return null
      return { from: s.fromBar || 1, to: s.toBar || fresh.barCount + 1 }
    },
  }
}

export type Recorder = ReturnType<typeof useRecorder>
