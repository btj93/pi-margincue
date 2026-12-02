// Run: bun test ~/.pi/agent/extensions/pi-margincue/widget.test.ts
import { expect, test } from 'bun:test'
import { MarginWidget, layout } from './widget'
import type { Line } from './widget'

const click = (x: number, y: number, extra: Record<string, unknown> = {}) =>
  ({ type: 'click', button: 'left', x, y, screenX: x, screenY: y, width: 80, height: 10, shift: false, alt: false, ctrl: false, ...extra }) as never

const options = (onPick: (i: number) => void): Line => ({
  indent: 4, stack: true,
  parts: [{ text: '    ' }, { text: '● 1 CSV', whole: true, style: (x) => `\x1b[1m${x}\x1b[0m`, onClick: () => onPick(0) },
    { text: '   ' }, { text: '○ 2 an Excel workbook', whole: true, onClick: () => onPick(1) }],
})

test('a line that fits stays one row; spans are counted in visible columns, not styled length', () => {
  const { rows, hits } = layout([options(() => {})], 80)
  expect(rows).toEqual(['    \x1b[1m● 1 CSV\x1b[0m   ○ 2 an Excel workbook'])
  expect(hits.map((h) => [h.line, h.from, h.to])).toEqual([[0, 4, 11], [0, 14, 35]])
})

test('options that do not fit go one per row, whole, at the indent', () => {
  const { rows, hits } = layout([options(() => {})], 24)
  expect(rows.map((r) => r.replace(/\x1b\[\d+m/g, ''))).toEqual(['    ● 1 CSV', '    ○ 2 an Excel workbook'.slice(0, 24)])
  expect(hits.map((h) => [h.line, h.from])).toEqual([[0, 4], [1, 4]])
})

test('long text wraps between words, with a hanging indent and no leading space', () => {
  const { rows } = layout([{ indent: 4, parts: [{ text: '› ' }, { text: 'format: Export the report as a CSV file' }] }], 20)
  expect(rows).toEqual(['› format: Export the', '    report as a CSV', '    file'])
  for (const row of rows) expect(row.length).toBeLessThanOrEqual(20)
})

test('a word longer than the row is cut to fit', () => {
  const { rows } = layout([{ indent: 2, parts: [{ text: 'x'.repeat(30) }] }], 10)
  expect(rows).toEqual(['x'.repeat(10)])
})

test('wide characters count as two columns when pi measures them', () => {
  const wide = (s: string) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)
  const { rows } = layout([{ indent: 2, parts: [{ text: 'レポート を 出力 する' }] }], 10, wide)
  for (const row of rows) expect(wide(row)).toBeLessThanOrEqual(10)
})

test('a click lands on the option on its own row after wrapping', () => {
  let picked = -1
  const widget = new MarginWidget([options((i) => { picked = i })])
  widget.render(24)
  expect(widget.handleMouse(click(6, 1))).toEqual({ handled: true })
  expect(picked).toBe(1)
  widget.render(80)
  widget.handleMouse(click(5, 0))
  expect(picked).toBe(0)
})

test('clicks off a span, other buttons and other event types are not taken', () => {
  let count = 0
  const widget = new MarginWidget([{ indent: 0, parts: [{ text: '2 PDF', onClick: () => { count++ } }] }])
  widget.render(80)
  expect(widget.handleMouse(click(9, 0))).toBeUndefined()
  expect(widget.handleMouse(click(0, 0, { button: 'right' }))).toBeUndefined()
  expect(widget.handleMouse(click(0, 0, { type: 'press' }))).toBeUndefined()
  expect(count).toBe(0)
})

test('layout is reused until width changes or the component is invalidated', () => {
  let calls = 0
  const widget = new MarginWidget([{ indent: 2, parts: [{ text: 'a model choice' }] }], (text) => { calls++; return text.length })
  const first = widget.render(80)
  const measured = calls
  expect(widget.render(80)).toBe(first)
  expect(calls).toBe(measured)
  widget.render(40)
  expect(calls).toBeGreaterThan(measured)
  const before = calls
  widget.invalidate()
  widget.render(40)
  expect(calls).toBeGreaterThan(before)
})
