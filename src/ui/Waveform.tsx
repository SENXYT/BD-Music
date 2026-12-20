import { useEffect, useRef } from 'react'
import { formatTime } from '../audio/engine'

const BAR = 2
const GAP = 1
const HANDLE_HIT = 22
const C = {
  bg: '#0C150F',
  wave: '#2C5E42',
  played: '#3BE37A',
  outside: '#15271D',
  head: '#F2F5F3',
  handle: '#3BE37A',
}

interface Props {
  peaks: Float32Array
  duration: number
  trimStart: number
  trimEnd: number
  /** liefert die aktuelle Abspielposition (wird pro Frame abgefragt) */
  getTime: () => number
  playing: boolean
  /** Position im Pausenzustand – löst Neuzeichnen aus */
  cursor: number
  onSeek: (t: number) => void
  onTrim: (start: number, end: number) => void
  onTrimDone: () => void
  height?: number
}

/** Wellenform mit Playhead, Tippen zum Springen und Zieh-Griffen für den Zuschnitt. */
export function Waveform(p: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const propsRef = useRef(p)
  propsRef.current = p
  const drag = useRef<null | 'start' | 'end' | 'seek'>(null)
  const height = p.height ?? 170

  // Zeichnen
  useEffect(() => {
    const canvas = canvasRef.current!
    const wrap = wrapRef.current!
    let raf = 0
    let width = 0

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      width = wrap.clientWidth
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      canvas.getContext('2d')!.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const draw = () => {
      const { peaks, duration, trimStart, trimEnd, getTime } = propsRef.current
      const g = canvas.getContext('2d')!
      g.fillStyle = C.bg
      g.fillRect(0, 0, width, height)
      if (!duration) return
      const n = Math.floor(width / (BAR + GAP))
      const t = getTime()
      const mid = height / 2
      const maxH = height - 14
      for (let i = 0; i < n; i++) {
        const a = Math.floor((i / n) * peaks.length)
        const b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length))
        let v = 0
        for (let k = a; k < b; k++) if (peaks[k] > v) v = peaks[k]
        const barTime = ((i + 0.5) / n) * duration
        const inside = barTime >= trimStart && barTime <= trimEnd
        g.fillStyle = !inside ? C.outside : barTime <= t ? C.played : C.wave
        const h = Math.max(2, v * maxH)
        g.fillRect(i * (BAR + GAP), mid - h / 2, BAR, h)
      }
      const x = (s: number) => (s / duration) * width
      // Zuschnitt-Griffe
      for (const [s, dir] of [
        [trimStart, 1],
        [trimEnd, -1],
      ] as const) {
        const hx = Math.round(x(s))
        g.fillStyle = C.handle
        g.fillRect(dir === 1 ? hx : hx - 2, 0, 2, height)
        g.fillRect(dir === 1 ? hx : hx - 10, 0, 10, 16)
        g.fillRect(dir === 1 ? hx : hx - 10, height - 16, 10, 16)
      }
      // Playhead
      g.fillStyle = C.head
      g.fillRect(Math.round(x(t)) - 1, 0, 2, height)
    }

    const loop = () => {
      draw()
      if (propsRef.current.playing || drag.current) raf = requestAnimationFrame(loop)
    }

    resize()
    loop()
    const ro = new ResizeObserver(() => {
      resize()
      draw()
    })
    ro.observe(wrap)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [p.peaks, p.duration, p.trimStart, p.trimEnd, p.playing, p.cursor, height])

  const timeAt = (clientX: number) => {
    const r = wrapRef.current!.getBoundingClientRect()
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width))
    return f * p.duration
  }

  const onDown = (e: React.PointerEvent) => {
    if (!p.duration) return
    const r = wrapRef.current!.getBoundingClientRect()
    const px = e.clientX - r.left
    const sx = (p.trimStart / p.duration) * r.width
    const ex = (p.trimEnd / p.duration) * r.width
    const ds = Math.abs(px - sx)
    const de = Math.abs(px - ex)
    if (ds < HANDLE_HIT || de < HANDLE_HIT) drag.current = ds <= de ? 'start' : 'end'
    else drag.current = 'seek'
    ;(e.target as Element).setPointerCapture(e.pointerId)
    onMove(e)
  }

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const t = timeAt(e.clientX)
    const minLen = 1
    if (d === 'seek') p.onSeek(t)
    else if (d === 'start') p.onTrim(Math.min(t, p.trimEnd - minLen), p.trimEnd)
    else p.onTrim(p.trimStart, Math.max(t, p.trimStart + minLen))
  }

  const onUp = () => {
    if (drag.current === 'start' || drag.current === 'end') p.onTrimDone()
    drag.current = null
  }

  // Zeitlineal
  const steps = [1, 2, 5, 10, 15, 30, 60, 120]
  const step = steps.find((s) => p.duration / s <= 7) ?? 300
  const ticks: number[] = []
  for (let s = 0; s < p.duration; s += step) ticks.push(s)

  return (
    <div className="flex flex-col">
      <div
        ref={wrapRef}
        className="relative overflow-hidden rounded-hw border border-line"
        style={{ height, touchAction: 'none' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        role="slider"
        tabIndex={0}
        aria-label="Wellenform: tippen zum Springen, grüne Griffe ziehen zum Zuschneiden"
        aria-valuemin={0}
        aria-valuemax={Math.round(p.duration)}
        aria-valuenow={Math.round(p.getTime())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') p.onSeek(p.getTime() + 5)
          if (e.key === 'ArrowLeft') p.onSeek(p.getTime() - 5)
        }}
      >
        <canvas ref={canvasRef} className="block" />
      </div>
      <div className="relative mt-[3px] h-[14px]">
        {ticks.map((s) => (
          <span
            key={s}
            className="absolute top-0 border-l border-[#2F5A42] pl-[3px] font-mono text-[10px] leading-[14px] text-mute"
            style={{ left: `${(s / p.duration) * 100}%` }}
          >
            {formatTime(s, false)}
          </span>
        ))}
      </div>
    </div>
  )
}
