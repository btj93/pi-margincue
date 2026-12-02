// The MarginCue widget: lines of styled parts, laid out for the width pi gives at render time, with spans
// a left click acts on. Types only from pi-tui, so this file runs under bun test.

import type { Component, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui'

/** One piece of a line. `whole` keeps it on one row (an option); other text wraps between words. */
export type Part = { text: string; style?: (text: string) => string; onClick?: () => void; whole?: boolean }

/**
 * A logical line. Wrapped rows start `indent` columns in. A `stack` line (a row's options) that does not fit
 * puts each of its whole parts on a row of its own instead, dropping the spacing between them.
 */
export type Line = { parts: Part[]; indent: number; stack?: boolean }

/** A clickable span: row index and the columns it covers. */
export type Hit = { line: number; from: number; to: number; onClick: () => void }

/** Terminal columns of a text. pi passes its own, which counts wide characters as two. */
export type Measure = (text: string) => number

const blank = (part: Part) => !part.onClick && part.text.trim() === ''

/** The longest prefix of `text` that fits in `width` columns. */
function cut(text: string, width: number, measure: Measure): string {
  let out = ''
  for (const ch of text) {
    if (measure(out + ch) > width) break
    out += ch
  }
  return out
}

/** Lays the lines out for `width` columns: the rows to draw, and where each clickable piece landed. */
export function layout(lines: Line[], width: number, measure: Measure = (s) => s.length): { rows: string[]; hits: Hit[] } {
  const rows: string[] = []
  const hits: Hit[] = []
  let row = ''
  let col = 0
  /** The current row continues a wrapped line. */
  let wrapped = false
  const put = (text: string, part: Part) => {
    if (part.onClick) hits.push({ line: rows.length, from: col, to: col + measure(text), onClick: part.onClick })
    row += part.style ? part.style(text) : text
    col += measure(text)
  }
  const newRow = (indent: number) => {
    rows.push(row)
    row = ' '.repeat(indent)
    col = indent
    wrapped = true
  }

  for (const line of lines) {
    row = ''
    col = 0
    wrapped = false
    const room = Math.max(1, width - line.indent)
    const total = line.parts.reduce((sum, part) => sum + measure(part.text), 0)
    if (line.stack && total > width) {
      // One option per row: the line's own spacing goes, and each row starts at the indent.
      let first = true
      for (const part of line.parts) {
        if (blank(part)) continue
        if (!first) newRow(line.indent)
        else { row = ' '.repeat(line.indent); col = line.indent }
        first = false
        put(cut(part.text, room, measure), part)
      }
      rows.push(row)
      continue
    }
    // Spacing waits for the next word: it is drawn only when that word stays on the same row.
    let space = ''
    let spacePart: Part = { text: '' }
    for (const part of line.parts) {
      const tokens = part.whole ? [part.text] : part.text.split(/(\s+)/).filter((token) => token !== '')
      for (const token of tokens) {
        if (/^\s+$/.test(token)) {
          if (!(wrapped && col === line.indent)) {
            space += token
            spacePart = part
          }
          continue
        }
        const w = measure(token)
        const gap = measure(space)
        if (col + gap + w > width && col > line.indent) newRow(line.indent)
        else if (space) put(cut(space, width - col, measure), spacePart)
        space = ''
        put(w > width - col ? cut(token, width - col, measure) : token, part)
      }
    }
    rows.push(row)
  }
  return { rows, hits }
}

export class MarginWidget implements Component {
  private hits: Hit[] = []
  private cachedWidth: number | undefined
  private cachedRows: readonly string[] | undefined

  constructor(private readonly lines: Line[], private readonly measure?: Measure) {}

  render(width: number): readonly string[] {
    if (this.cachedRows && this.cachedWidth === width) return this.cachedRows
    const laid = layout(this.lines, width, this.measure)
    this.hits = laid.hits
    this.cachedWidth = width
    this.cachedRows = laid.rows
    return laid.rows
  }

  invalidate(): void {
    this.cachedWidth = undefined
    this.cachedRows = undefined
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'click' || event.button !== 'left') return undefined
    const hit = this.hits.find((h) => h.line === event.y && event.x >= h.from && event.x < h.to)
    if (!hit) return undefined
    hit.onClick()
    return { handled: true }
  }
}
