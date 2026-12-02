import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'

test('startup lifecycle works in an isolated process', () => {
  // The fixture mocks Pi's host modules; a child prevents those mocks leaking into other test files.
  const result = spawnSync(process.execPath, ['test', './bench/startup.fixture.ts'], { cwd: import.meta.dir, encoding: 'utf8', timeout: 20000 })
  expect(result.status, result.stdout + result.stderr).toBe(0)
}, 25000)
