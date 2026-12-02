import { expect, mock, test } from 'bun:test'
import { DEFAULTS } from './settings'

mock.module('@earendil-works/pi-coding-agent', () => ({ getSettingsListTheme: () => ({}), getSelectListTheme: () => ({}) }))
mock.module('@earendil-works/pi-tui', () => ({
  getKeybindings: () => ({
    matches: (data: string, action: string) => data === ({ 'tui.input.tab': '\t', 'tui.select.confirm': '\r', 'tui.select.cancel': '\x1b' } as Record<string, string>)[action],
    getKeys: () => ['tab'],
  }),
  Input: class {
    focused = false
    private value = ''
    handleInput(data: string) { this.value += data }
    getValue() { return this.value }
    render() { return [this.value] }
    invalidate() {}
  },
  SelectList: class {
    onSelect?: (item: { value: string; label: string }) => void
    onCancel?: () => void
    private selected = 0
    constructor(private items: { value: string; label: string }[]) {}
    setSelectedIndex(index: number) { this.selected = index }
    getSelectedItem() { return this.items[this.selected] ?? null }
    render() { return this.items.map((item) => item.label) }
    handleInput(data: string) {
      if (data === '\x1b') this.onCancel?.()
      if (data === '\r') {
        const item = this.getSelectedItem()
        if (item) this.onSelect?.(item)
      }
    }
    invalidate() {}
  },
  SettingsList: class {},
  matchesKey: (data: string, key: string) => data === ({ escape: '\x1b', enter: '\r', down: '\x1b[B', up: '\x1b[A', left: '\x1b[D', right: '\x1b[C', 'ctrl+s': '\x13' } as Record<string, string>)[key],
  truncateToWidth: (text: string) => text,
  visibleWidth: (text: string) => text.length,
  wrapTextWithAnsi: (text: string) => [text],
}))
const { SettingsPanel } = await import('./panel')
const theme = { fg: (_color: string, text: string) => text, bg: (_color: string, text: string) => text, bold: (text: string) => text }

function panel(scoped: string[] = []) {
  let closed: boolean | undefined
  let saved = false
  let savedModel = ''
  const p = new SettingsPanel(DEFAULTS, ['general'], theme as never, (value) => { saved = true; savedModel = value.model }, (value) => { closed = value }, { scoped, all: ['anthropic/claude-haiku-5-5', 'openai/example'] })
  return { p, closed: () => closed, saved: () => saved, savedModel: () => savedModel, text: () => p.render(80).join('\n') }
}

test('unchanged settings close immediately; a reverted change is clean', () => {
  const h = panel()
  h.p.handleInput('\r')
  expect(h.text()).toContain('Unsaved changes')
  // Mode cycles through off, auto, quiet, enter.
  h.p.handleInput('\r'); h.p.handleInput('\r'); h.p.handleInput('\r')
  expect(h.text()).not.toContain('Unsaved changes')
  h.p.handleInput('\x1b')
  expect(h.closed()).toBe(false)
})

test('discard asks for confirmation and cancellation preserves changes', () => {
  const h = panel()
  h.p.handleInput('\r')
  h.p.handleInput('\x1b')
  expect(h.text()).toContain('Discard unsaved changes?')
  expect(h.closed()).toBeUndefined()
  h.p.handleInput('n')
  expect(h.text()).toContain('Unsaved changes')
  h.p.handleInput('\x1b')
  h.p.handleInput('y')
  expect(h.closed()).toBe(false)
  expect(h.saved()).toBe(false)
})

test('left and right cycle in both directions and wrap; reversing clears unsaved state', () => {
  const h = panel()
  h.p.handleInput('\x1b[D')
  expect(h.text()).toContain('‹ enter ›')
  expect(h.text()).toContain('Unsaved changes')
  h.p.handleInput('\x1b[C')
  expect(h.text()).toContain('‹ off ›')
  expect(h.text()).not.toContain('Unsaved changes')
  h.p.handleInput('\x1b[C')
  expect(h.text()).toContain('‹ auto ›')
})

test('model picker searches, stages selection and respects save', () => {
  const h = panel()
  for (let i = 0; i < 8; i++) h.p.handleInput('\x1b[B')
  h.p.handleInput('\r')
  expect(h.text()).toContain('Choose reading model')
  h.p.handleInput('openai')
  expect(h.text()).toContain('openai/example')
  expect(h.text()).not.toContain('anthropic/claude-haiku-5-5')
  h.p.handleInput('\r')
  expect(h.text()).toContain('Unsaved changes')
  h.p.handleInput('\x13')
  expect(h.savedModel()).toBe('openai/example')
})

test('tab switches model scope without clearing the search or staging a change', () => {
  const h = panel(['anthropic/claude-haiku-5-5'])
  for (let i = 0; i < 8; i++) h.p.handleInput('\x1b[B')
  h.p.handleInput('\r')
  expect(h.text()).toContain('anthropic/claude-haiku-5-5')
  expect(h.text()).not.toContain('openai/example')
  expect(h.text()).not.toContain('Search models')
  h.p.handleInput('example')
  expect(h.text()).toContain('No matching models')
  h.p.handleInput('\t')
  expect(h.text()).toContain('openai/example')
  expect(h.text()).not.toContain('anthropic/claude-haiku-5-5')
  expect(h.text()).not.toContain('Unsaved changes')
  h.p.handleInput('\t')
  expect(h.text()).toContain('No matching models')
  h.p.handleInput('\t')
  h.p.handleInput('\r')
  h.p.handleInput('\x13')
  expect(h.savedModel()).toBe('openai/example')
})

test('cancelling model picker leaves settings unchanged', () => {
  const h = panel()
  for (let i = 0; i < 8; i++) h.p.handleInput('\x1b[B')
  h.p.handleInput('\r')
  h.p.handleInput('\x1b')
  expect(h.text()).not.toContain('Unsaved changes')
})

test('saving closes without a discard prompt', () => {
  const h = panel()
  h.p.handleInput('\r')
  h.p.handleInput('\x13')
  expect(h.saved()).toBe(true)
  expect(h.closed()).toBe(true)
})
