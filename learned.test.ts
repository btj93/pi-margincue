// Run: bun test ~/.pi/agent/extensions/pi-margincue/learned.test.ts
import { expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { countPick, loadLearned, saveLearned } from './learned'

test('the same pick counts up; another pick starts over', () => {
  let picks = countPick({}, 'fmt', 'CSV')
  picks = countPick(picks, 'fmt', 'csv')
  expect(picks['fmt']).toEqual({ label: 'csv', count: 2 })
  expect(countPick(picks, 'fmt', 'PDF')['fmt']).toEqual({ label: 'PDF', count: 1 })
})

test('picks are kept per project and survive a reload', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'mc-')), 'learned.json')
  await saveLearned(path, '/a', 'fmt', 'CSV')
  await saveLearned(path, '/a', 'fmt', 'CSV')
  await saveLearned(path, '/b', 'fmt', 'PDF')
  expect(loadLearned(path, '/a')).toEqual({ fmt: { label: 'CSV', count: 2 } })
  expect(loadLearned(path, '/b')).toEqual({ fmt: { label: 'PDF', count: 1 } })
})

test('simultaneous updates retain every count', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'mc-')), 'learned.json')
  await Promise.all(Array.from({ length: 12 }, () => saveLearned(path, '/a', 'fmt', 'CSV')))
  expect(loadLearned(path, '/a').fmt.count).toBe(12)
})
