import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { barSeconds, barStart, fmtNum, isStale, positionAt } from '../analysis/flow'
import { audioContext, formatTime } from '../audio/engine'
import { buildBlocks, emptyLyrics, lyricsToText } from '../lyrics/layout'
import { keepScreenOn } from '../native/screen'
import { estimateLatency, measureLatency } from '../recording/latency'
import { Mic, micAvailable } from '../recording/mic'
import {
  LANES,
  audibleSeconds,
  detectBounds,
  emptyRecording,
  makePeaks,
  nextTakeNo,
  peakOf,
} from '../recording/takes'
import { encodeWav } from '../recording/wav'
import type { Studio } from '../state/useStudio'
import { newId, type BeatAnalysis, type Take, type VocalLane } from '../storage'
import { HwKey, SectionLabel } from '../ui/controls'
import { IconMetronome, IconMic, IconPause, IconPlay, IconRec, IconStop } from '../ui/icons'
import { Teleprompter } from './Teleprompter'

const LATENCY_KEY = 'recLatency'
interface LatencySetting {
  ms: number
  source: 'measured' | 'manual'
}

/** Laufende Aufnahme: alles, was beim Stoppen gebraucht wird */
interface Session {
  lane: VocalLane
  no: number
  fromT: number
  toT: number
  preFrom: number
  stopAt: number
  fromBar: number
  toBar: number
  latency: number
}

/** Pegelanzeige fürs Mikrofon (liest den Pegel selbst, ohne den ganzen Bildschirm neu zu zeichnen) */
function LevelMeter({ mic, open }: { mic: Mic; open: boolean }) {
  const bar = useRef<HTMLSpanElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const [clip, setClip] = useState(false)
  useEffect(() => {
    if (!open) return
    let raf = 0
    let shown = 0
    const loop = () => {
      // schnell hoch, langsam runter
      shown = Math.max(mic.level, shown * 0.9)
      const db = 20 * Math.log10(shown + 1e-6)
      const pct = Math.max(0, Math.min(1, (db + 48) / 48))
      if (bar.current) {
        bar.current.style.width = `${pct * 100}%`
        bar.current.style.backgroundColor = db > -1 ? '#FF3B30' : db > -6 ? '#FFA12B' : '#3BE37A'
      }
      if (label.current) label.current.textContent = shown > 0.0005 ? `${Math.round(db)} dB` : '-∞ dB'
      if (mic.maxLevel >= 0.99) setClip(true)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [mic, open])

  return (
    <div className="flex flex-1 flex-col gap-[3px]">
      <div className="flex items-baseline justify-between font-mono text-[10px] tracking-[0.1em] text-mute">
        <span>MIKRO</span>
        {clip ? (
          <button
            type="button"
            className="text-rec"
            onClick={() => {
              mic.resetClip()
              setClip(false)
            }}
          >
            ÜBERSTEUERT · OK
          </button>
        ) : (
          <span ref={label}>{open ? '' : 'AUS'}</span>
        )}
      </div>
      <div className="h-[10px] overflow-hidden rounded-[2px] border border-line bg-wavebg" aria-hidden="true">
        <span ref={bar} className="block h-full" style={{ width: 0 }} />
      </div>
    </div>
  )
}

/** Mini-Wellenform eines Takes */
function TakeWave({ peaks, color }: { peaks: number[]; color: string }) {
  const n = peaks.length || 1
  return (
    <svg viewBox={`0 0 ${n} 20`} preserveAspectRatio="none" className="h-[22px] w-full" aria-hidden="true">
      {peaks.map((p, i) => {
        const h = Math.max(0.6, (p / 255) * 19)
        return <rect key={i} x={i + 0.15} y={10 - h / 2} width={0.7} height={h} fill={color} />
      })}
    </svg>
  )
}

function clockTime(ms: number) {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function RecScreen({ studio }: { studio: Studio }) {
  const { project, audio, player } = studio
  const beat = project?.beat
  const raw = project?.analysis
  const analysis: BeatAnalysis | null = raw && beat && raw.fileId === beat.fileId ? raw : null
  const stale = !!analysis && isStale(analysis, beat)
  const lyrics = project?.lyrics ?? emptyLyrics()
  const blocks = useMemo(() => buildBlocks(lyrics, analysis), [lyrics, analysis])
  const rec = project?.recording ?? emptyRecording()

  const micRef = useRef<Mic>(null as unknown as Mic)
  if (!micRef.current) micRef.current = new Mic()
  const mic = micRef.current
  const [micOpen, setMicOpen] = useState(false)
  const [lane, setLane] = useState<VocalLane>('main')
  const [region, setRegion] = useState<{ from: number; to: number } | null>(null)
  const [phase, setPhase] = useState<'idle' | 'starting' | 'rec' | 'saving'>('idle')
  const [notice, setNotice] = useState<{ text: string; warn?: boolean } | null>(null)
  const [latency, setLatency] = useState<LatencySetting | null>(null)
  const [measuring, setMeasuring] = useState(false)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [openTake, setOpenTake] = useState<string | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupMsg, setSetupMsg] = useState<{ text: string; warn?: boolean } | null>(null)
  const session = useRef<Session | null>(null)
  const loopWas = useRef(false)
  const [, tick] = useReducer((x: number) => x + 1, 0)

  // ---- Bereich (in Takten). Standard: Abschnitt mit dem Einstieg.
  const presets = useMemo(() => {
    if (!analysis) return []
    const list = blocks
      .filter((b) => b.startBar > 0 && b.kind !== 'extra' && b.endBar > b.startBar)
      .map((b) => ({ id: b.id, title: b.title, from: b.startBar, to: b.endBar }))
    list.push({ id: 'song', title: 'GANZER SONG', from: 1, to: analysis.barCount + 1 })
    return list
  }, [blocks, analysis])

  const reg = useMemo(() => {
    if (!analysis) return null
    const max = analysis.barCount + 1
    if (region && region.from >= 1 && region.to <= max && region.to > region.from) return region
    const entry = presets.find((p) => p.id !== 'song' && analysis.entryBar >= p.from && analysis.entryBar < p.to)
    return entry ? { from: entry.from, to: entry.to } : { from: 1, to: max }
  }, [analysis, region, presets])

  const fromT = beat ? (analysis && reg ? Math.max(beat.trimStart, barStart(analysis, reg.from)) : beat.trimStart) : 0
  const toT = beat ? (analysis && reg ? Math.min(beat.trimEnd, barStart(analysis, reg.to)) : beat.trimEnd) : 0
  const regionTitle = reg ? (presets.find((p) => p.from === reg.from && p.to === reg.to)?.title ?? `TAKT ${reg.from}–${reg.to - 1}`) : 'GANZER BEAT'

  // ---- Latenz laden
  const storage = studio.storage
  useEffect(() => {
    storage?.getSetting<LatencySetting>(LATENCY_KEY).then((v) => setLatency(v ?? null))
  }, [storage])
  const latencySec = latency ? latency.ms / 1000 : estimateLatency(micOpen ? mic : null)

  const saveLatency = (v: LatencySetting) => {
    setLatency(v)
    void storage?.setSetting(LATENCY_KEY, v)
  }

  // ---- Anzeige während Wiedergabe/Aufnahme aktualisieren
  useEffect(() => {
    if (!player.playing && phase !== 'rec') return
    const id = window.setInterval(tick, 50)
    return () => window.clearInterval(id)
  }, [player.playing, phase])

  // Klick-Raster passend zur Analyse (wie in BEAT/TEXT)
  useEffect(() => {
    const fresh = analysis && !stale ? analysis : null
    player.setClick(
      player.clickOn,
      fresh ? { firstDownbeat: fresh.firstDownbeat, period: fresh.beatPeriod, beatsPerBar: fresh.beatsPerBar } : null,
    )
  }, [player, analysis, stale])

  // Vorhören beendet, sobald die Wiedergabe stoppt
  useEffect(() => {
    if (!player.playing && previewId) {
      setPreviewId(null)
      studio.setVocalOpts({})
    }
  }, [player.playing, previewId, studio])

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

  // ---- Aufnahme

  const stopRec = useCallback(
    async (save: boolean) => {
      const sess = session.current
      if (!sess) return
      session.current = null
      setPhase('saving')
      const clock = player.clock
      const stoppedAt = player.currentTime
      const cap = await mic.stopCapture()
      player.pause()
      player.countInUntil = -Infinity
      player.loop = loopWas.current
      studio.setVocalOpts({})
      studio.setRecBusy(false)
      void keepScreenOn(false)
      if (!save) {
        setNotice({ text: 'Aufnahme verworfen.' })
        setPhase('idle')
        return
      }
      try {
        const sr = cap.sampleRate
        // Frame → AudioContext-Zeit → Songzeit; die Latenz abziehen, damit der Take auf dem Beat liegt
        let fileStart = clock.songTime + (cap.firstFrame / sr - clock.ctxTime) - sess.latency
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
          setNotice({ text: 'Zu kurz – nichts gespeichert. Die Aufnahme zählt erst ab dem Bereichsanfang.', warn: true })
          setPhase('idle')
          return
        }
        const b = analysis
          ? detectBounds(samples, sr, fileStart, sess.fromT, regionTo, 2 * analysis.beatPeriod, early ? 0 : analysis.beatPeriod)
          : { in: Math.max(sess.fromT, fileStart), out: regionTo, pickup: false }
        const i0 = Math.max(0, Math.floor((b.in - fileStart) * sr))
        const i1 = Math.min(samples.length, Math.ceil((b.out - fileStart) * sr))
        const peak = peakOf(samples.subarray(i0, i1))
        const ctx = audioContext()
        const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sr)
        buffer.getChannelData(0).set(samples)
        const now = Date.now()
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
          toBar: sess.toBar,
          usedAt: now,
          peaks: makePeaks(samples, sr, fileStart, b.in, b.out),
          peak,
          latency: sess.latency,
        }
        await studio.saveTake(take, encodeWav(samples, sr), buffer)
        const laneName = LANES.find((l) => l.id === sess.lane)!.label
        const parts = [`${laneName} TAKE ${sess.no} gespeichert und ausgewählt.`]
        if (b.pickup) parts.push('Auftakt erkannt: Der Take beginnt etwas vor dem Bereich.')
        if (peak >= 0.99) parts.push('Achtung: übersteuert (zu laut). Etwas weiter weg vom Mikro nochmal aufnehmen.')
        else if (peak < 0.05) parts.push('Sehr leise. Ist das richtige Mikrofon aktiv und nah genug?')
        setNotice({ text: parts.join(' '), warn: peak >= 0.99 || peak < 0.05 })
      } catch (e) {
        setNotice({ text: `Fehler beim Speichern: ${(e as Error).message}`, warn: true })
      }
      setPhase('idle')
    },
    [player, mic, studio, analysis],
  )

  const startRec = async () => {
    if (!audio || !beat || phase !== 'idle') return
    setNotice(null)
    setPhase('starting')
    if (!(await openMic())) {
      setPhase('idle')
      return
    }
    player.pause()
    if (previewId) {
      setPreviewId(null)
    }
    const barLen = analysis ? barSeconds(analysis) : 0
    // Vorzähler: ein Takt vor dem Bereich (darf vor dem Beat-Anfang liegen, dann nur Klick)
    const preFrom = analysis ? fromT - barLen : fromT
    loopWas.current = player.loop
    player.loop = false
    if (analysis && !stale) player.countInUntil = fromT
    studio.setVocalOpts({ exclude: { lane, from: fromT, to: toT } })
    session.current = {
      lane,
      no: nextTakeNo(rec, lane),
      fromT,
      toT,
      preFrom,
      // nach dem Bereich noch einen Schlag weiter aufnehmen (Ausklingen)
      stopAt: toT + (analysis ? analysis.beatPeriod : 0.3),
      fromBar: reg?.from ?? 0,
      toBar: reg?.to ?? 0,
      latency: latencySec,
    }
    // nach oben zum Teleprompter
    document.querySelector('main')?.scrollTo(0, 0)
    mic.resetClip()
    mic.startCapture()
    studio.setRecBusy(true)
    void keepScreenOn(true)
    await player.play(preFrom, { preRoll: true })
    setPhase('rec')
  }

  // Automatisch stoppen: Bereich zu Ende oder Beat zu Ende
  useEffect(() => {
    if (phase !== 'rec') return
    const id = window.setInterval(() => {
      const s = session.current
      if (!s) return
      if (!player.playing || player.currentTime >= s.stopAt) void stopRec(true)
    }, 30)
    return () => window.clearInterval(id)
  }, [phase, player, stopRec])

  // App in den Hintergrund: Aufnahme beenden und speichern, Mikro zu
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return
      if (session.current) void stopRec(true).then(closeMic)
      else closeMic()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [stopRec, closeMic])

  // REC-Modus verlassen: alles zurücksetzen, Mikro zu
  const stopRecRef = useRef(stopRec)
  stopRecRef.current = stopRec
  useEffect(
    () => () => {
      if (session.current) void stopRecRef.current(false)
      mic.close()
      studio.setVocalOpts({})
      player.countInUntil = -Infinity
      void keepScreenOn(false)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const measure = async () => {
    setMeasuring(true)
    setSetupMsg({ text: 'Messe … bitte leise sein.' })
    player.pause()
    try {
      const r = await measureLatency(mic)
      setMicOpen(true)
      saveLatency({ ms: Math.round(r.seconds * 1000), source: 'measured' })
      setSetupMsg({ text: `Latenz gemessen: ${Math.round(r.seconds * 1000)} ms (${r.hits} von 8 Klicks erkannt). Gilt für neue Takes.` })
    } catch (e) {
      setMicOpen(mic.isOpen)
      setSetupMsg({ text: (e as Error).message, warn: true })
    }
    setMeasuring(false)
  }

  // ---- Takes anhören / wählen

  const previewTake = async (t: Take) => {
    if (!beat) return
    if (previewId === t.id && player.playing) {
      player.pause()
      return
    }
    const buf = await studio.loadTake(t.fileId)
    if (!buf) {
      setNotice({ text: 'Audio dieses Takes fehlt oder ist kaputt.', warn: true })
      return
    }
    studio.setVocalOpts({ preview: t.id })
    setPreviewId(t.id)
    const pre = analysis ? barSeconds(analysis) : 1
    void player.play(Math.max(beat.trimStart, t.in - pre))
  }

  const playRegion = () => {
    if (!beat) return
    if (player.playing) {
      player.pause()
      return
    }
    const pre = analysis ? barSeconds(analysis) : 0
    void player.play(Math.max(beat.trimStart, fromT - pre))
  }

  const removeTake = (t: Take) => {
    const name = `${LANES.find((l) => l.id === t.lane)!.label} TAKE ${t.no}`
    if (!window.confirm(`${name} löschen? Das kann nicht rückgängig gemacht werden.`)) return
    if (previewId === t.id) player.pause()
    void studio.deleteTake(t.id)
    setNotice({ text: `${name} gelöscht.` })
  }

  // ---- Darstellung

  if (!project || !beat || !audio) {
    return (
      <div className="flex flex-col gap-3 px-4 py-6">
        <h2 className="m-0 text-[28px] font-extrabold tracking-[0.06em]">REC</h2>
        <p className="m-0 text-[17px] text-dim">
          {project && beat ? 'Beat wird geladen …' : 'Lade zuerst im BEAT-Modus einen Beat. Dann nimmst du hier im Takt auf.'}
        </p>
      </div>
    )
  }

  if (!micAvailable()) {
    return (
      <div className="flex flex-col gap-3 px-4 py-6">
        <h2 className="m-0 text-[28px] font-extrabold tracking-[0.06em]">REC</h2>
        <p className="m-0 text-[17px] text-warn">Auf diesem Gerät/Browser ist keine Aufnahme möglich (kein Mikrofon-Zugriff).</p>
      </div>
    )
  }

  const recording = phase === 'rec'
  const busy = phase !== 'idle'
  const t = player.currentTime
  const pos = analysis && player.playing ? positionAt(analysis, t) : null
  const audible = audibleSeconds(rec)
  const laneTakes = rec.takes
    .filter((x) => x.lane === lane && x.out > fromT + 0.05 && x.in < toT - 0.05)
    .sort((a, b) => b.createdAt - a.createdAt)
  const otherCount = rec.takes.filter((x) => x.lane === lane).length - laneTakes.length
  const laneInfo = LANES.find((l) => l.id === lane)!

  return (
    <div className="flex flex-col pb-8">
      {/* Bedienleiste */}
      <div className="sticky top-0 z-10 flex items-start gap-[10px] border-b border-line bg-ink px-4 pb-2 pt-3">
        <HwKey
          label={recording ? 'STOP' : phase === 'saving' ? 'SPEICHERT' : 'REC'}
          icon={recording ? <IconStop size={24} /> : <IconRec size={26} />}
          variant="rec"
          active={recording}
          wide
          disabled={phase === 'starting' || phase === 'saving' || measuring}
          onClick={() => (recording ? void stopRec(true) : void startRec())}
          ariaLabel={recording ? 'Aufnahme stoppen und speichern' : `Aufnahme starten: ${laneInfo.long}, ${regionTitle}`}
        />
        <HwKey
          label={player.playing && !recording ? 'PAUSE' : 'HÖREN'}
          icon={player.playing && !recording ? <IconPause size={24} /> : <IconPlay size={24} />}
          variant="primary"
          disabled={busy || measuring}
          onClick={playRegion}
          ariaLabel="Bereich mit allen ausgewählten Takes anhören"
        />
        <HwKey
          label="KLICK"
          icon={<IconMetronome />}
          variant="toggle"
          active={player.clickOn}
          disabled={!analysis || stale}
          onClick={() =>
            analysis &&
            player.setClick(!player.clickOn, {
              firstDownbeat: analysis.firstDownbeat,
              period: analysis.beatPeriod,
              beatsPerBar: analysis.beatsPerBar,
            })
          }
        />
        <div className="flex min-w-0 flex-1 flex-col items-end justify-center self-stretch pb-[18px] font-mono">
          <span className={`text-[10px] tracking-[0.12em] ${recording ? 'text-rec' : 'text-mute'}`}>
            {recording ? 'AUFNAHME' : laneInfo.label}
          </span>
          <span className="text-[22px] font-bold leading-none">
            {pos && pos.bar > 0 ? `${pos.bar}.${pos.beat}` : formatTime(Math.max(0, t - beat.trimStart))}
          </span>
          <span className="truncate text-[11px] text-dim">{regionTitle}</span>
        </div>
      </div>

      <div className="flex flex-col gap-[14px] px-4 pt-3">
        {recording && (
          <button
            type="button"
            onClick={() => void stopRec(false)}
            className="h-11 rounded-hw border border-line2 text-[14px] font-semibold tracking-[0.06em] text-dim"
          >
            VERWERFEN (NICHT SPEICHERN)
          </button>
        )}

        {/* Teleprompter */}
        {analysis && reg ? (
          <Teleprompter
            analysis={analysis}
            blocks={blocks}
            time={t}
            running={player.playing}
            recording={recording}
            fromBar={reg.from}
            toBar={reg.to}
          />
        ) : (
          <div className="flex flex-col gap-2 rounded-hw border border-line bg-panel p-3">
            <span className="text-[15px] leading-snug text-warn">
              Ohne Beat-Analyse läuft der Text nicht im Takt mit und es gibt keinen Vorzähler. Analysiere den Beat im
              BEAT-Modus. Aufnehmen geht trotzdem (ganzer Beat).
            </span>
            <pre className="m-0 max-h-[220px] overflow-y-auto whitespace-pre-wrap font-ui text-[18px] leading-snug text-fg">
              {lyricsToText(blocks) || 'Noch kein Text.'}
            </pre>
          </div>
        )}

        {/* Mikro-Pegel */}
        <div className="flex items-center gap-3">
          <LevelMeter mic={mic} open={micOpen} />
          <button
            type="button"
            disabled={busy || measuring}
            onClick={() => (micOpen ? closeMic() : void openMic())}
            aria-pressed={micOpen}
            className={`flex h-11 shrink-0 items-center gap-[6px] rounded-hw border px-3 text-[13px] font-bold tracking-[0.06em] disabled:opacity-40 ${
              micOpen ? 'border-sig bg-key text-sig' : 'border-line2 bg-key text-dim'
            }`}
          >
            <IconMic size={18} /> {micOpen ? 'MIKRO AN' : 'MIKRO AUS'}
          </button>
        </div>

        {notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-hw border border-line bg-panel p-3">
            <span className={`text-[15px] leading-snug ${notice.warn ? 'text-warn' : 'text-dim'}`}>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim">
              OK
            </button>
          </div>
        )}

        {!recording && (
          <>
            {/* Spuren: auswählen (worauf aufgenommen wird) + hören an/aus */}
            <div className="flex flex-col gap-2">
              <SectionLabel>SPUR</SectionLabel>
              <div className="grid grid-cols-3 gap-2">
                {LANES.map((l) => {
                  const armed = l.id === lane
                  const n = rec.takes.filter((x) => x.lane === l.id).length
                  const muted = rec.muted.includes(l.id)
                  return (
                    <div key={l.id} className={`flex flex-col gap-[6px] rounded-hw border p-[6px] ${armed ? 'border-rec' : 'border-line'}`}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-pressed={armed}
                        onClick={() => setLane(l.id)}
                        aria-label={`Auf Spur ${l.long} aufnehmen`}
                        className={`flex h-12 flex-col items-center justify-center rounded-hw border border-b-[3px] ${
                          armed ? 'border-[#A3221B] bg-rec text-ink' : 'border-line2 bg-key text-fg'
                        }`}
                      >
                        <span className="text-[16px] font-extrabold leading-none tracking-[0.08em]">{l.label}</span>
                        <span className={`font-mono text-[10px] ${armed ? 'text-ink' : 'text-mute'}`}>
                          {n} {n === 1 ? 'TAKE' : 'TAKES'}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={!muted}
                        onClick={() => studio.setLaneMuted(l.id, !muted)}
                        aria-label={`${l.long} ${muted ? 'ist stumm' : 'ist zu hören'}`}
                        className={`h-11 rounded-hw border text-[12px] font-bold tracking-[0.08em] ${
                          muted ? 'border-line2 text-mute' : 'border-sig text-sig'
                        }`}
                      >
                        {muted ? 'STUMM' : 'HÖREN'}
                      </button>
                    </div>
                  )
                })}
              </div>
              <p className="m-0 text-[13px] leading-snug text-mute">
                Rot = darauf wird aufgenommen. Beim Aufnehmen hörst du die anderen Spuren mit.
                {lane === 'double' && ' Double: dieselben Zeilen nochmal möglichst gleich einsprechen.'}
                {lane === 'adlib' && ' Adlibs: Einwürfe zwischen den Zeilen.'}
              </p>
            </div>

            {/* Bereich */}
            {analysis && reg && (
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between">
                  <SectionLabel>BEREICH</SectionLabel>
                  <span className="font-mono text-[11px] text-mute">
                    {reg.to - reg.from} TAKTE · {formatTime(toT - fromT, false)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {presets.map((p) => {
                    const on = p.from === reg.from && p.to === reg.to
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setRegion({ from: p.from, to: p.to })}
                        className={`h-11 rounded-hw border px-3 text-[14px] font-bold tracking-[0.06em] ${
                          on ? 'border-sigdark bg-sig text-ink' : p.id.startsWith('hook') ? 'border-line2 bg-key text-sig' : 'border-line2 bg-key text-fg'
                        }`}
                      >
                        {p.title}
                      </button>
                    )
                  })}
                </div>
                {/* Feinauswahl in Takten (Punch-in: nur ein paar Takte neu) */}
                <div className="grid grid-cols-2 gap-2">
                  <BarStepper
                    label="VON TAKT"
                    value={reg.from}
                    onChange={(v) => setRegion({ from: v, to: Math.max(reg.to, v + 1) })}
                    min={1}
                    max={analysis.barCount}
                  />
                  <BarStepper
                    label="BIS TAKT"
                    value={reg.to - 1}
                    onChange={(v) => setRegion({ from: Math.min(reg.from, v), to: v + 1 })}
                    min={1}
                    max={analysis.barCount}
                  />
                </div>
                <p className="m-0 text-[13px] leading-snug text-mute">
                  Ein Takt Vorzähler, dann läuft die Aufnahme bis zum Bereichsende. Setzt du kurz vorher ein (Auftakt), wird
                  das mitgenommen. Für Punch-in nur die Takte wählen, die neu sollen.
                </p>
              </div>
            )}

            {/* Takes */}
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <SectionLabel>TAKES · {laneInfo.label}</SectionLabel>
                <span className="font-mono text-[11px] text-mute">{analysis ? regionTitle : ''}</span>
              </div>
              {laneTakes.length === 0 && (
                <p className="m-0 text-[15px] text-dim">
                  Noch keine Takes hier. Kopfhörer auf, <span className="text-rec">REC</span> drücken.
                </p>
              )}
              {laneTakes.map((tk) => {
                const used = tk.usedAt !== null
                const heard = audible.get(tk.id) ?? 0
                const partly = used && heard < tk.out - tk.in - 0.1
                const playingThis = previewId === tk.id && player.playing
                const expanded = openTake === tk.id
                return (
                  <div key={tk.id} className={`flex flex-col gap-[6px] rounded-hw border p-2 ${used ? 'border-sig' : 'border-line'}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`text-[17px] font-extrabold tracking-[0.06em] ${used ? 'text-sig' : 'text-fg'}`}>TAKE {tk.no}</span>
                      <span className="truncate font-mono text-[11px] text-mute">
                        {tk.fromBar ? (tk.toBar - tk.fromBar > 1 ? `T ${tk.fromBar}–${tk.toBar - 1} · ` : `T ${tk.fromBar} · `) : ''}
                        {formatTime(tk.out - tk.in, false)} · {clockTime(tk.createdAt)}
                        {analysis && tk.fromBar && tk.in < barStart(analysis, tk.fromBar) - 0.05 ? ' · AUFTAKT' : ''}
                        {tk.peak >= 0.99 ? ' · ' : ''}
                        {tk.peak >= 0.99 && <span className="text-rec">ÜBERSTEUERT</span>}
                      </span>
                    </div>
                    <TakeWave peaks={tk.peaks} color={used ? '#3BE37A' : '#2C5E42'} />
                    <div className="grid grid-cols-[1fr_1fr_48px] gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void previewTake(tk)}
                        className={`flex h-11 items-center justify-center gap-[6px] rounded-hw border text-[13px] font-bold tracking-[0.06em] disabled:opacity-40 ${
                          playingThis ? 'border-sig bg-key text-sig' : 'border-line2 bg-key text-fg'
                        }`}
                      >
                        {playingThis ? <IconPause size={16} /> : <IconPlay size={16} />} {playingThis ? 'STOPP' : 'ANHÖREN'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-pressed={used}
                        onClick={() => studio.chooseTake(tk.id, !used)}
                        className={`h-11 rounded-hw border text-[13px] font-bold tracking-[0.06em] disabled:opacity-40 ${
                          used ? 'border-sigdark bg-sig text-ink' : 'border-line2 bg-key text-dim'
                        }`}
                      >
                        {used ? (partly ? 'AKTIV (TEILS)' : 'AKTIV') : 'NEHMEN'}
                      </button>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`Mehr zu Take ${tk.no}`}
                        onClick={() => setOpenTake(expanded ? null : tk.id)}
                        className="h-11 rounded-hw border border-line2 bg-key font-mono text-[15px] text-dim"
                      >
                        {expanded ? '▴' : '▾'}
                      </button>
                    </div>
                    {expanded && (
                      <div className="flex flex-col gap-2 border-t border-line pt-2">
                        <span className="text-[13px] leading-snug text-mute">
                          Klingt der Take zu spät oder zu früh? Verschieben, dann anhören.
                          {partly && ' Teilweise verdeckt: ein neuerer Take liegt darüber.'}
                        </span>
                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => studio.nudgeTake(tk.id, -0.01)}
                            className="h-11 rounded-hw border border-line2 bg-key font-mono text-[13px] font-bold"
                          >
                            −10 MS
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => studio.nudgeTake(tk.id, 0.01)}
                            className="h-11 rounded-hw border border-line2 bg-key font-mono text-[13px] font-bold"
                          >
                            +10 MS
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => removeTake(tk)}
                            className="h-11 rounded-hw border border-line text-[13px] font-bold tracking-[0.06em] text-warn"
                          >
                            LÖSCHEN
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
              {otherCount > 0 && (
                <p className="m-0 font-mono text-[11px] text-mute">
                  + {otherCount} {otherCount === 1 ? 'TAKE' : 'TAKES'} DIESER SPUR IN ANDEREN BEREICHEN
                </p>
              )}
            </div>

            {/* Einrichtung: Kopfhörer, Latenz */}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                aria-expanded={setupOpen}
                onClick={() => setSetupOpen(!setupOpen)}
                className="flex min-h-11 items-center justify-between border-b border-line2 text-left"
              >
                <span className="text-[15px] font-extrabold tracking-[0.1em]">EINRICHTUNG</span>
                <span className="font-mono text-[11px] text-mute">
                  LATENZ {Math.round(latencySec * 1000)} MS ·{' '}
                  {latency?.source === 'measured' ? 'GEMESSEN' : latency ? 'VON HAND' : 'GESCHÄTZT'} {setupOpen ? '▴' : '▾'}
                </span>
              </button>
              {setupOpen && (
                <div className="flex flex-col gap-2">
                  <p className="m-0 text-[15px] leading-snug text-dim">
                    <span className="text-fg">Kopfhörer tragen</span>, sonst nimmt das Mikro den Beat mit auf. Am besten mit
                    Kabel – Bluetooth-Kopfhörer verzögern stark.
                  </p>
                  <p className="m-0 text-[15px] leading-snug text-dim">
                    <span className="text-fg">Latenz</span> = Verzögerung von Lautsprecher und Mikro. Sie wird von jeder
                    Aufnahme abgezogen, damit der Take genau auf dem Beat liegt. Zum Messen Kopfhörer abziehen (auch
                    Bluetooth trennen), Lautstärke mittel bis laut, leise sein: Die App spielt 8 Klicks und hört sie mit dem
                    Mikro.
                  </p>
                  <div className="grid grid-cols-[1fr_56px_56px] gap-2">
                    <button
                      type="button"
                      disabled={busy || measuring}
                      onClick={() => void measure()}
                      className="h-11 rounded-hw border border-line2 bg-key text-[14px] font-bold tracking-[0.06em] disabled:opacity-40"
                    >
                      {measuring ? 'MESSE …' : 'LATENZ MESSEN'}
                    </button>
                    <button
                      type="button"
                      disabled={busy || measuring}
                      aria-label="Latenz 5 Millisekunden kleiner"
                      onClick={() => saveLatency({ ms: Math.max(0, Math.round(latencySec * 1000) - 5), source: 'manual' })}
                      className="h-11 rounded-hw border border-line2 bg-key font-mono text-[15px] font-bold"
                    >
                      −5
                    </button>
                    <button
                      type="button"
                      disabled={busy || measuring}
                      aria-label="Latenz 5 Millisekunden größer"
                      onClick={() => saveLatency({ ms: Math.min(600, Math.round(latencySec * 1000) + 5), source: 'manual' })}
                      className="h-11 rounded-hw border border-line2 bg-key font-mono text-[15px] font-bold"
                    >
                      +5
                    </button>
                  </div>
                  {setupMsg && (
                    <p role="status" className={`m-0 text-[15px] leading-snug ${setupMsg.warn ? 'text-warn' : 'text-sig'}`}>
                      {setupMsg.text}
                    </p>
                  )}
                  <p className="m-0 text-[13px] leading-snug text-mute">
                    Klingen neue Takes zu spät: Latenz größer (+). Zu früh: kleiner (−). Gilt für neue Takes. Mit
                    Bluetooth-Kopfhörern klappt das Messen nicht: dann von Hand einstellen (oft 150–250 ms).
                  </p>
                  {analysis && (
                    <p className="m-0 font-mono text-[11px] text-mute">
                      {fmtNum(analysis.bpm)} BPM · {fmtNum(barSeconds(analysis), 2)} S/TAKT · AUFNAHME {Math.round(audioContext().sampleRate / 1000)} KHZ MONO WAV
                    </p>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Takt-Auswahl mit − / + */
function BarStepper(props: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const { label, value, min, max, onChange } = props
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="font-mono text-[10px] tracking-[0.1em] text-mute">{label}</span>
      <div className="grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-hw border border-line2">
        <button
          type="button"
          aria-label={`${label} kleiner`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
          className="h-11 bg-key font-mono text-[18px] font-bold disabled:opacity-40"
        >
          −
        </button>
        <span className="flex items-center justify-center border-x border-line2 font-mono text-[18px] font-bold">
          {String(value).padStart(2, '0')}
        </span>
        <button
          type="button"
          aria-label={`${label} größer`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
          className="h-11 bg-key font-mono text-[18px] font-bold disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  )
}
