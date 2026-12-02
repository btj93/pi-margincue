import { expect, mock, spyOn, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const agentDir = mkdtempSync(join(tmpdir(), 'margincue-startup-'))
mock.module('@earendil-works/pi-coding-agent', () => ({
  getAgentDir: () => agentDir,
  getSettingsListTheme: () => ({}),
  getSelectListTheme: () => ({}),
}))
mock.module('@earendil-works/pi-tui', () => ({
  isKeyRelease: () => false,
  isKittyProtocolActive: () => false,
  matchesKey: (data: string, id: string) => data === id,
  parseKey: (data: string) => data,
  visibleWidth: (text: string) => text.length,
  Input: class {}, SelectList: class {}, SettingsList: class {},
  truncateToWidth: (text: string) => text,
  wrapTextWithAnsi: (text: string) => [text],
}))

const extension = (await import('../index')).default
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const theme = { fg: (_color: string, text: string) => text, bg: (_color: string, text: string) => text, bold: (text: string) => text }
function setup(mode: 'off' | 'enter') {
  writeFileSync(join(agentDir, 'margincue.json'), JSON.stringify({ mode, refs: false, read: 'key' }))
  const handlers = new Map<string, (event: never, ctx: never) => unknown>()
  const pi = { on: (event: string, handler: (event: never, ctx: never) => unknown) => handlers.set(event, handler), registerCommand: () => {} }
  let draft = ''
  let widget: string[] = []
  let keyHandler: ((data: string) => unknown) | undefined
  const ctx = {
    cwd: agentDir, hasUI: true,
    ui: {
      theme, getEditorText: () => draft, onTerminalInput: (handler: (data: string) => unknown) => { keyHandler = handler; return () => {} }, notify: () => {},
      setWidget: (_key: string, factory?: () => { render: (width: number) => readonly string[] }) => {
        widget = factory ? [...factory().render(80)] : []
      },
    },
    sessionManager: { getLeafId: () => null, getBranch: () => [] },
    modelRegistry: { getAvailable: () => [], find: () => undefined },
  }
  extension(pi as never)
  const fire = async (name: string, event: unknown = {}) => handlers.get(name)?.(event as never, ctx as never)
  return { fire, setDraft: (text: string) => { draft = text }, widget: () => widget.join('\n'), key: (data: string) => keyHandler?.(data) }
}

test('disabled startup does not initialize the widget', async () => {
  const h = setup('off')
  await h.fire('session_start')
  await wait(30)
  expect(h.widget()).toBe('')
  await h.fire('session_shutdown')
})

test('a draft typed during initialization is replayed', async () => {
  const h = setup('enter')
  await h.fire('session_start')
  h.setDraft('Add an export button for the report please.')
  for (let i = 0; i < 100 && !h.widget().includes('Enter reads'); i++) await wait(10)
  expect(h.widget()).toContain('Enter reads the draft')
  await h.fire('session_shutdown')
})

test('an immediate submission initializes before it is processed', async () => {
  const h = setup('enter')
  await h.fire('session_start')
  const text = 'Add an export button for the report please.'
  h.setDraft(text)
  await h.fire('input', { text, source: 'interactive' })
  expect(h.widget()).toContain('MarginCue')
  await h.fire('session_shutdown')
})

test('early input waits for the scheduled warm-up to start', async () => {
  const h = setup('enter')
  const text = 'Add an export button for the report please.'
  h.setDraft(text)
  let releaseWarmup: (() => void) | undefined
  const setTimer = globalThis.setTimeout
  const timer = spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay, ...args) => {
    if (delay !== 0) return setTimer(callback, delay, ...args)
    releaseWarmup = () => callback(...args)
    return setTimer(() => {}, 0)
  })
  try {
    await h.fire('session_start')
  } finally {
    timer.mockRestore()
  }

  let submitted = false
  const submission = h.fire('input', { text, source: 'interactive' }).then(() => { submitted = true })
  try {
    expect(releaseWarmup).toBeDefined()
    await wait(50)
    expect(submitted).toBe(false)
    expect(h.widget()).toBe('')
  } finally {
    releaseWarmup?.()
    await submission
    await h.fire('session_shutdown')
  }
  expect(submitted).toBe(true)
})

test('a prompt starting immediately gets the marking protocol', async () => {
  const h = setup('enter')
  await h.fire('session_start')
  const event = { systemPromptOptions: { sections: {} as Record<string, string> } }
  await h.fire('before_agent_start', event)
  expect(event.systemPromptOptions.sections.margincue_blanks).toContain('Choices you make')
  await h.fire('session_shutdown')
})

test('first Enter in enter mode is held while initialization runs', async () => {
  const h = setup('enter')
  await h.fire('session_start')
  h.setDraft('Add an export button for the report please.')
  expect(h.key('enter')).toEqual({ consume: true })
  for (let i = 0; i < 100 && !h.widget().includes('reading failed'); i++) await wait(10)
  expect(h.widget()).toContain('reading failed')
  await h.fire('session_shutdown')
})

test('shutdown cancels pending initialization', async () => {
  const h = setup('enter')
  await h.fire('session_start')
  await h.fire('session_shutdown')
  await wait(30)
  expect(h.widget()).toBe('')
})
