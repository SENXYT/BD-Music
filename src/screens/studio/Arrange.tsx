/**
 * Spur-Ansicht (Arrangement) wie in Studio-Apps: links die Spurköpfe (Name, Stumm, Solo,
 * Aufnahme), rechts die Zeitleiste mit Abschnitten, Takten, Beat-Wellenform und Takes.
 * Die Zeitleiste lässt sich waagerecht wischen und zoomen; beim Abspielen läuft sie mit.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { barSeconds, barStart, isStale } from '../../analysis/flow'
import { computePeaks, formatTime } from '../../audio/engine'
import type { Recorder } from '../../recording/useRecorder'
import { BEAT_ID, isAudible, resolveClips } from '../../recording/takes'
import type { Studio } from '../../state/useStudio'
import type { BeatAnalysis, BeatSection, Take, VocalTrack } from '../../storage'
import { IconPlus } from '../../ui/icons'

export const HEAD_W = 136
const RULER_H = 46
const BEAT_H = 62
const LANE_H = 66

/** Zoom-Stufen: so viele Takte sind gleichzeitig zu sehen (0 = ganzer Beat) */
export const ZOOMS = [0, 32, 16, 8, 4] as const

export type Selection =
  | { t: 'none' }
  | { t: 'track'; id: string }
  | { t: 'clip'; takeId: string }
  | { t: 'beat' }

const sectionLook = (s: BeatSection, on: boolean) =>
  on
    ? 'border-fg bg-fg text-ink'
    : s.kind === 'hook'
      ? 'border-sig/60 bg-sigbg text-sig'
      : s.kind === 'part'
        ? 'border-line2 bg-key text-fg'
        : s.kind === 'bridge'
          ? 'border-warn/50 bg-[#1F1608] text-warn'
          : 'border-line bg-panel text-mute'

/** Schräge für Ein-/Ausblenden über dem Clip */
function FadeMark({ side, width }: { side: 'in' | 'out'; width: number }) {
  if (width < 2) return null
  const pts = side === 'in' ? '0,0 100,0 0,100' : '0,0 100,0 100,100'
  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute top-0 h-full ${side === 'in' ? 'left-0' : 'right-0'}`}
      width={width}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <polygon points={pts} fill="rgba(10,10,10,0.6)" />
      <line x1="0" y1={side === 'in' ? 100 : 0} x2="100" y2={side === 'in' ? 0 : 100} stroke="#E3EAE5" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Kleine Taste im Spurkopf (M, S, ●) */
function HeadKey(props: { label: string; on: boolean; look: 'mute' | 'solo' | 'rec'; onClick: () => void; aria: string; disabled?: boolean }) {
  const onCls = props.look === 'mute' ? 'border-warn bg-warn text-ink' : props.look === 'solo' ? 'border-sigdark bg-sig text-ink' : 'border-[#A3221B] bg-rec text-ink'
  const offCls = props.look === 'rec' ? 'border-rec/70 bg-key text-rec' : 'border-line2 bg-key text-dim'
  return (
    <button
      type="button"
      aria-label={props.aria}
      aria-pressed={props.on}
      disabled={props.disabled}
      onClick={(e) => {
        e.stopPropagation()
        props.onClick()
      }}
      className={`flex h-10 w-10 items-center justify-center rounded-hw border border-b-[3px] font-mono text-[15px] font-bold disabled:opacity-40 ${props.on ? onCls : offCls}`}
    >
      {props.label}
    </button>
  )
}

/** Wellenform eines Clips (Ausschnitt [from, to] eines Takes) */
function ClipWave({ take, from, to, color }: { take: Take; from: number; to: number; color: string }) {
  const n = take.peaks.length
  const len = take.out - take.in
  if (!n || len <= 0) return null
  const a = Math.max(0, Math.floor(((from - take.in) / len) * n))
  const b = Math.min(n, Math.max(a + 1, Math.ceil(((to - take.in) / len) * n)))
  const part = take.peaks.slice(a, b)
  return (
    <svg viewBox={`0 0 ${part.length} 20`} preserveAspectRatio="none" className="absolute inset-x-0 bottom-[3px] h-[34px] w-full" aria-hidden="true">
      {part.map((p, i) => {
        const h = Math.max(0.6, (p / 255) * 19)
        return <rect key={i} x={i + 0.1} y={10 - h / 2} width={0.8} height={h} fill={color} />
      })}
    </svg>
  )
}

export function Arrange(props: {
  studio: Studio
  rec: Recorder
  zoom: number
  follow: boolean
  sel: Selection
  onSelect: (s: Selection) => void
  onAddTrack: () => void
}) {
  const { studio, rec, zoom, follow, sel, onSelect } = props
  const { project, player } = studio
  const beat = project?.beat
  const raw = project?.analysis
  const analysis: BeatAnalysis | null = raw && beat && raw.fileId === beat.fileId && !isStale(raw, beat) ? raw : null
  const recording = project?.recording
  const tracks = studio.tracks
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const recRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [viewW, setViewW] = useState(240)
  const touching = useRef(false)
  const drag = useRef<null | { takeId: string; x0: number; moved: number; pointer: number; lastDx: number; saved?: boolean }>(null)
  const tap = useRef<null | { x: number; y: number }>(null)

  const t0 = beat?.trimStart ?? 0
  const t1 = beat?.trimEnd ?? 1
  const span = Math.max(1, t1 - t0)
  const barLen = analysis ? barSeconds(analysis) : 0
  // sichtbare Sekunden
  // ohne Analyse (keine Takte) gelten die Stufen als Sekunden: ganzer Beat, 120, 60, 30, 15 s
  const zi = Math.max(0, ZOOMS.indexOf(zoom as (typeof ZOOMS)[number]))
  const visible = zoom === 0 ? span : analysis ? Math.min(span, zoom * barLen) : Math.min(span, [span, 120, 60, 30, 15][zi])
  const pps = viewW / visible
  const contentW = Math.max(viewW, Math.ceil(span * pps))
  const x = (t: number) => (t - t0) * pps

  // Breite des sichtbaren Bereichs messen
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewW(Math.max(120, el.clientWidth - HEAD_W)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Beat-Wellenform (feiner als die Übersicht: 50 Werte pro Sekunde)
  const beatBuffer = studio.beatBuffer
  const peaks = useMemo(
    () => (beatBuffer ? computePeaks(beatBuffer, Math.min(60000, Math.max(2000, Math.ceil(beatBuffer.duration * 50)))) : null),
    [beatBuffer],
  )
  const beatOn = isAudible(recording, BEAT_ID)
  useEffect(() => {
    const c = canvasRef.current
    if (!c || !peaks || !beatBuffer) return
    // Canvas nicht zu breit werden lassen (Grenze der Browser)
    const dpr = Math.min(window.devicePixelRatio || 1, 16000 / contentW)
    c.width = Math.round(contentW * dpr)
    c.height = Math.round(BEAT_H * dpr)
    c.style.width = `${contentW}px`
    c.style.height = `${BEAT_H}px`
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, contentW, BEAT_H)
    const dur = beatBuffer.duration
    const mid = BEAT_H / 2
    g.fillStyle = beatOn ? '#2C5E42' : '#1A3326'
    const step = 2
    for (let px = 0; px < contentW; px += step) {
      const ta = t0 + px / pps
      const tb = t0 + (px + step) / pps
      const a = Math.floor((ta / dur) * peaks.length)
      const b = Math.max(a + 1, Math.ceil((tb / dur) * peaks.length))
      let v = 0
      for (let k = Math.max(0, a); k < Math.min(peaks.length, b); k++) if (peaks[k] > v) v = peaks[k]
      const h = Math.max(1, v * (BEAT_H - 10))
      g.fillRect(px, mid - h / 2, step - 0.6, h)
    }
  }, [peaks, beatBuffer, contentW, pps, t0, beatOn])

  // Abspielposition + roter Aufnahme-Balken: jedes Bild neu, ohne React neu zu zeichnen
  const playing = player.playing
  const recPhase = rec.phase
  useEffect(() => {
    let raf = 0
    const draw = () => {
      const t = player.currentTime
      const px = x(t)
      if (headRef.current) headRef.current.style.transform = `translateX(${HEAD_W + px}px)`
      const sc = scrollRef.current
      if (sc && follow && player.playing && !touching.current && !drag.current) {
        const rel = px - sc.scrollLeft
        if (rel > viewW * 0.85 || rel < 0) sc.scrollLeft = Math.max(0, px - viewW * 0.15)
      }
      const rb = recRef.current
      const bars = rec.sessionBars()
      if (rb) {
        if (recPhase === 'rec' && bars && analysis) {
          const a = Math.max(t0, barStart(analysis, bars.from))
          rb.style.display = t > a ? 'block' : 'none'
          rb.style.left = `${HEAD_W + x(a)}px`
          rb.style.width = `${Math.max(0, x(t) - x(a))}px`
        } else if (recPhase === 'rec') {
          rb.style.display = 'none'
        } else rb.style.display = 'none'
      }
      if (player.playing || recPhase === 'rec') raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, recPhase, pps, t0, viewW, follow, analysis, player.range.start, player.range.end, studio.player.currentTime])

  // Beim Zoomen die Abspielposition im Blick behalten
  useEffect(() => {
    const sc = scrollRef.current
    if (!sc) return
    sc.scrollLeft = Math.max(0, x(player.currentTime) - viewW * 0.3)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, viewW])

  if (!beat) return null

  const timeAtClient = (clientX: number) => {
    const sc = scrollRef.current!
    const r = sc.getBoundingClientRect()
    return t0 + (clientX - r.left - HEAD_W + sc.scrollLeft) / pps
  }

  // Tippen (ohne Wischen) auf leere Fläche = Abspielposition setzen
  const onAreaDown = (e: React.PointerEvent) => {
    tap.current = { x: e.clientX, y: e.clientY }
  }
  const onAreaUp = (e: React.PointerEvent, action?: () => void) => {
    const s = tap.current
    tap.current = null
    if (!s || Math.abs(e.clientX - s.x) > 8 || Math.abs(e.clientY - s.y) > 8) return
    if (action) action()
    else {
      player.seek(timeAtClient(e.clientX))
      if (sel.t === 'clip') onSelect({ t: 'none' })
    }
  }

  // ---- Takes: Clips je Spur (zu hören ist der zuletzt gewählte Take, ohne Stumm)
  const clips = recording ? resolveClips(recording, {}, true) : []
  const takeById = new Map((recording?.takes ?? []).map((t) => [t.id, t]))
  const selTake = sel.t === 'clip' ? takeById.get(sel.takeId) : undefined

  const onClipDown = (e: React.PointerEvent, take: Take) => {
    e.stopPropagation()
    tap.current = { x: e.clientX, y: e.clientY }
    if (sel.t === 'clip' && sel.takeId === take.id && !rec.busy) {
      drag.current = { takeId: take.id, x0: e.clientX, moved: 0, pointer: e.pointerId, lastDx: 0 }
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    }
  }
  const onClipMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const dx = e.clientX - d.x0
    const step = (dx - d.lastDx) / pps
    if (Math.abs(dx - d.lastDx) < 1) return
    d.lastDx = dx
    d.moved = Math.max(d.moved, Math.abs(dx))
    if (!d.saved) {
      // Stand für RÜCKGÄNGIG merken (einmal pro Ziehen)
      d.saved = true
      studio.checkpoint('Take verschoben')
    }
    studio.nudgeTake(d.takeId, step, false)
  }
  const onClipUp = (e: React.PointerEvent, take: Take) => {
    e.stopPropagation()
    const d = drag.current
    drag.current = null
    if (d) {
      if (d.moved > 0) studio.commitProject()
      if (d.moved > 6) {
        tap.current = null
        return
      }
    }
    onAreaUp(e, () => onSelect(sel.t === 'clip' && sel.takeId === take.id ? { t: 'none' } : { t: 'clip', takeId: take.id }))
  }

  // Raster: Taktlinien als Hintergrund (jeder 4. Takt kräftiger)
  const gridBg = analysis
    ? {
        backgroundImage: `repeating-linear-gradient(to right, #2F5A42 0 1px, transparent 1px ${barLen * 4 * pps}px), repeating-linear-gradient(to right, #17301F 0 1px, transparent 1px ${barLen * pps}px)`,
        backgroundPosition: `${x(analysis.firstDownbeat) % (barLen * 4 * pps)}px 0, ${x(analysis.firstDownbeat) % (barLen * pps)}px 0`,
      }
    : undefined

  const region = rec.region
  const regionBox =
    region && analysis
      ? { left: x(Math.max(t0, barStart(analysis, region.from))), right: x(Math.min(t1, barStart(analysis, region.to))) }
      : null

  // Lineal: Taktnummern in passendem Abstand
  const ticks: { pos: number; label: string }[] = []
  if (analysis) {
    const minPx = 34
    const step = [1, 2, 4, 8, 16, 32].find((s) => s * barLen * pps >= minPx) ?? 64
    for (let b = 1; b <= analysis.barCount; b += step) ticks.push({ pos: x(barStart(analysis, b)), label: String(b) })
  } else {
    const step = [5, 10, 15, 30, 60].find((s) => s * pps >= 44) ?? 120
    for (let s = Math.ceil(t0 / step) * step; s < t1; s += step) ticks.push({ pos: x(s), label: formatTime(s - t0, false) })
  }

  const headCls = 'sticky left-0 z-20 flex shrink-0 border-r border-line bg-ink'

  const trackRow = (tr: VocalTrack) => {
    const audible = isAudible(recording, tr.id)
    const muted = recording?.muted.includes(tr.id) ?? false
    const solo = recording?.solo?.includes(tr.id) ?? false
    const armed = rec.armed === tr.id
    const nTakes = recording?.takes.filter((t) => t.lane === tr.id).length ?? 0
    const selected = sel.t === 'track' && sel.id === tr.id
    const laneClips = clips.filter((c) => c.lane === tr.id)
    return (
      <div key={tr.id} className="flex border-b border-line" style={{ height: LANE_H }}>
        <div className={`${headCls} flex-col justify-between px-[6px] py-[5px] ${selected ? 'bg-sigbg' : ''}`} style={{ width: HEAD_W }}>
          <button
            type="button"
            onClick={() => onSelect(selected ? { t: 'none' } : { t: 'track', id: tr.id })}
            className="flex min-w-0 items-baseline gap-[6px] text-left"
            aria-label={`Spur ${tr.name}: Einstellungen`}
          >
            <span className={`truncate text-[15px] font-extrabold leading-none tracking-[0.06em] ${armed ? 'text-rec' : audible ? 'text-fg' : 'text-mute'}`}>
              {tr.name}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-mute">{nTakes ? `${nTakes} T` : ''}</span>
          </button>
          <div className="flex gap-[4px]">
            <HeadKey label="M" look="mute" on={muted} aria={`${tr.name} stumm`} onClick={() => studio.setLaneMuted(tr.id, !muted)} />
            <HeadKey label="S" look="solo" on={solo} aria={`${tr.name} solo`} onClick={() => studio.setLaneSolo(tr.id, !solo)} />
            <HeadKey
              label="●"
              look="rec"
              on={armed}
              disabled={rec.busy}
              aria={`Auf ${tr.name} aufnehmen`}
              onClick={() => rec.setArmed(tr.id)}
            />
          </div>
        </div>
        <div
          className={`relative ${armed ? 'bg-[#160d0c]' : ''}`}
          style={{ width: contentW, ...gridBg }}
          onPointerDown={onAreaDown}
          onPointerUp={(e) => onAreaUp(e)}
        >
          {laneClips.map((c, ci) => {
            // fester Schlüssel (Take + wievielter Teil): beim Ziehen bleibt das Element, der Finger hält den Take
            const part = laneClips.slice(0, ci).filter((x) => x.takeId === c.takeId).length
            const take = takeById.get(c.takeId)
            if (!take) return null
            const left = x(Math.max(t0, c.from))
            const w = x(Math.min(t1, c.to)) - left
            if (w <= 0) return null
            const isSel = selTake?.id === take.id
            const isNew = rec.lastTake === take.id
            return (
              <div
                key={`${c.takeId}-${part}`}
                role="button"
                tabIndex={0}
                aria-label={`${tr.name} Take ${take.no}`}
                aria-pressed={isSel}
                onPointerDown={(e) => onClipDown(e, take)}
                onPointerMove={onClipMove}
                onPointerUp={(e) => onClipUp(e, take)}
                onPointerCancel={() => (drag.current = null)}
                onKeyDown={(e) => e.key === 'Enter' && onSelect({ t: 'clip', takeId: take.id })}
                className={`absolute top-[4px] overflow-hidden rounded-[3px] border ${
                  isSel ? 'z-10 border-2 border-fg bg-[#1B4A30]' : isNew ? 'border-sig bg-sigbg' : 'border-sig/50 bg-sigbg'
                } ${audible ? '' : 'opacity-40'}`}
                style={{ left, width: Math.max(4, w), height: LANE_H - 9, touchAction: isSel ? 'none' : 'pan-x pan-y' }}
              >
                <span className="absolute left-[3px] top-[1px] font-mono text-[10px] font-bold leading-none text-sig">T{take.no}</span>
                <ClipWave take={take} from={c.from} to={c.to} color={isSel ? '#E3EAE5' : '#3BE37A'} />
                {/* Ein-/Ausblenden als Schräge */}
                {(take.fadeIn ?? 0) > 0 && c.from <= take.in + 0.001 && c.from >= t0 && (
                  <FadeMark side="in" width={Math.min(w, (take.fadeIn ?? 0) * pps)} />
                )}
                {(take.fadeOut ?? 0) > 0 && c.to >= take.out - 0.001 && c.to <= t1 && (
                  <FadeMark side="out" width={Math.min(w, (take.fadeOut ?? 0) * pps)} />
                )}
              </div>
            )
          })}
          {nTakes === 0 && armed && (
            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[13px] text-rec/80" style={{ left: 8 }}>
              ● bereit – REC drücken
            </span>
          )}
        </div>
      </div>
    )
  }

  const beatMuted = recording?.muted.includes(BEAT_ID) ?? false
  const beatSolo = recording?.solo?.includes(BEAT_ID) ?? false
  const beatSelected = sel.t === 'beat'

  return (
    <div
      ref={scrollRef}
      className="relative overflow-x-auto overflow-y-hidden border-y border-line"
      style={{ overscrollBehaviorX: 'contain' }}
      onPointerDown={() => (touching.current = true)}
      onPointerUp={() => (touching.current = false)}
      onPointerCancel={() => (touching.current = false)}
    >
      <div className="relative" style={{ width: HEAD_W + contentW }}>
        {/* Lineal mit Abschnitten */}
        <div className="flex border-b border-line" style={{ height: RULER_H }}>
          <div className={`${headCls} flex-col justify-center px-[6px]`} style={{ width: HEAD_W }}>
            <span className="font-mono text-[10px] tracking-[0.1em] text-mute">{analysis ? 'ABSCHNITTE' : 'ZEIT'}</span>
            <span className="font-mono text-[10px] text-dim">{analysis ? 'ANTIPPEN = BEREICH' : 'NICHT ANALYSIERT'}</span>
          </div>
          <div className="relative" style={{ width: contentW }} onPointerDown={onAreaDown} onPointerUp={(e) => onAreaUp(e)}>
            {analysis &&
              analysis.sections.map((s, i) => {
                const a = x(Math.max(t0, barStart(analysis, s.startBar)))
                const b = x(Math.min(t1, barStart(analysis, s.endBar)))
                const on = !!region && region.from === s.startBar && region.to === s.endBar
                return (
                  <button
                    key={`${s.startBar}-${i}`}
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      tap.current = { x: e.clientX, y: e.clientY }
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation()
                      onAreaUp(e, () => rec.setRegion(on ? null : { from: s.startBar, to: s.endBar }))
                    }}
                    aria-pressed={on}
                    aria-label={`${s.label}, Takt ${s.startBar} bis ${s.endBar - 1}: als Bereich wählen`}
                    className={`absolute top-[3px] h-[26px] overflow-hidden whitespace-nowrap rounded-[2px] border px-[4px] text-left text-[12px] font-bold leading-[24px] tracking-[0.06em] ${sectionLook(s, on)}`}
                    style={{ left: a + 1, width: Math.max(6, b - a - 2) }}
                  >
                    {s.label}
                  </button>
                )
              })}
            {ticks.map((tk) => (
              <span
                key={tk.pos}
                className="pointer-events-none absolute bottom-0 border-l border-[#2F5A42] pl-[3px] font-mono text-[10px] leading-[14px] text-mute"
                style={{ left: tk.pos }}
              >
                {tk.label}
              </span>
            ))}
          </div>
        </div>

        {/* Beat */}
        <div className="flex border-b border-line" style={{ height: BEAT_H }}>
          <div className={`${headCls} flex-col justify-between px-[6px] py-[4px] ${beatSelected ? 'bg-sigbg' : ''}`} style={{ width: HEAD_W }}>
            <button
              type="button"
              onClick={() => onSelect(beatSelected ? { t: 'none' } : { t: 'beat' })}
              className="flex min-w-0 items-baseline gap-[6px] text-left"
              aria-label="Beat: Einstellungen"
            >
              <span className={`text-[15px] font-extrabold leading-none tracking-[0.06em] ${beatOn ? 'text-fg' : 'text-mute'}`}>BEAT</span>
              <span className="truncate font-mono text-[10px] text-mute">{project?.instrumental?.on ? 'OHNE GESANG' : ''}</span>
            </button>
            <div className="flex gap-[4px]">
              <HeadKey label="M" look="mute" on={beatMuted} aria="Beat stumm" onClick={() => studio.setLaneMuted(BEAT_ID, !beatMuted)} />
              <HeadKey label="S" look="solo" on={beatSolo} aria="Beat solo" onClick={() => studio.setLaneSolo(BEAT_ID, !beatSolo)} />
            </div>
          </div>
          <div className="relative" style={{ width: contentW, ...gridBg }} onPointerDown={onAreaDown} onPointerUp={(e) => onAreaUp(e)}>
            <canvas ref={canvasRef} className="pointer-events-none absolute left-0 top-0 block" />
            {!beatOn && (
              <span className="pointer-events-none sticky left-2 top-[4px] ml-2 inline-block font-mono text-[10px] font-bold tracking-[0.1em] text-warn">
                STUMM
              </span>
            )}
          </div>
        </div>

        {tracks.map(trackRow)}

        {/* Spur hinzufügen */}
        <div className="flex" style={{ height: 52 }}>
          <div className={`${headCls} items-center px-[6px]`} style={{ width: HEAD_W }}>
            <button
              type="button"
              disabled={rec.busy}
              onClick={props.onAddTrack}
              className="flex h-11 w-full items-center justify-center gap-[6px] rounded-hw border border-dashed border-line2 text-[14px] font-bold tracking-[0.06em] text-dim disabled:opacity-40"
            >
              <IconPlus size={16} /> SPUR
            </button>
          </div>
          <div style={{ width: contentW }} />
        </div>

        {/* Bereich (über alle Spuren) */}
        {regionBox && (
          <div
            className="pointer-events-none absolute bottom-0 border-x border-fg/50 bg-fg/[0.06]"
            style={{ left: HEAD_W + regionBox.left, width: Math.max(2, regionBox.right - regionBox.left), top: RULER_H }}
          />
        )}
        {/* laufende Aufnahme */}
        <div ref={recRef} className="pointer-events-none absolute hidden bg-rec/25" style={{ top: RULER_H + BEAT_H + tracks.findIndex((t) => t.id === rec.armed) * LANE_H + 2, height: LANE_H - 4 }} />
        {/* Abspielposition */}
        <div ref={headRef} className="pointer-events-none absolute left-0 top-0 z-10 h-full w-[2px] bg-[#F2F5F3]" style={{ transform: `translateX(${HEAD_W}px)` }} />
      </div>
    </div>
  )
}
