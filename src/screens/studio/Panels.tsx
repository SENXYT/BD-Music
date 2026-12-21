/**
 * Bedienfelder unter der Spur-Ansicht – je nachdem, was gewählt ist:
 * Take (verschieben, anhören, andere Takes), Spur (Name, Lautstärke, Takes), Beat,
 * Bereich (Abschnitt) oder nichts (Anleitung, Mikro, Latenz).
 */
import { useEffect, useRef, useState } from 'react'
import { barSeconds, barStart, fmtNum, positionAt } from '../../analysis/flow'
import { formatTime } from '../../audio/engine'
import { laneMix } from '../../mix/presets'
import { clapShift, findClap } from '../../recording/clap'
import type { Mic } from '../../recording/mic'
import { BEAT_ID, ROLES, audibleSeconds, isAudible } from '../../recording/takes'
import type { Recorder } from '../../recording/useRecorder'
import type { Studio } from '../../state/useStudio'
import type { BeatAnalysis, Take, VocalRole, VocalTrack } from '../../storage'
import { Fader, SectionLabel, Segmented } from '../../ui/controls'
import { IconMic } from '../../ui/icons'
import { SectionEditor } from '../SectionEditor'

export const btn = 'h-11 rounded-hw border border-line2 bg-key px-2 text-[13px] font-bold tracking-[0.06em] disabled:opacity-40'

const fmtDb = (v: number) => (Math.abs(v) < 0.05 ? '0 dB' : `${v > 0 ? '+' : '−'}${fmtNum(Math.abs(Math.round(v * 10) / 10))} dB`)
const fmtPan = (v: number) => (Math.abs(v) < 0.03 ? 'MITTE' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)

function clockTime(ms: number) {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function Box({ children, title, right }: { children: React.ReactNode; title: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel>{title}</SectionLabel>
        {right && <span className="truncate font-mono text-[11px] text-mute">{right}</span>}
      </div>
      {children}
    </section>
  )
}

/** Pegelanzeige fürs Mikrofon (liest den Pegel selbst, ohne den ganzen Bildschirm neu zu zeichnen) */
export function LevelMeter({ mic, open }: { mic: Mic; open: boolean }) {
  const bar = useRef<HTMLSpanElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const [clip, setClip] = useState(false)
  useEffect(() => {
    if (!open) {
      if (bar.current) bar.current.style.width = '0'
      return
    }
    let raf = 0
    let shown = 0
    const loop = () => {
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

/** Mikro-Pegel mit Test-Taste */
export function MicRow({ rec }: { rec: Recorder }) {
  return (
    <div className="flex items-center gap-3">
      <LevelMeter mic={rec.mic} open={rec.micOpen} />
      <button
        type="button"
        disabled={rec.busy || rec.measuring}
        onClick={() => (rec.micOpen ? rec.closeMic() : void rec.openMic())}
        aria-pressed={rec.micOpen}
        className={`flex h-11 shrink-0 items-center gap-[6px] rounded-hw border px-3 text-[13px] font-bold tracking-[0.06em] disabled:opacity-40 ${
          rec.micOpen ? 'border-sig bg-key text-sig' : 'border-line2 bg-key text-dim'
        }`}
      >
        <IconMic size={18} /> {rec.micOpen || rec.recording ? 'MIKRO AN' : 'MIKRO TEST'}
      </button>
    </div>
  )
}

/** Takt-Auswahl mit − / + */
export function BarStepper(props: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const { label, value, min, max, onChange } = props
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="font-mono text-[10px] tracking-[0.1em] text-mute">{label}</span>
      <div className="grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-hw border border-line2">
        <button type="button" aria-label={`${label} kleiner`} disabled={value <= min} onClick={() => onChange(value - 1)} className="h-11 bg-key font-mono text-[18px] font-bold disabled:opacity-40">
          −
        </button>
        <span className="flex items-center justify-center border-x border-line2 font-mono text-[18px] font-bold">{String(value).padStart(2, '0')}</span>
        <button type="button" aria-label={`${label} größer`} disabled={value >= max} onClick={() => onChange(value + 1)} className="h-11 bg-key font-mono text-[18px] font-bold disabled:opacity-40">
          +
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Take

const FADES = [
  { s: 0, label: 'AUS' },
  { s: 0.05, label: 'KURZ' },
  { s: 0.3, label: 'MITTEL' },
  { s: 1, label: 'LANG' },
]
const nearestFade = (v: number) => FADES.reduce((a, f) => (Math.abs(f.s - v) < Math.abs(a.s - v) ? f : a)).s

export function ClipPanel(props: {
  studio: Studio
  rec: Recorder
  take: Take
  analysis: BeatAnalysis | null
  preview: string | null
  onPreview: (t: Take) => void
  onSelect: (takeId: string | null) => void
}) {
  const { studio, rec, take, analysis, preview } = props
  const track = studio.tracks.find((t) => t.id === take.lane)
  const name = `${track?.name ?? 'SPUR'} · TAKE ${take.no}`
  const recording = studio.project?.recording
  const [syncMsg, setSyncMsg] = useState<{ text: string; warn?: boolean } | null>(null)
  useEffect(() => {
    setSyncMsg(null)
  }, [take.id])
  const tNow = studio.player.currentTime
  const canSplit = tNow > take.in + 0.05 && tNow < take.out - 0.05
  const splitPos = analysis && canSplit ? positionAt(analysis, tNow) : null
  const splitLabel = splitPos ? `T ${splitPos.bar}.${splitPos.beat}` : formatTime(tNow, false)
  const busy = rec.busy
  const used = take.usedAt !== null
  const heard = recording ? (audibleSeconds(recording).get(take.id) ?? 0) : 0
  const partly = used && heard < take.out - take.in - 0.1
  const playingThis = preview === take.id && studio.player.playing
  const bar = analysis ? barSeconds(analysis) : 1
  const beatLen = analysis ? analysis.beatPeriod : 0.1
  const steps: { label: string; s: number }[] = analysis
    ? [
        { label: '◂ TAKT', s: -bar },
        { label: '◂ SCHLAG', s: -beatLen },
        { label: '◂ 10 MS', s: -0.01 },
        { label: '10 MS ▸', s: 0.01 },
        { label: 'SCHLAG ▸', s: beatLen },
        { label: 'TAKT ▸', s: bar },
      ]
    : [
        { label: '◂ 1 S', s: -1 },
        { label: '◂ 0,1 S', s: -0.1 },
        { label: '◂ 10 MS', s: -0.01 },
        { label: '10 MS ▸', s: 0.01 },
        { label: '0,1 S ▸', s: 0.1 },
        { label: '1 S ▸', s: 1 },
      ]
  const others = (recording?.takes ?? [])
    .filter((t) => t.lane === take.lane && t.id !== take.id && t.out > take.in + 0.05 && t.in < take.out - 0.05)
    .sort((a, b) => b.createdAt - a.createdAt)
  const pos = analysis ? positionAt(analysis, take.in) : null

  const syncClap = async () => {
    if (!analysis) return
    setSyncMsg({ text: 'Suche Klatscher …' })
    const buf = await studio.loadTake(take.fileId)
    if (!buf) return setSyncMsg({ text: 'Audio dieses Takes fehlt.', warn: true })
    const clap = findClap(buf.getChannelData(0), buf.sampleRate)
    if (!clap) return setSyncMsg({ text: 'Kein Klatscher am Anfang gefunden. Von Hand verschieben und anhören.', warn: true })
    const shift = clapShift(take.start + clap.at, analysis.firstDownbeat, barSeconds(analysis), 0)
    studio.nudgeTake(take.id, shift)
    const b = positionAt(analysis, take.start + shift + clap.at).bar
    setSyncMsg({ text: `Klatscher liegt jetzt auf Takt ${b}. Stimmt der Takt nicht: mit ◂ TAKT / TAKT ▸ korrigieren.` })
  }

  return (
    <Box
      title={name}
      right={
        <>
          {pos ? `T ${Math.max(1, pos.bar)} · ` : ''}
          {formatTime(take.out - take.in, false)} · {clockTime(take.createdAt)}
          {take.peak >= 0.99 && <span className="text-rec"> · ÜBERSTEUERT</span>}
        </>
      }
    >
      <div className="grid grid-cols-3 gap-2">
        <button type="button" disabled={busy} onClick={() => props.onPreview(take)} className={`${btn} ${playingThis ? 'border-sig text-sig' : ''}`}>
          {playingThis ? 'STOPP' : 'ANHÖREN'}
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={used}
          onClick={() => studio.chooseTake(take.id, !used)}
          className={`${btn} ${used ? 'border-sigdark bg-sig text-ink' : ''}`}
        >
          {used ? (partly ? 'AKTIV (TEILS)' : 'AKTIV') : 'NEHMEN'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (preview === take.id) studio.player.pause()
            props.onSelect(null)
            void studio.deleteTake(take.id)
            rec.setNotice({ text: `${name} gelöscht. Aus Versehen? Oben RÜCKGÄNGIG (Pfeil nach links).` })
          }}
          className={`${btn} text-warn`}
        >
          LÖSCHEN
        </button>
      </div>

      <div className="flex flex-col gap-1">
        <span className="font-mono text-[10px] tracking-[0.1em] text-mute">SCHNEIDEN</span>
        <button
          type="button"
          disabled={busy || !canSplit}
          onClick={() => {
            const at = studio.player.currentTime
            studio.player.pause()
            const right = studio.splitTake(take.id, at)
            setSyncMsg(
              right
                ? { text: 'Geteilt. Beide Teile sind eigene Takes: antippen, um einen zu löschen, zu verschieben oder auszublenden.' }
                : { text: 'Abspielposition liegt nicht im Take.', warn: true },
            )
          }}
          className={btn}
        >
          {canSplit ? `HIER TEILEN (${splitLabel})` : 'TEILEN: ABSPIELPOSITION IN DEN TAKE SETZEN'}
        </button>
        <div className="grid grid-cols-[92px_1fr] items-center gap-2">
          <span className="text-[13px] font-bold tracking-[0.06em] text-dim">EINBLENDEN</span>
          <Segmented
            ariaLabel="Einblenden"
            options={FADES.map((f) => ({ id: String(f.s), label: f.label }))}
            value={String(nearestFade(take.fadeIn ?? 0))}
            onChange={(v) => studio.setTakeFade(take.id, { fadeIn: Number(v) })}
            disabled={busy}
          />
          <span className="text-[13px] font-bold tracking-[0.06em] text-dim">AUSBLENDEN</span>
          <Segmented
            ariaLabel="Ausblenden"
            options={FADES.map((f) => ({ id: String(f.s), label: f.label }))}
            value={String(nearestFade(take.fadeOut ?? 0))}
            onChange={(v) => studio.setTakeFade(take.id, { fadeOut: Number(v) })}
            disabled={busy}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="font-mono text-[10px] tracking-[0.1em] text-mute">VERSCHIEBEN · ODER TAKE ZIEHEN</span>
        <div className="grid grid-cols-3 gap-2">
          {steps.map((st) => (
            <button key={st.label} type="button" disabled={busy} onClick={() => studio.nudgeTake(take.id, st.s)} className={`${btn} font-mono`}>
              {st.label}
            </button>
          ))}
        </div>
        {analysis && (
          <button type="button" disabled={busy} onClick={() => void syncClap()} className={btn}>
            AN KLATSCHER AUSRICHTEN
          </button>
        )}
        {syncMsg && <p className={`m-0 text-[13px] leading-snug ${syncMsg.warn ? 'text-warn' : 'text-sig'}`}>{syncMsg.text}</p>}
        <p className="m-0 text-[12px] leading-snug text-mute">
          Klingt der Take zu früh oder zu spät: verschieben, dann ANHÖREN.
          {partly && ' Teilweise verdeckt: ein neuerer Take liegt darüber.'}
        </p>
      </div>

      {others.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-[10px] tracking-[0.1em] text-mute">ANDERE TAKES AN DIESER STELLE</span>
          {others.map((o) => {
            const on = o.usedAt !== null
            const pl = preview === o.id && studio.player.playing
            return (
              <div key={o.id} className="grid grid-cols-[1fr_96px_96px] items-center gap-2 border-b border-line py-1">
                <span className="truncate text-[15px] font-bold">
                  TAKE {o.no} <span className="font-mono text-[11px] font-normal text-mute">{formatTime(o.out - o.in, false)} · {clockTime(o.createdAt)}</span>
                </span>
                <button type="button" disabled={busy} onClick={() => props.onPreview(o)} className={`${btn} ${pl ? 'border-sig text-sig' : ''}`}>
                  {pl ? 'STOPP' : 'ANHÖREN'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    studio.chooseTake(o.id, true)
                    props.onSelect(o.id)
                  }}
                  className={`${btn} ${on ? 'border-sig text-sig' : ''}`}
                >
                  {on ? 'TEILS AKTIV' : 'NEHMEN'}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </Box>
  )
}

// ---------------------------------------------------------------- Spur

export function TrackPanel(props: {
  studio: Studio
  rec: Recorder
  track: VocalTrack
  preview: string | null
  onPreview: (t: Take) => void
  onSelectTake: (id: string) => void
  onClose: () => void
  onMix: (id: string) => void
}) {
  const { studio, rec, track } = props
  const [name, setName] = useState(track.name)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    setName(track.name)
    setConfirm(false)
  }, [track.id, track.name])
  const lm = laneMix(studio.mix, track)
  const takes = (studio.project?.recording?.takes ?? []).filter((t) => t.lane === track.id).sort((a, b) => a.in - b.in)
  const role = ROLES.find((r) => r.id === track.role)
  const setLane = (patch: { volume?: number; pan?: number }) =>
    studio.updateMix((m) => ({ ...m, preset: 'custom', lanes: { ...m.lanes, [track.id]: { ...laneMix(m, track), ...patch } } }))

  return (
    <Box title={`SPUR · ${track.name}`} right={role?.long.toUpperCase()}>
      <div className="flex gap-2">
        <input
          value={name}
          aria-label="Spurname"
          maxLength={16}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => studio.renameTrack(track.id, name)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="h-11 min-w-0 flex-1 rounded-hw border border-line bg-panel px-3 text-[16px] uppercase text-fg outline-none focus:border-sig"
        />
        <button type="button" className={`${btn} px-3`} disabled={rec.busy} onClick={() => rec.setArmed(track.id)}>
          {rec.armed === track.id ? '● AUFNAHME HIER' : 'HIER AUFNEHMEN'}
        </button>
      </div>
      <Fader label="LAUTSTÄRKE" value={lm.volume} min={-24} max={6} step={0.5} center={0} display={fmtDb(lm.volume)} onChange={(v) => setLane({ volume: v })} />
      <Fader label="PANORAMA" value={lm.pan} min={-1} max={1} step={0.05} center={0} display={fmtPan(lm.pan)} onChange={(v) => setLane({ pan: v })} />
      <button type="button" className={btn} onClick={() => props.onMix(track.id)}>
        EFFEKTE DIESER SPUR (MIX)
      </button>

      <div className="flex flex-col gap-1">
        <span className="font-mono text-[10px] tracking-[0.1em] text-mute">
          {takes.length} {takes.length === 1 ? 'TAKE' : 'TAKES'} AUF DIESER SPUR
        </span>
        {takes.map((t) => {
          const pl = props.preview === t.id && studio.player.playing
          return (
            <div key={t.id} className="grid grid-cols-[1fr_88px_80px] items-center gap-2 border-b border-line py-1">
              <button type="button" onClick={() => props.onSelectTake(t.id)} className="min-w-0 truncate text-left text-[15px] font-bold">
                TAKE {t.no}{' '}
                <span className="font-mono text-[11px] font-normal text-mute">
                  {t.fromBar ? `T ${t.fromBar} · ` : ''}
                  {formatTime(t.out - t.in, false)}
                </span>
              </button>
              <button type="button" disabled={rec.busy} onClick={() => props.onPreview(t)} className={`${btn} ${pl ? 'border-sig text-sig' : ''}`}>
                {pl ? 'STOPP' : 'ANHÖREN'}
              </button>
              <span className={`text-center font-mono text-[11px] font-bold ${t.usedAt !== null ? 'text-sig' : 'text-mute'}`}>
                {t.usedAt !== null ? 'AKTIV' : 'AUS'}
              </span>
            </div>
          )
        })}
      </div>

      <button
        type="button"
        disabled={rec.busy}
        onClick={() => {
          if (!confirm) return setConfirm(true)
          props.onClose()
          void studio.deleteTrack(track.id)
          rec.setNotice({ text: `Spur ${track.name} gelöscht.` })
        }}
        className={`${btn} ${confirm ? 'border-warn text-warn' : 'text-dim'}`}
      >
        {confirm ? `WIRKLICH? ${takes.length ? `${takes.length} TAKES WEG` : ''}` : 'SPUR LÖSCHEN'}
      </button>
    </Box>
  )
}

// ---------------------------------------------------------------- Beat

export function BeatPanel({ studio, onBeat }: { studio: Studio; onBeat: () => void }) {
  const mix = studio.mix
  const inst = studio.project?.instrumental
  return (
    <Box title="SPUR · BEAT" right={isAudible(studio.project?.recording, BEAT_ID) ? 'ZU HÖREN' : 'STUMM'}>
      <Fader
        label="LAUTSTÄRKE"
        value={mix.beat.volume}
        min={-24}
        max={6}
        step={0.5}
        center={0}
        display={fmtDb(mix.beat.volume)}
        onChange={(v) => studio.updateMix((m) => ({ ...m, preset: 'custom', beat: { ...m.beat, volume: v } }))}
      />
      {studio.hasInstrumental && inst && (
        <Segmented
          ariaLabel="Beat oder Instrumental"
          options={[
            { id: 'orig', label: 'ORIGINAL' },
            { id: 'inst', label: 'OHNE GESANG' },
          ]}
          value={inst.on ? 'inst' : 'orig'}
          onChange={(v) => studio.setInstrumentalOn(v === 'inst')}
          disabled={studio.recBusy}
        />
      )}
      <button type="button" className={btn} onClick={onBeat}>
        BEAT ÄNDERN · ZUSCHNEIDEN · ANALYSE
      </button>
      <p className="m-0 text-[13px] leading-snug text-mute">
        M = stumm. Läuft der Beat beim Aufnehmen auf einem anderen Handy (z.B. weil die Kopfhörer hier nicht gehen), den Beat hier stumm
        schalten.
      </p>
    </Box>
  )
}

// ---------------------------------------------------------------- Bereich

export function RegionPanel({ studio, rec, analysis }: { studio: Studio; rec: Recorder; analysis: BeatAnalysis }) {
  const r = rec.region!
  const idx = analysis.sections.findIndex((s) => s.startBar === r.from && s.endBar === r.to)
  const title = idx >= 0 ? analysis.sections[idx].label : `TAKT ${r.from}–${r.to - 1}`
  const len = barStart(analysis, r.to) - barStart(analysis, r.from)
  return (
    <Box title={`BEREICH · ${title}`} right={`${r.to - r.from} TAKTE · ${formatTime(len, false)}`}>
      <div className="grid grid-cols-2 gap-2">
        <BarStepper label="VON TAKT" value={r.from} min={1} max={analysis.barCount} onChange={(v) => rec.setRegion({ from: v, to: Math.max(r.to, v + 1) })} />
        <BarStepper label="BIS TAKT" value={r.to - 1} min={1} max={analysis.barCount} onChange={(v) => rec.setRegion({ from: Math.min(r.from, v), to: v + 1 })} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={studio.player.loop}
          onClick={() => studio.player.setLoop(!studio.player.loop)}
          className={`${btn} ${studio.player.loop ? 'border-sig text-sig' : ''}`}
        >
          {studio.player.loop ? 'LOOP AN' : 'IN SCHLEIFE HÖREN'}
        </button>
        <button type="button" className={`${btn} text-dim`} disabled={rec.busy} onClick={() => rec.setRegion(null)}>
          BEREICH AUFHEBEN
        </button>
      </div>
      <p className="m-0 text-[13px] leading-snug text-mute">
        REC nimmt genau diesen Bereich auf: ein Takt Vorzähler, am Ende stoppt es von selbst. Für Punch-in nur die Takte wählen, die neu
        sollen.
      </p>
      {idx >= 0 && (
        <div className="flex flex-col gap-1 border-t border-line pt-2">
          <span className="font-mono text-[10px] tracking-[0.1em] text-mute">ABSCHNITT ÄNDERN</span>
          <SectionEditor
            studio={studio}
            analysis={analysis}
            only={idx}
            onChanged={(next, focus) => {
              const s = next[focus]
              if (s) rec.setRegion({ from: s.startBar, to: s.endBar })
            }}
          />
        </div>
      )}
      <SectionsFold studio={studio} analysis={analysis} />
    </Box>
  )
}

/** Aufklappbar: alle Abschnitte bearbeiten, löschen, selbst einteilen */
function SectionsFold({ studio, analysis }: { studio: Studio; analysis: BeatAnalysis }) {
  const [open, setOpen] = useState(false)
  const manual = !!analysis.manualSections?.length
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center justify-between border-b border-line2 text-left"
      >
        <span className="text-[15px] font-extrabold tracking-[0.1em]">ALLE ABSCHNITTE</span>
        <span className="font-mono text-[11px] text-mute">
          {analysis.sections.length} · {manual ? 'SELBST EINGETEILT' : 'AUTOMATISCH'} {open ? '▴' : '▾'}
        </span>
      </button>
      {open && <SectionEditor studio={studio} analysis={analysis} />}
    </div>
  )
}

// ---------------------------------------------------------------- Neue Spur

export function AddTrackPanel({ onAdd, onCancel }: { onAdd: (r: VocalRole) => void; onCancel: () => void }) {
  return (
    <Box title="NEUE SPUR">
      <div className="flex flex-col gap-2">
        {ROLES.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onAdd(r.id)}
            className="hw-key flex min-h-[52px] flex-col items-start justify-center rounded-hw border border-b-[3px] border-line2 bg-key px-3 text-left"
          >
            <span className="text-[16px] font-extrabold tracking-[0.08em]">{r.label}</span>
            <span className="text-[12px] leading-tight text-mute">{r.hint}</span>
          </button>
        ))}
        <button type="button" onClick={onCancel} className={`${btn} text-dim`}>
          ABBRECHEN
        </button>
      </div>
    </Box>
  )
}

// ---------------------------------------------------------------- Nichts gewählt

const CLICK_LEVELS = [
  { v: 0.35, label: 'LEISE' },
  { v: 1, label: 'MITTEL' },
  { v: 1.8, label: 'LAUT' },
]

export function HomePanel({ studio, rec, analysis }: { studio: Studio; rec: Recorder; analysis: BeatAnalysis | null }) {
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupMsg, setSetupMsg] = useState<{ text: string; warn?: boolean } | null>(null)
  const hasTakes = (studio.project?.recording?.takes.length ?? 0) > 0
  const lat = rec.latencySec
  const t = studio.player.currentTime
  const beat = studio.project?.beat

  return (
    <div className="flex flex-col gap-4">
      {rec.external ? (
        <Box title="BEAT AUF ANDEREM HANDY" right="BEAT HIER STUMM">
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-[15px] leading-snug text-dim">
            <li>
              Auf dem anderen Handy denselben Beat öffnen, Kopfhörer dort einstecken. Startpunkt:{' '}
              <span className="font-mono text-fg">{formatTime(Math.max(0, t), false)}</span> (wie die Position hier
              {analysis ? `, Takt ${Math.max(1, positionAt(analysis, t).bar)}` : ''}).
            </li>
            <li>
              Hier <span className="text-rec">REC</span> drücken, dann sofort den Beat dort starten. Die Aufnahme läuft ohne Vorzähler.
            </li>
            <li>
              Vor dem Rappen <span className="text-fg">einmal laut auf die EINS klatschen</span>.
            </li>
            <li>STOP drücken. Die App legt den Take am Klatscher genau auf den Beat.</li>
          </ol>
          <p className="m-0 text-[13px] leading-snug text-mute">
            Danach Beat wieder an (M aus) und anhören. Passt etwas nicht: Take antippen und verschieben.
          </p>
        </Box>
      ) : (
        !hasTakes && (
          <Box title="SO NIMMST DU AUF">
            <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-[15px] leading-snug text-dim">
              <li>
                Rote Taste <span className="text-rec">●</span> an einer Spur = darauf wird aufgenommen. Mehr Spuren mit + SPUR.
              </li>
              <li>Oben einen Abschnitt antippen (z.B. PART 1) – oder die Abspielposition setzen.</li>
              <li>
                Unten <span className="text-rec">REC</span> drücken: ein Takt Vorzähler, dann los. Kopfhörer tragen.
              </li>
            </ol>
          </Box>
        )
      )}

      <MicRow rec={rec} />

      {analysis && <SectionsFold studio={studio} analysis={analysis} />}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          aria-expanded={setupOpen}
          onClick={() => setSetupOpen(!setupOpen)}
          className="flex min-h-11 items-center justify-between border-b border-line2 text-left"
        >
          <span className="text-[15px] font-extrabold tracking-[0.1em]">EINRICHTUNG</span>
          <span className="font-mono text-[11px] text-mute">
            LATENZ {Math.round(lat * 1000)} MS · {rec.latency?.source === 'measured' ? 'GEMESSEN' : rec.latency ? 'VON HAND' : 'GESCHÄTZT'}{' '}
            {setupOpen ? '▴' : '▾'}
          </span>
        </button>
        {setupOpen && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[15px] leading-snug text-dim">
              <span className="text-fg">Kopfhörer tragen</span>, sonst nimmt das Mikro den Beat mit auf.{' '}
              {rec.mic.native
                ? 'Bluetooth geht auch: Die App nimmt im Musik-Modus mit dem Handy-Mikro auf, der Beat bleibt in voller Qualität.'
                : 'Am besten mit Kabel.'}
            </p>
            <p className="m-0 text-[15px] leading-snug text-dim">
              <span className="text-fg">Latenz</span> = Verzögerung zwischen dem, was du hörst, und dem Mikro. Sie wird von jeder Aufnahme
              abgezogen, damit der Take auf dem Beat liegt.
            </p>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[14px] leading-snug text-dim">
              <li>
                <span className="text-fg">Bluetooth:</span> MITKLATSCHEN. Kopfhörer auf, 4 tiefe Klicks zählen ein, dann bei jedem hohen
                Klick einmal klatschen (12-mal), genau im Takt, den du hörst.
              </li>
              <li>
                <span className="text-fg">Ohne Kopfhörer / Kabel:</span> AUTOMATISCH. Kopfhörer abziehen, Lautstärke mittel bis laut,
                leise sein – die App spielt 8 Klicks und hört sie selbst.
              </li>
            </ul>
            {rec.mic.bluetooth && rec.latency?.source !== 'measured' && (
              <p className="m-0 text-[14px] leading-snug text-warn">Bluetooth erkannt: bitte einmal MITKLATSCHEN, sonst liegen Takes zu spät.</p>
            )}
            {rec.clapBeat !== null && (
              <div role="status" className="flex flex-col items-center gap-1 rounded-hw border border-line2 bg-panel py-3">
                <span className="font-mono text-[11px] tracking-[0.12em] text-mute">
                  {rec.clapBeat < rec.clapCountIn ? 'EINZÄHLEN – NOCH NICHT KLATSCHEN' : 'JETZT MITKLATSCHEN'}
                </span>
                <span className={`font-mono text-[40px] font-bold leading-none ${rec.clapBeat < rec.clapCountIn ? 'text-dim' : 'text-sig'}`}>
                  {rec.clapBeat < 0
                    ? '…'
                    : rec.clapBeat < rec.clapCountIn
                      ? rec.clapBeat + 1
                      : Math.min(rec.clapBeat - rec.clapCountIn + 1, rec.clapTotal - rec.clapCountIn)}
                </span>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={rec.busy || rec.measuring}
                onClick={async () => {
                  setSetupMsg({ text: 'Kopfhörer auf – gleich geht es los.' })
                  setSetupMsg(await rec.measure('clap'))
                }}
                className={btn}
              >
                {rec.measuring && rec.clapBeat !== null ? 'KLATSCHEN …' : 'MITKLATSCHEN'}
              </button>
              <button
                type="button"
                disabled={rec.busy || rec.measuring}
                onClick={async () => {
                  setSetupMsg({ text: 'Messe … bitte leise sein.' })
                  setSetupMsg(await rec.measure('auto'))
                }}
                className={btn}
              >
                {rec.measuring && rec.clapBeat === null ? 'MESSE …' : 'AUTOMATISCH'}
              </button>
            </div>
            <div className="grid grid-cols-[1fr_56px_56px] items-center gap-2">
              <span className="font-mono text-[13px] text-dim">
                LATENZ <span className="text-[17px] font-bold text-fg">{Math.round(lat * 1000)} MS</span>
              </span>
              <button
                type="button"
                disabled={rec.busy || rec.measuring}
                aria-label="Latenz 5 Millisekunden kleiner"
                onClick={() => rec.saveLatency({ ms: Math.max(rec.mic.native ? -100 : 0, Math.round(lat * 1000) - 5), source: 'manual' })}
                className={`${btn} font-mono text-[15px]`}
              >
                −5
              </button>
              <button
                type="button"
                disabled={rec.busy || rec.measuring}
                aria-label="Latenz 5 Millisekunden größer"
                onClick={() => rec.saveLatency({ ms: Math.min(600, Math.round(lat * 1000) + 5), source: 'manual' })}
                className={`${btn} font-mono text-[15px]`}
              >
                +5
              </button>
            </div>
            {setupMsg && <p className={`m-0 text-[15px] leading-snug ${setupMsg.warn ? 'text-warn' : 'text-sig'}`}>{setupMsg.text}</p>}
            <p className="m-0 text-[13px] leading-snug text-mute">
              Klingen neue Takes zu spät: Latenz größer (+). Zu früh: kleiner (−). Gilt für neue Takes.
            </p>
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] tracking-[0.1em] text-mute">KLICK + VORZÄHLER</span>
              <Segmented
                ariaLabel="Lautstärke von Klick und Vorzähler"
                options={CLICK_LEVELS.map((c) => ({ id: String(c.v), label: c.label }))}
                value={String(CLICK_LEVELS.reduce((a, c) => (Math.abs(c.v - rec.clickVolume) < Math.abs(a.v - rec.clickVolume) ? c : a)).v)}
                onChange={(id) => rec.setClickVolume(Number(id))}
              />
            </div>
            {analysis && beat && (
              <p className="m-0 font-mono text-[11px] text-mute">
                {fmtNum(analysis.bpm)} BPM · {fmtNum(barSeconds(analysis), 2)} S/TAKT · AUFNAHME {rec.mic.native ? 'APP (MUSIK-MODUS)' : 'BROWSER'} · MONO WAV
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
