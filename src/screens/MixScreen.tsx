import { useEffect, useReducer, useRef, useState } from 'react'
import { fmtNum, isStale, positionAt } from '../analysis/flow'
import { formatTime } from '../audio/engine'
import type { MasterInfo } from '../dsp/loudness'
import { DELAY_NOTES, LOUDNESS_TARGETS, PRESETS, laneMix, presetSettings } from '../mix/presets'
import { renderMaster } from '../mix/render'
import { BEAT_ID, isAudible } from '../recording/takes'
import { scaleOf, type Studio } from '../state/useStudio'
import type { AutotuneMode, MixSettings, VocalFx, VocalLane } from '../storage/types'
import { Fader, SectionLabel, Segmented } from '../ui/controls'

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

export function MixScreen({ studio, initialChannel }: { studio: Studio; initialChannel?: string | null }) {
  const { project, audio, player, mix } = studio
  const beat = project?.beat
  const raw = project?.analysis
  const analysis = raw && beat && raw.fileId === beat.fileId ? raw : null
  const fresh = analysis && !isStale(analysis, beat) ? analysis : null
  const rec = project?.recording
  const tracks = studio.tracks
  const [selRaw, setSel] = useState<Channel>(initialChannel ?? tracks[0]?.id ?? 'beat')
  const sel: Channel = selRaw === 'beat' || tracks.some((t) => t.id === selRaw) ? selRaw : (tracks[0]?.id ?? 'beat')
  const selTrack = tracks.find((t) => t.id === sel)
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
          {project && beat ? 'Beat wird geladen …' : 'Lade zuerst im Reiter BEAT einen Beat und nimm im STUDIO auf. Hier stellst du dann Stimme und Beat ein.'}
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
  const trackOf = (lane: VocalLane) => tracks.find((t) => t.id === lane) ?? { id: lane, role: 'main' as const }
  const setFx = (lane: VocalLane, patch: Partial<VocalFx>) =>
    studio.updateMix((m) => {
      const cur = laneMix(m, trackOf(lane))
      return changed({ ...m, lanes: { ...m.lanes, [lane]: { ...cur, fx: { ...cur.fx, ...patch } } } })
    })
  const setLane = (lane: VocalLane, patch: { volume?: number; pan?: number }) =>
    studio.updateMix((m) => changed({ ...m, lanes: { ...m.lanes, [lane]: { ...laneMix(m, trackOf(lane)), ...patch } } }))
  const setBeat = (patch: Partial<MixSettings['beat']>) => studio.updateMix((m) => changed({ ...m, beat: { ...m.beat, ...patch } }))
  const applyPreset = (id: MixSettings['basePreset']) => {
    studio.checkpoint('Vorlage geladen')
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
          include: { beat: true, lanes: tracks.map((t) => t.id) },
          tracks,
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
  const selMix = selTrack ? laneMix(mix, selTrack) : null
  const laneFx = selMix ? selMix.fx : null

  return (
    <div className="flex flex-col pb-8">
      {/* Pegel am Ausgang (PLAY usw. ist unten in der Fußleiste) */}
      <div className="sticky top-0 z-10 flex flex-col gap-1 border-b border-line bg-ink px-4 pb-2 pt-2">
        <div className="flex items-baseline justify-between font-mono text-[11px] text-mute">
          <span>{pos && pos.bar > 0 ? `TAKT ${pos.bar}.${pos.beat}` : formatTime(Math.max(0, t - beat.trimStart))}</span>
          <span>{player.playing ? 'SPIELT' : 'GESTOPPT'}</span>
        </div>
        <OutMeter studio={studio} />
      </div>

      <div className="flex flex-col gap-[16px] px-4 pt-3">
        {!hasTakes && (
          <p className="m-0 rounded-hw border border-line bg-panel p-3 text-[15px] leading-snug text-dim">
            Noch keine Takes. Nimm im <span className="text-fg">STUDIO</span> auf. Den Beat kannst du hier schon einstellen.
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
          <p className="m-0 text-[13px] leading-snug text-mute">Namen antippen, um unten die Effekte einzustellen. M = stumm, S = nur diese Spur(en) hören.</p>
          {(['beat', ...tracks.map((l) => l.id)] as Channel[]).map((ch) => {
            const isBeat = ch === 'beat'
            const label = isBeat ? 'BEAT' : (tracks.find((l) => l.id === ch)?.name ?? 'SPUR')
            const vol = isBeat ? mix.beat.volume : laneMix(mix, trackOf(ch)).volume
            const id = isBeat ? BEAT_ID : ch
            const muted = !!rec?.muted.includes(id)
            const solo = !!rec?.solo?.includes(id)
            const audible = isAudible(rec, id)
            const n = isBeat ? 0 : takeCount(ch)
            const active = sel === ch
            return (
              <div key={ch} className={`grid grid-cols-[86px_1fr_88px] items-center gap-2 border-b border-line py-[3px] ${active ? 'bg-sigbg' : ''}`}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSel(ch)}
                  className={`flex h-11 min-w-0 flex-col items-start justify-center rounded-hw border px-2 text-left ${active ? 'border-sig' : 'border-line2'}`}
                >
                  <span className={`w-full truncate text-[15px] font-extrabold leading-none tracking-[0.06em] ${active ? 'text-sig' : 'text-fg'}`}>{label}</span>
                  <span className="font-mono text-[10px] text-mute">{isBeat ? (audible ? 'AN' : 'AUS') : n ? `${n} AKTIV` : 'LEER'}</span>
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
                  disabled={!audible}
                  onChange={(v) => (isBeat ? setBeat({ volume: v }) : setLane(ch, { volume: v }))}
                />
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    aria-pressed={muted}
                    aria-label={`${label} stumm`}
                    onClick={() => studio.setLaneMuted(id, !muted)}
                    className={`h-11 rounded-hw border border-b-[3px] font-mono text-[15px] font-bold ${muted ? 'border-warn bg-warn text-ink' : 'border-line2 bg-key text-dim'}`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    aria-pressed={solo}
                    aria-label={`${label} solo`}
                    onClick={() => studio.setLaneSolo(id, !solo)}
                    className={`h-11 rounded-hw border border-b-[3px] font-mono text-[15px] font-bold ${solo ? 'border-sigdark bg-sig text-ink' : 'border-line2 bg-key text-dim'}`}
                  >
                    S
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        {/* Effekte des gewählten Kanals */}
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between">
            <SectionLabel>EFFEKTE · {sel === 'beat' ? 'BEAT' : (selTrack?.name ?? 'SPUR')}</SectionLabel>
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
                  value={selMix!.pan}
                  min={-1}
                  max={1}
                  step={0.05}
                  center={0}
                  display={fmtPan(selMix!.pan)}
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
