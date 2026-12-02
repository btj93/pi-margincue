// Run: bun test ~/.pi/agent/extensions/pi-margincue/choices.test.ts
import { expect, test } from 'bun:test'
import { NONE_OPTION, toggleSelection } from './core/card'
import { decisionLine } from './core/decisions'

const ONE = { type: 'one' as const, options: ['CSV', 'PDF', 'Excel', NONE_OPTION] }
const MANY = { type: 'many' as const, options: ['email', 'SMS', 'push', NONE_OPTION] }

test('a single-choice row keeps one pick: picking another replaces it', () => {
  expect(toggleSelection(ONE, [0], 2)).toEqual([2])
  expect(toggleSelection(ONE, [2], 2)).toEqual([2])
})

test('a several-choice row toggles each option', () => {
  expect(toggleSelection(MANY, [0], 1)).toEqual([0, 1])
  expect(toggleSelection(MANY, [0, 1], 0)).toEqual([1])
})

test('none of the above is exclusive on a several-choice row', () => {
  expect(toggleSelection(MANY, [0, 1], 3)).toEqual([3])
  expect(toggleSelection(MANY, [3], 2)).toEqual([2])
})

test('a decision carries its question, its pick and what was not chosen', () => {
  const line = decisionLine({ statement: 'Export covers {}', option: 'the filtered rows', alternatives: ['the filtered rows', 'all rows'] })
  expect(line).toBe('Export covers the filtered rows. Not chosen: all rows.')
})

test('none of the above says the person wants something else', () => {
  const line = decisionLine({ statement: 'Export format', option: NONE_OPTION, alternatives: ['CSV', 'PDF', NONE_OPTION] })
  expect(line).toBe('Export format ___: none of the listed options (CSV; PDF). Choose something else, and say what you chose.')
})

test('options holding commas stay apart', () => {
  const line = decisionLine({ statement: 'Treat "all printers" as {}', option: 'printers of the same office',
    alternatives: ['printers of the same office', 'all printers, any location', 'printers of the same type'] })
  expect(line).toBe('Treat "all printers" as printers of the same office. Not chosen: all printers, any location; printers of the same type.')
})

test('a decision with no alternatives keeps the plain sentence', () => {
  expect(decisionLine({ statement: 'Export covers {}', option: 'all rows' })).toBe('Export covers all rows.')
})
