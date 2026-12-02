// Run: bun test ~/.pi/agent/extensions/pi-margincue/settings.test.ts
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULTS, fieldsFor, fromText, loadSettings, parseBinding, parseKeyId, parseKeys, parseSettings, saveSettings, settingsPath, toText } from './settings'

const PROFILES = ['general', 'product']

test('settings stay within the selected Pi agent directory', () => {
  expect(settingsPath('/tmp/custom-agent')).toBe('/tmp/custom-agent/margincue.json')
})

test('a missing file gives the defaults, and the default mode is off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-'))
  expect(loadSettings(join(dir, 'nope.json'), PROFILES)).toEqual(DEFAULTS)
  expect(DEFAULTS.mode).toBe('off')
})

test('an unreadable file gives the defaults', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-'))
  const path = join(dir, 'margincue.json')
  writeFileSync(path, '{ not json')
  expect(loadSettings(path, PROFILES)).toEqual(DEFAULTS)
})

test('a bad value falls back to its default; good values are kept', () => {
  const parsed = parseSettings({ mode: 'loud', send: 'picked', sketch: 'yes', language: 'auto', profile: 'nope' }, PROFILES)
  expect(parsed).toEqual({ ...DEFAULTS, send: 'picked', language: 'auto' })
})

test('the old on mode reads as auto; the new enter mode is kept', () => {
  expect(parseSettings({ mode: 'on' }, PROFILES).mode).toBe('auto')
  expect(parseSettings({ mode: 'enter' }, PROFILES).mode).toBe('enter')
})

test('a known profile is kept, an unknown one falls back', () => {
  expect(parseSettings({ profile: 'product' }, PROFILES).profile).toBe('product')
  expect(parseSettings({ profile: 'ml-research' }, PROFILES).profile).toBe('general')
})

test('a model without a provider falls back; a trace path is kept as text', () => {
  expect(parseSettings({ model: 'haiku' }, PROFILES).model).toBe(DEFAULTS.model)
  expect(parseSettings({ model: 'openai/gpt-x' }, PROFILES).model).toBe('openai/gpt-x')
  expect(parseSettings({ trace: '/tmp/trace.log' }, PROFILES).trace).toBe('/tmp/trace.log')
  expect(parseSettings({ trace: 5 }, PROFILES).trace).toBe('')
})

test('save then load gives back the same settings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-'))
  const path = join(dir, 'nested', 'margincue.json')
  const next = { ...DEFAULTS, mode: 'quiet' as const, send: 'picked' as const, read: 'key' as const, sketch: true, profile: 'product', trace: '/x/t.log' }
  saveSettings(path, next)
  expect(loadSettings(path, PROFILES)).toEqual(next)
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(next)
})

test('booleans read as on and off in the panel, and back; text is kept as typed', () => {
  expect(toText('sketch', true)).toBe('on')
  expect(toText('sketch', false)).toBe('off')
  expect(fromText('sketch', 'on')).toBe(true)
  expect(fromText('sketch', 'off')).toBe(false)
  expect(fromText('send', 'picked')).toBe('picked')
  expect(fromText('model', 'anthropic/claude-sonnet-5-5')).toBe('anthropic/claude-sonnet-5-5')
})

test('choice fields list the values the settings accept; text fields have none', () => {
  const fields = fieldsFor(PROFILES)
  expect(fields.mode.values).toEqual(['off', 'auto', 'quiet', 'enter'])
  expect(fields.send.values).toEqual(['open', 'picked'])
  expect(parseSettings({ send: 'all' }, PROFILES).send).toBe('open')
  expect(fields.read.values).toEqual(['auto', 'key'])
  expect(fields.language.values).toEqual(['en', 'auto'])
  expect(fields.profile.values).toEqual(PROFILES)
  expect(fields.model.values).toBeUndefined()
  expect(fields.trace.values).toBeUndefined()
  for (const id of Object.keys(fields) as (keyof typeof fields)[]) {
    expect(fields[id].description.length).toBeGreaterThan(0)
  }
})

test('keys: a string or a list, normalised; bad keys dropped; none left gives the default', () => {
  const keys = parseKeys({ card: 'Ctrl+K', up: ['k', 'up'], down: 'j, down', next: 'pagedown', drop: 'banana' })
  expect(keys.card).toEqual(['ctrl+k'])
  expect(keys.up).toEqual(['k', 'up'])
  expect(keys.down).toEqual(['j', 'down'])
  expect(keys.next).toEqual(['pageDown'])
  expect(keys.drop).toEqual(['x'])
  expect(keys.back).toEqual(['escape', 'enter'])
})

test('keys pressed while typing need a modifier or an f-key; card keys may be bare', () => {
  expect(parseBinding('card', 'c')).toEqual(['ctrl+shift+c', 'alt+c'])
  expect(parseBinding('card', ['c', 'f2'])).toEqual(['f2'])
  expect(parseBinding('read', 'enter')).toEqual(['ctrl+shift+r', 'alt+r'])
  expect(parseBinding('own', 'e')).toEqual(['e'])
})

test('key ids follow pi syntax', () => {
  expect(parseKeyId('alt+shift+X')).toBe('alt+shift+x')
  expect(parseKeyId('alt+alt+x')).toBeNull()
  expect(parseKeyId('meta+x')).toBeNull()
  expect(parseKeyId('f12')).toBe('f12')
  expect(parseKeyId('/')).toBe('/')
})

test('keys survive a save and a load', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'mc-')), 'margincue.json')
  const keys = parseKeys({ card: 'ctrl+k', own: 'e' })
  saveSettings(path, { ...DEFAULTS, keys })
  expect(loadSettings(path, PROFILES).keys).toEqual(keys)
})
