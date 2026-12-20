/**
 * Songtext im Takt-Raster: baut aus Analyse (Abschnitte, Takte) und gespeichertem
 * Text die Blöcke, die der TEXT-Modus anzeigt. Auch für Teleprompter (Phase 4) gedacht.
 */
import type { BeatAnalysis, Lyrics, SectionKind } from '../storage/types'

/** Wohin eine Zeile schreibt: in einen Takt oder in den Hook-Baustein */
export type RowKey = { t: 'bar'; bar: number } | { t: 'hook'; idx: number }

export interface LyricRow {
  /** Taktnummer im Beat (0 = kein Takt, z.B. Baustein ohne Hook) */
  bar: number
  /** Anzeige links, z.B. „05“ */
  label: string
  key: RowKey
  text: string
}

export interface LyricBlock {
  id: string
  title: string
  kind: SectionKind | 'extra'
  startBar: number
  /** exklusiv */
  endBar: number
  /** nur bei Hooks: Nummer (1-basiert), eigener Text oder Baustein, Anzahl Hooks */
  hook?: { index: number; own: boolean; total: number }
  rows: LyricRow[]
}

export function emptyLyrics(): Lyrics {
  return { v: 1, bars: {}, hook: [], ownHooks: [], flow: 'normal' }
}

export const keyId = (k: RowKey) => (k.t === 'bar' ? `b${k.bar}` : `h${k.idx}`)

export function textOf(l: Lyrics, k: RowKey): string {
  return (k.t === 'bar' ? l.bars[String(k.bar)] : l.hook[k.idx]) ?? ''
}

export function setText(l: Lyrics, k: RowKey, text: string): Lyrics {
  if (k.t === 'bar') {
    const bars = { ...l.bars }
    if (text) bars[String(k.bar)] = text
    else delete bars[String(k.bar)]
    return { ...l, bars }
  }
  const hook = [...l.hook]
  while (hook.length <= k.idx) hook.push('')
  hook[k.idx] = text
  // leere Zeilen am Ende abschneiden
  while (hook.length && !hook[hook.length - 1]) hook.pop()
  return { ...l, hook }
}

const pad = (n: number) => String(n).padStart(2, '0')

function hasBarText(l: Lyrics, from: number, to: number) {
  for (let b = from; b < to; b++) if (l.bars[String(b)]) return true
  return false
}

/** Höchste Taktnummer mit Text */
function lastFilledBar(l: Lyrics): number {
  let max = 0
  for (const [k, v] of Object.entries(l.bars)) if (v && Number(k) > max) max = Number(k)
  return max
}

function barRows(l: Lyrics, from: number, to: number): LyricRow[] {
  const rows: LyricRow[] = []
  for (let b = from; b < to; b++) {
    const key: RowKey = { t: 'bar', bar: b }
    rows.push({ bar: b, label: pad(b), key, text: textOf(l, key) })
  }
  return rows
}

/**
 * Blöcke für die Anzeige. Ohne Analyse gibt es einen Block „TEXT“, der beim
 * Schreiben mitwächst. Text, der nicht mehr ins Raster passt (z.B. nach einer
 * Korrektur der Analyse), landet in „ÜBRIGE ZEILEN“, damit nichts verloren geht.
 */
export function buildBlocks(l: Lyrics, a: BeatAnalysis | null): LyricBlock[] {
  const blocks: LyricBlock[] = []
  let lastBar: number
  let hasBausteinHook = false

  if (!a) {
    lastBar = Math.max(16, Math.ceil((lastFilledBar(l) + 4) / 4) * 4)
    blocks.push({ id: 'text', title: 'TEXT', kind: 'part', startBar: 1, endBar: lastBar + 1, rows: barRows(l, 1, lastBar + 1) })
  } else {
    lastBar = a.barCount
    const sections = [...a.sections].sort((x, y) => x.startBar - y.startBar)
    const hooks = sections.filter((s) => s.kind === 'hook')
    let hookNo = 0
    let cursor = 1
    const pushPlain = (from: number, to: number, title: string, kind: SectionKind) => {
      if (to > from) blocks.push({ id: `${kind}-${from}`, title, kind, startBar: from, endBar: to, rows: barRows(l, from, to) })
    }
    for (const s of sections) {
      const start = Math.max(cursor, s.startBar)
      const end = Math.min(s.endBar, lastBar + 1)
      if (start > cursor) pushPlain(cursor, start, 'ZWISCHENTEIL', 'part')
      if (end <= start) continue
      if (s.kind === 'hook') {
        hookNo++
        // Eigener Text: vom Nutzer gewählt, oder es steht schon Text in diesen Takten
        // (z.B. ohne Beat geschrieben) – der darf nicht hinter dem Baustein verschwinden.
        const own = l.ownHooks.includes(s.startBar) || hasBarText(l, start, end)
        if (!own) hasBausteinHook = true
        const rows: LyricRow[] = []
        for (let b = start; b < end; b++) {
          const key: RowKey = own ? { t: 'bar', bar: b } : { t: 'hook', idx: b - start }
          rows.push({ bar: b, label: pad(b), key, text: textOf(l, key) })
        }
        blocks.push({
          id: `hook-${start}`,
          title: hooks.length > 1 ? `HOOK ${hookNo}` : 'HOOK',
          kind: 'hook',
          startBar: start,
          endBar: end,
          hook: { index: hookNo, own, total: hooks.length },
          rows,
        })
      } else {
        pushPlain(start, end, s.label, s.kind)
      }
      cursor = end
    }
    if (cursor <= lastBar) pushPlain(cursor, lastBar + 1, 'REST', 'part')
  }

  // Text hinter dem letzten Takt
  const extra = lastFilledBar(l)
  if (extra > lastBar) {
    blocks.push({
      id: 'extra',
      title: 'ÜBRIGE ZEILEN',
      kind: 'extra',
      startBar: lastBar + 1,
      endBar: extra + 1,
      rows: barRows(l, lastBar + 1, extra + 1),
    })
  }
  // Baustein mit Text, aber keine Hook (mehr), die ihn zeigt
  if (!hasBausteinHook && l.hook.some((t) => t)) {
    blocks.push({
      id: 'baustein',
      title: 'HOOK-BAUSTEIN',
      kind: 'extra',
      startBar: 0,
      endBar: 0,
      rows: l.hook.map((text, idx) => ({ bar: 0, label: `H${idx + 1}`, key: { t: 'hook', idx }, text })),
    })
  }
  return blocks
}

/**
 * Hook auf eigenen Text umschalten (übernimmt den Baustein als Start) oder zurück auf
 * Baustein. Beim Zurückschalten wird der eigene Text zum Baustein, falls es noch keinen
 * gibt, sonst wird er gelöscht (vorher in der Oberfläche nachfragen).
 */
export function setHookOwn(l: Lyrics, block: LyricBlock, own: boolean): Lyrics {
  if (!block.hook) return l
  const start = block.startBar
  const ownHooks = l.ownHooks.filter((b) => b !== start)
  if (!own) {
    const texts = block.rows.map((r) => l.bars[String(r.bar)] ?? '')
    const bars = { ...l.bars }
    for (const r of block.rows) delete bars[String(r.bar)]
    let hook = l.hook
    if (!l.hook.some(Boolean)) {
      hook = [...texts]
      while (hook.length && !hook[hook.length - 1]) hook.pop()
    }
    return { ...l, ownHooks, bars, hook }
  }
  let next: Lyrics = { ...l, ownHooks: [...ownHooks, start] }
  if (!hasBarText(l, block.startBar, block.endBar)) {
    block.rows.forEach((r, i) => {
      if (l.hook[i]) next = setText(next, { t: 'bar', bar: r.bar }, l.hook[i])
    })
  }
  return next
}

/** Würde „Als Baustein“ eigenen Text dieser Hook löschen? (dann nachfragen) */
export function bausteinWouldDelete(l: Lyrics, block: LyricBlock): boolean {
  if (!block.hook?.own || !l.hook.some(Boolean)) return false
  return block.rows.some((r, i) => (l.bars[String(r.bar)] ?? '') !== (l.hook[i] ?? '') && l.bars[String(r.bar)])
}

/** Ganzer Songtext als einfacher Text mit Abschnitts-Überschriften (zum Kopieren). */
export function lyricsToText(blocks: LyricBlock[]): string {
  const parts: string[] = []
  for (const b of blocks) {
    const lines = b.rows.map((r) => r.text.trim()).filter(Boolean)
    if (lines.length) parts.push(`[${b.title}]\n${lines.join('\n')}`)
  }
  return parts.join('\n\n')
}
