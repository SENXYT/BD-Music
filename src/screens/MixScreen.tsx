import { useEffect, useReducer, useRef, useState } from 'react'
import { fmtNum, isStale, positionAt } from '../analysis/flow'
import { formatTime } from '../audio/engine'
import type { MasterInfo } from '../dsp/loudness'
import { DELAY_NOTES, LOUDNESS_TARGETS, PRESETS, presetSettings } from '../mix/presets'
import { renderMaster } from '../mix/render'
import { LANES } from '../recording/takes'
import { scaleOf, type Studio } from '../state/useStudio'
import type { AutotuneMode, MixSettings, VocalFx, VocalLane } from '../storage/types'
import { Fader, HwKey, SectionLabel, Segmented } from '../ui/controls'
import { IconLoop, IconPause, IconPlay, IconToStart } from '../ui/icons'

type Channel = 'beat' | VocalLane

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'B', 'H']

const fmtDb = (v: number) => (Math.abs(v) < 0.05 ? '0 dB' : `${v > 0 ? '+' : '−'}${fmtNum(Math.abs(Math.round(v * 10) / 10))} dB`)
const fmtPct = (v: number) => `${Math.round(v * 100)} %`
const fmtPan = (v: number) => (Math.abs(v) < 0.03 ? 'MITTE' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)

/** Pegelanzeige am Ausgang (liest selbst, ohne den Bildschirm neu zu zeichnen) */
function OutMeter({ studio }: { studio: Studio }) {
  const bar = useRef<HTMLSpanElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const playing = studio.player.playing
  useEffect(() => {
    if (!playing) {
      if (bar.current) bar.current.style.width = '0'
      if (label.current) label.current.textContent = ''
      return
    }
    let raf = 0
    let shown = 0
    const loop = () => {
      const g = studio.player.mixGraph
      shown = Math.max(g ? g.peak() : 0, shown * 0.92)
      const db = 20 * Math.log10(shown + 1e-6)
      const pct = Math.max(0, Math.min(1, (db + 36) / 36))
      if (bar.current) {
        bar.current.style.width = `${pct * 100}%`
        bar.current.style.backgroundColor = db > -1.5 ? '#FFA12B' : '#3BE37A'
      }
      if (label.current) {
        const gr = g?.limiterGr ?? 0
        label.current.textContent = `${shown > 0.001 ? Math.round(db) : '-∞'} dB${gr > 0.5 ? ` · LIMIT −${Math.round(gr)}` : ''}`
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [studio, playing])
  return (
    <div className="flex flex-col gap-[3px]">
      <div className="flex justify-between font-mono text-[10px] tracking-[0.1em] text-mute">
        <span>AUSGANG</span>
        <span ref={label} />
      </div>
      <div className="h-[8px] overflow-hidden rounded-[2px] border border-line bg-wavebg" aria-hidden="true">
        <span ref={bar} className="block h-full" style={{ width: 0 }} />
      </div>
    </div>
  )
}

export function MixScreen({ studio }: { studio: Studio }) {
  const { project, audio, player, mix } = studio
  const beat = project?.beat
  const raw = project?.analysis
  const analysis = raw && beat && raw.fileId === beat.fileId ? raw : null
  const fresh = analysis && !isStale(analysis, beat) ? analysis : null
  const rec = project?.recording
  const [sel, setSel] = useState<Channel>('main')
  const [, tick] = useReducer((x: number) => x + 1, 0)
  const [measuring, setMeasuring] = useState(false)
  const [measured, setMeasured] = useState<MasterInfo | null>(null)
  const [notice, setNotice] = useState<{ text: string; warn?: boolean } | null>(null)

  useEffect(() => {
    if (!player.playing) return
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [player.playing])

  if (!project || !beat || !audio) {
    return (
      <div className="flex flex-col gap-3 px-4 py-6">
        <h2 className="m-0 text-[28px] font-extrabold tracking-[0.06em]">MIX</h2>
        <p className="m-0 text-[17px] text-dim">
          {project && beat ? 'Beat wird geladen …' : 'Lade zuerst im BEAT-Modus einen Beat und nimm im REC-Modus auf. Hier stellst du dann Stimme und Beat ein.'}
        </p>
      </div>
    )
  }

  const takeCount = (l: VocalLane) => rec?.takes.filter((t) => t.lane === l && t.usedAt !== null).length ?? 0
  const hasTakes = (rec?.takes.length ?? 0) > 0
  const t = player.currentTime
  const pos = fresh && player.playing ? positionAt(fresh, t) : null
  const sc = scaleOf(project)
  const keyLabel = analysis ? analysis.key.label : null

  // ---- Ändern
  const changed = (m: MixSettings): MixSettings => ({ ...m, preset: 'custom' })
  const setFx = (lane: VocalLane, patch: Partial<VocalFx>) =>
    studio.updateMix((m) => changed({ ...m, lanes: { ...m.lanes, [lane]: { ...m.lanes[lane], fx: { ...m.lanes[lane].fx, ...patch } } } }))
  const setLane = (lane: VocalLane, patch: { volume?: number; pan?: number }) =>
    studio.updateMix((m) => changed({ ...m, lanes: { ...m.lanes, [lane]: { ...m.lanes[lane], ...patch } } }))
  const setBeat = (patch: Partial<MixSettings['beat']>) => studio.updateMix((m) => changed({ ...m, beat: { ...m.beat, ...patch } }))
  const applyPreset = (id: MixSettings['basePreset']) => {
    studio.updateMix((m) => presetSettings(id, m.master))
    setNotice({ text: `Vorlage ${PRESETS.find((p) => p.id === id)!.label} geladen. Du kannst jetzt alles weiter anpassen.` })
  }

  const measure = async () => {
    setMeasuring(true)
    setNotice({ text: 'Song wird durchgerechnet … (dauert ein paar Sekunden)' })
    try {
      const clips = await studio.collectClips()
      const r = await renderMaster(
        {
          beat: studio.beatBuffer ?? audio.buffer,
          range: { start: beat.trimStart, end: beat.trimEnd },
          clips,
          mix,
          bpm: analysis?.bpm ?? null,
          include: { beat: true, lanes: ['main', 'double', 'adlib'] },
          tail: 0.5,
        },
        mix.master.target ?? -14,
      )
      setMeasured(r.info)
      studio.updateMix((m) => ({ ...m, master: { ...m.master, gainDb: r.info.gainDb, measuredLufs: r.info.lufsBefore } }))
      setNotice(null)
    } catch (e) {
      setNotice({ text: `Fehler beim Messen: ${(e as Error).message}`, warn: true })
    }
    setMeasuring(false)
  }

  const preset = PRESETS.find((p) => p.id === mix.basePreset)!
  const laneFx = sel !== 'beat' ? mix.lanes[sel].fx : null

  return (
    <div className="flex flex-col pb-8">
      {/* Transport */}
      <div className="sticky top-0 z-10 flex flex-col gap-2 border-b border-line bg-ink px-4 pb-2 pt-3">
        <div className="flex items-start gap-[10px]">
          <HwKey label="ANFANG" icon={<IconToStart />} onClick={() => player.seek(player.range.start)} />
          <HwKey
            label={player.playing ? 'PAUSE' : 'PLAY'}
            icon={player.playing ? <IconPause size={24} /> : <IconPlay size={24} />}
            variant="primary"
            wide
            onClick={() => player.toggle()}
          />
          <HwKey label="LOOP" icon={<IconLoop />} variant="toggle" active={player.loop} onClick={() => player.setLoop(!player.loop)} />
          <div className="flex min-w-0 flex-1 flex-col items-end justify-center self-stretch pb-[18px] font-mono">
            <span className="text-[10px] tracking-[0.12em] text-mute">{pos && pos.bar > 0 ? 'TAKT' : 'ZEIT'}</span>
            <span className="text-[22px] font-bold leading-none">
              {pos && pos.bar > 0 ? `${pos.bar}.${pos.beat}` : formatTime(Math.max(0, t - beat.trimStart))}
            </span>
          </div>
        </div>
        <OutMeter studio={studio} />
      </div>

      <div className="flex flex-col gap-[16px] px-4 pt-3">
        {!hasTakes && (
          <p className="m-0 rounded-hw border border-line bg-panel p-3 text-[15px] leading-snug text-dim">
            Noch keine Takes. Nimm im <span className="text-rec">REC</span>-Modus auf. Den Beat kannst du hier schon einstellen.
          </p>
        )}

        {/* Vorlagen */}
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <SectionLabel>VORLAGE</SectionLabel>
            <span className="font-mono text-[11px] text-mute">
              {preset.label}
              {mix.preset === 'custom' ? ' · GEÄNDERT' : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {PRESETS.map((p) => {
              const on = mix.preset === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => applyPreset(p.id)}
                  className={`flex min-h-[52px] flex-col items-start justify-center rounded-hw border border-b-[3px] px-3 text-left ${
                    on ? 'border-sigdark bg-sig text-ink' : mix.basePreset === p.id ? 'border-sig bg-key text-fg' : 'border-line2 bg-key text-fg'
                  }`}
                >
                  <span className="text-[16px] font-extrabold tracking-[0.08em]">{p.label}</span>
                  <span className={`text-[12px] leading-tight ${on ? 'text-ink' : 'text-mute'}`}>{p.hint}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Kanäle: Lautstärke + Stumm */}
        <div className="flex flex-col gap-1">
          <SectionLabel>KANÄLE</SectionLabel>
          <p className="m-0 text-[13px] leading-snug text-mute">Namen antippen, um unten die Effekte des Kanals einzustellen.</p>
          {(['beat', ...LANES.map((l) => l.id)] as Channel[]).map((ch) => {
            const isBeat = ch === 'beat'
            const label = isBeat ? 'BEAT' : LANES.find((l) => l.id === ch)!.label
            const vol = isBeat ? mix.beat.volume : mix.lanes[ch].volume
            const muted = !isBeat && !!rec?.muted.includes(ch)
            const n = isBeat ? 0 : takeCount(ch)
            const active = sel === ch
            return (
              <div key={ch} className={`grid grid-cols-[78px_1fr_52px] items-center gap-2 border-b border-line py-[3px] ${active ? 'bg-sigbg' : ''}`}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSel(ch)}
                  className={`flex h-11 flex-col items-start justify-center rounded-hw border px-2 text-left ${active ? 'border-sig' : 'border-line2'}`}
                >
                  <span className={`text-[15px] font-extrabold leading-none tracking-[0.08em] ${active ? 'text-sig' : 'text-fg'}`}>{label}</span>
                  {!isBeat && <span className="font-mono text-[10px] text-mute">{n ? `${n} AKTIV` : 'LEER'}</span>}
                </button>
                <Fader
                  label=""
                  ariaLabel={`Lautstärke ${label}`}
                  value={vol}
                  min={-24}
                  max={6}
                  step={0.5}
                  center={0}
                  display={fmtDb(vol)}
                  disabled={muted}
                  onChange={(v) => (isBeat ? setBeat({ volume: v }) : setLane(ch, { volume: v }))}
                />
                {isBeat ? (
                  <span />
                ) : (
                  <button
                    type="button"
                    aria-pressed={!muted}
                    aria-label={`${label} ${muted ? 'ist stumm' : 'ist zu hören'}`}
                    onClick={() => studio.setLaneMuted(ch, !muted)}
                    className={`h-11 rounded-hw border text-[11px] font-bold tracking-[0.06em] ${muted ? 'border-line2 text-mute' : 'border-sig text-sig'}`}
                  >
                    {muted ? 'STUMM' : 'AN'}
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {/* Effekte des gewählten Kanals */}
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between">
            <SectionLabel>EFFEKTE · {sel === 'beat' ? 'BEAT' : LANES.find((l) => l.id === sel)!.label}</SectionLabel>
            <span className="font-mono text-[10px] text-mute">DOPPELT TIPPEN = MITTE</span>
          </div>
          {sel === 'beat' ? (
            <>
              <Fader label="BASS" value={mix.beat.low} min={-12} max={12} step={0.5} center={0} display={fmtDb(mix.beat.low)} onChange={(v) => setBeat({ low: v })} />
              <Fader
                label="PLATZ FÜR STIMME"
                value={mix.beat.space}
                min={0}
                max={1}
                step={0.05}
                display={fmtPct(mix.beat.space)}
                onChange={(v) => setBeat({ space: v })}
              />
              <p className="m-0 text-[13px] leading-snug text-mute">
                „Platz für Stimme“ senkt die Mitten im Beat etwas ab, damit die Stimme besser durchkommt.
              </p>
            </>
          ) : (
            laneFx && (
              <>
                <Fader label="LOW-CUT" value={laneFx.lowCut} min={20} max={300} step={5} display={`${Math.round(laneFx.lowCut)} HZ`} onChange={(v) => setFx(sel, { lowCut: v })} />
                <Fader label="TIEFEN" value={laneFx.low} min={-12} max={12} step={0.5} center={0} display={fmtDb(laneFx.low)} onChange={(v) => setFx(sel, { low: v })} />
                <Fader label="MITTEN" value={laneFx.mid} min={-12} max={12} step={0.5} center={0} display={fmtDb(laneFx.mid)} onChange={(v) => setFx(sel, { mid: v })} />
                <Fader label="HÖHEN" value={laneFx.high} min={-12} max={12} step={0.5} center={0} display={fmtDb(laneFx.high)} onChange={(v) => setFx(sel, { high: v })} />
                <Fader label="KOMPRESSOR" value={laneFx.comp} min={0} max={1} step={0.05} display={fmtPct(laneFx.comp)} onChange={(v) => setFx(sel, { comp: v })} />
                <Fader label="DE-ESSER" value={laneFx.deess} min={0} max={1} step={0.05} display={fmtPct(laneFx.deess)} onChange={(v) => setFx(sel, { deess: v })} />
                <Fader label="HALL" value={laneFx.reverb} min={0} max={1} step={0.02} display={fmtPct(laneFx.reverb)} onChange={(v) => setFx(sel, { reverb: v })} />
                <Fader label="ECHO" value={laneFx.delay} min={0} max={1} step={0.02} display={fmtPct(laneFx.delay)} onChange={(v) => setFx(sel, { delay: v })} />
                <Fader
                  label="PANORAMA"
                  value={mix.lanes[sel].pan}
                  min={-1}
                  max={1}
                  step={0.05}
                  center={0}
                  display={fmtPan(mix.lanes[sel].pan)}
                  onChange={(v) => setLane(sel, { pan: v })}
                />
                <div className="mt-2 flex flex-col gap-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] font-bold tracking-[0.08em] text-dim">AUTOTUNE</span>
                    <span className="font-mono text-[11px] text-mute">
                      {studio.autotuneBusy > 0 ? (
                        <span className="text-warn">BERECHNE {studio.autotuneBusy} …</span>
                      ) : sc.mode === 'chromatic' ? (
                        'ALLE 12 TÖNE'
                      ) : (
                        `TONART ${keyLabel ?? `${NOTE_NAMES[sc.tonic]}`}`
                      )}
                    </span>
                  </div>
                  <Segmented<AutotuneMode>
                    ariaLabel="Autotune"
                    options={[
                      { id: 'off', label: 'AUS' },
                      { id: 'soft', label: 'SANFT' },
                      { id: 'hard', label: 'HART' },
                    ]}
                    value={laneFx.autotune}
                    onChange={(v) => setFx(sel, { autotune: v })}
                  />
                  <p className="m-0 text-[13px] leading-snug text-mute">
                    Zieht die Stimme auf die Töne der Tonart{analysis ? '' : ' (ohne Beat-Analyse auf alle 12 Töne)'}. SANFT = natürlich, HART =
                    deutlicher Effekt. Beim ersten Einschalten wird jeder Take kurz berechnet.
                  </p>
                </div>
              </>
            )
          )}
        </div>

        {/* Raum */}
        <div className="flex flex-col gap-1">
          <SectionLabel>RAUM</SectionLabel>
          <Fader
            label="HALL-GRÖSSE"
            value={mix.reverbSize}
            min={0}
            max={1}
            step={0.05}
            display={mix.reverbSize < 0.3 ? 'KLEIN' : mix.reverbSize < 0.65 ? 'MITTEL' : 'GROSS'}
            onChange={(v) => studio.updateMix((m) => changed({ ...m, reverbSize: v }))}
          />
          <div className="grid grid-cols-[92px_1fr] items-center gap-2">
            <span className="text-[13px] font-bold tracking-[0.08em] text-dim">ECHO IM TAKT</span>
            <Segmented
              ariaLabel="Echo-Abstand"
              options={DELAY_NOTES.map((d) => ({ id: d.id, label: d.label }))}
              value={mix.delayNote}
              onChange={(v) => studio.updateMix((m) => changed({ ...m, delayNote: v }))}
            />
          </div>
          {!analysis && <p className="m-0 text-[13px] text-mute">Ohne Beat-Analyse läuft das Echo mit 120 BPM.</p>}
        </div>

        {/* Master */}
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <SectionLabel>MASTER · LAUTHEIT</SectionLabel>
            <span className="font-mono text-[11px] text-mute">
              {mix.master.measuredLufs !== null ? `GEMESSEN ${fmtNum(Math.round(mix.master.measuredLufs * 10) / 10)} LUFS` : 'NOCH NICHT GEMESSEN'}
            </span>
          </div>
          <Segmented
            ariaLabel="Ziel-Lautheit"
            options={LOUDNESS_TARGETS.map((l) => ({ id: l.id, label: l.label }))}
            value={mix.master.target}
            onChange={(v) => studio.updateMix((m) => ({ ...m, master: { ...m.master, target: v } }))}
          />
          <p className="m-0 text-[13px] leading-snug text-mute">
            {LOUDNESS_TARGETS.find((l) => l.id === mix.master.target)?.hint}. Beim Export wird der Song genau auf diese Lautheit gebracht, Spitzen
            bleiben unter −1 dB (Limiter).
          </p>
          <button
            type="button"
            disabled={measuring}
            onClick={() => void measure()}
            className="h-11 rounded-hw border border-line2 bg-key text-[14px] font-bold tracking-[0.06em] disabled:opacity-40"
          >
            {measuring ? 'MESSE …' : 'LAUTHEIT PRÜFEN'}
          </button>
          {measured && (
            <div className="grid grid-cols-2 gap-y-1 rounded-hw border border-line bg-panel p-3 font-mono text-[12px]">
              <span className="text-mute">MIX VORHER</span>
              <span className="text-right">{fmtNum(Math.round(measured.lufsBefore * 10) / 10)} LUFS</span>
              <span className="text-mute">ANHEBUNG</span>
              <span className="text-right">{fmtDb(measured.gainDb)}</span>
              <span className="text-mute">LIMITER</span>
              <span className={`text-right ${measured.limiterDb > 6 ? 'text-warn' : ''}`}>−{fmtNum(Math.round(measured.limiterDb * 10) / 10)} dB</span>
              <span className="text-mute">ERGEBNIS</span>
              <span className="text-right text-sig">{fmtNum(Math.round(measured.lufs * 10) / 10)} LUFS</span>
              {measured.limiterDb > 6 && (
                <span className="col-span-2 mt-1 font-ui text-[13px] leading-snug text-warn">
                  Der Limiter muss stark arbeiten. Klingt es gequetscht: Ziel -14 wählen.
                </span>
              )}
            </div>
          )}
          <p className="m-0 text-[13px] leading-snug text-mute">
            Nach dem Messen klingt auch die Wiedergabe hier ungefähr so laut wie der Export.
          </p>
        </div>

        {notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-hw border border-line bg-panel p-3">
            <span className={`text-[15px] leading-snug ${notice.warn ? 'text-warn' : 'text-dim'}`}>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="h-8 shrink-0 px-2 font-mono text-[11px] text-dim">
              OK
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => applyPreset(mix.basePreset)}
          className="h-11 rounded-hw border border-line text-[14px] font-semibold tracking-[0.06em] text-dim"
        >
          ALLES AUF {preset.label} ZURÜCKSETZEN
        </button>
      </div>
    </div>
  )
}
