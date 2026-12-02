// Run: bun test ~/.pi/agent/extensions/pi-margincue/bridge.test.ts
import { expect, test } from 'bun:test'
import { createBridge } from './bridge'
import type { BridgeIO } from './bridge'
import { ASSETS } from './assets'
import type { View } from './core/index'

const CONFIG = {
  mode: 'auto', language: 'en', read: 'auto', sketch: false, refs: false, sheet: true, send: 'open',
  profile: 'general', streaming: false, eagerPlan: false, depths: {},
} as const

function harness(read: 'auto' | 'key' = 'auto') {
  let t = 0
  const timers: { at: number; fire: () => void; live: boolean }[] = []
  const calls: { prompt: string; resolve: (text: string | null) => void; signal: AbortSignal }[] = []
  const views: View[] = []
  const amends: string[] = []
  const fills: string[] = []
  const learns: [string, string][] = []
  const io: BridgeIO = {
    now: () => t,
    setTimer: (ms, fire) => {
      const entry = { at: t + ms, fire, live: true }
      timers.push(entry)
      return () => { entry.live = false }
    },
    complete: ({ prompt, signal }) => new Promise((resolve) => calls.push({ prompt, signal, resolve })),
    show: (view) => views.push(view),
    amend: (text) => amends.push(text),
    fill: (text) => fills.push(text),
    learn: (key, label) => learns.push([key, label]),
  }
  const bridge = createBridge(ASSETS, io, { ...CONFIG, read })
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  const advance = async (ms: number) => {
    t += ms
    for (let due = timers.find((x) => x.live && x.at <= t); due; due = timers.find((x) => x.live && x.at <= t)) {
      due.live = false
      due.fire()
      await flush()
    }
  }
  return { bridge, calls, views, amends, fills, learns, advance, flush }
}

const CARD_REPLY = [
  'read | You want the agent to add an export button to the report.',
  'kind | build',
  'row | export_scope | Export scope | one | Export covers {} | the filtered rows | all rows',
].join('\n')

async function sentWithCard(h: ReturnType<typeof harness>, text: string) {
  h.bridge.config()
  h.bridge.draft(text)
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  return h.bridge.submit(text, true)
}

test('a typed draft gets one card reading, with its rows in the view', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  expect(h.calls.length).toBe(1)
  expect(h.calls[0]!.prompt).toContain('export button')
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  const card = h.views.at(-1)!.card!
  expect(card.reading).toBe(false)
  expect(card.read).toContain('export button')
  expect(card.rows.map((r) => r.label)).toEqual(['export scope'])
  expect(card.rows[0]!.options).toEqual(['the filtered rows', 'all rows', 'none of the above'])
})

test('a reading with no rows (a precise request) shows the read and no choices', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Please fix the typo in the README file, the one on line twelve, and keep everything else as it is.')
  await h.advance(5000)
  expect(h.calls.length).toBe(1)
  h.calls[0]!.resolve('read | You want the agent to fix one typo in the README.\nkind | fix')
  await h.flush()
  const card = h.views.at(-1)!.card!
  expect(card.read).toContain('typo')
  expect(card.rows.length).toBe(0)
})

test('a failed model call marks the card as errored, not stuck reading', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(null)
  await h.flush()
  const card = h.views.at(-1)!.card!
  expect(card.reading).toBe(false)
  expect(card.error).toBe(true)
})

test('an edit after a reading completes gets a fresh reading', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  h.bridge.draft('Add an export button for the monthly report.')
  await h.advance(5000)
  expect(h.calls.length).toBe(2)
  expect(h.calls[1]!.prompt).toContain('monthly report')
})

test('dispose cancels a reading still in flight', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.bridge.dispose()
  expect(h.calls[0]!.signal.aborted).toBe(true)
})

test('a turn that marks a choice leaves a receipt naming it', async () => {
  const h = harness()
  const sent = await sentWithCard(h, 'Add an export button for the report.')
  expect(sent.startsWith('Add an export button for the report.')).toBe(true)
  h.bridge.turnStart()
  h.bridge.agentText('I will write the file as ⟦export format: CSV | PDF⟧ and stop there.')
  h.bridge.turnEnd()
  await h.flush()
  const receipt = h.views.at(-1)!.receipt!
  expect(receipt.agent.map((a) => [a.label, a.value])).toEqual([['export format', 'CSV']])
  expect(receipt.agent[0]!.options).toEqual(['CSV', 'PDF'])
})

test('a turn with no marked choices leaves no receipt', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Fix the typo in the README file on line twelve.')
  await h.advance(5000)
  h.calls[0]?.resolve('read | You want one typo fixed.\nkind | fix')
  await h.flush()
  h.bridge.submit('Fix the typo in the README file on line twelve.', true)
  h.bridge.turnStart()
  h.bridge.agentText('Done. The typo is fixed.')
  h.bridge.turnEnd()
  await h.flush()
  expect(h.views.at(-1)!.receipt).toBeUndefined()
})

test('a digit during the turn switches the focused agent choice and sends one amendment', async () => {
  const h = harness()
  await sentWithCard(h, 'Add an export button for the report.')
  h.bridge.turnStart()
  h.bridge.agentText('I will write the file as ⟦export format: CSV | PDF⟧ and stop there.')
  await h.flush()
  expect(h.bridge.pick(2)).toBe(true)
  expect(h.amends).toEqual(['Amendment to my last prompt: for export format, use PDF instead of CSV.'])
  h.bridge.turnEnd()
  await h.flush()
  const agent = h.views.at(-1)!.receipt!.agent[0]!
  expect([agent.value, agent.was]).toEqual(['PDF', 'CSV'])
})

test('alt+down on the draft card changes the choice, and the pick goes with the prompt and the receipt', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  expect(h.bridge.move('right')).toBe(true)
  expect(h.bridge.move('right')).toBe(true)
  await h.flush()
  expect(h.views.at(-1)!.card!.rows[0]!.selected).toEqual([1])
  const sent = h.bridge.submit('Add an export button for the report.', true)
  expect(sent).toContain('all rows')
  expect(sent).not.toContain('Open choices')
  h.bridge.turnStart()
  h.bridge.turnEnd()
  await h.flush()
  expect(h.views.at(-1)!.receipt!.yours.join(' ')).toContain('all rows')
})

test('the draft card keys do nothing without a draft card', async () => {
  const h = harness()
  h.bridge.config()
  expect(h.bridge.move('down')).toBe(false)
  expect(h.bridge.move('right')).toBe(false)
})

test('a digit with no running turn is not taken', async () => {
  const h = harness()
  await sentWithCard(h, 'Add an export button for the report.')
  expect(h.bridge.pick(1)).toBe(false)
  expect(h.amends.length).toBe(0)
})

test('enter mode: no reading while typing; one reading at Enter; picks made after it go with the send', async () => {
  const h = harness('key')
  const text = 'Add an export button for the report.'
  h.bridge.config()
  h.bridge.draft(text)
  await h.advance(5000)
  expect(h.calls.length).toBe(0)
  expect(h.bridge.enter(text)).toBe(true)
  expect(h.calls.length).toBe(1)
  expect(h.bridge.reading()).toBe(true)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  expect(h.bridge.reading()).toBe(false)
  expect(h.bridge.move('right')).toBe(true)
  const sent = h.bridge.submit(text, true)
  expect(sent).toContain('all rows')
})

test('enter mode: a draft too short for a card is not held at Enter', async () => {
  const h = harness('key')
  h.bridge.config()
  h.bridge.draft('Fix the typo.')
  expect(h.bridge.enter('Fix the typo.')).toBe(false)
  expect(h.calls.length).toBe(0)
})

// ---- receipt follow-up, dismiss, learned picks, own answer, project names ----

test('switching a choice on the after-turn card writes the follow-up prompt', async () => {
  const h = harness()
  await sentWithCard(h, 'Add an export button for the report.')
  h.bridge.turnStart()
  h.bridge.agentText('I will write the file as ⟦export format: CSV | PDF⟧ and stop there.')
  h.bridge.turnEnd()
  await h.flush()
  expect(h.views.at(-1)!.card!.stage).toBe('after')
  expect(h.bridge.move('right')).toBe(true)
  expect(h.fills.at(-1)).toBe('Change export format: PDF instead of CSV. Keep everything else as it is.')
})

test('alt+x drops the focused draft row, and it is not sent as an open choice', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  expect(h.bridge.dismiss()).toBe(true)
  expect(h.views.at(-1)!.card?.rows.length ?? 0).toBe(0)
  expect(h.bridge.submit('Add an export button for the report.', true)).not.toContain('Export covers')
})

test('a pick is counted when sent, and a habit becomes the row default next time', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.learned({ export_scope: { label: 'all rows', count: 2 } })
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  const row = h.views.at(-1)!.card!.rows[0]!
  expect(row.selected).toEqual([1])
  expect(row.learned).toBe(true)
  h.bridge.move('right')
  h.bridge.submit('Add an export button for the report.', true)
  expect(h.learns.length).toBe(1)
  expect(h.learns[0]![0]).toBe('export_scope')
})

test('an own answer replaces the options in the decision, and a later pick replaces it', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  const row = h.bridge.focusedDraftRow()!
  h.bridge.say(row.id, 'only the rows I selected')
  await h.flush()
  expect(h.views.at(-1)!.card!.rows[0]!.said).toBe('only the rows I selected')
  expect(h.bridge.submit('Add an export button for the report.', true)).toContain('Export covers only the rows I selected. Not chosen: the filtered rows; all rows')
})

test('a picked option clears an earlier own answer', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  const row = h.bridge.focusedDraftRow()!
  h.bridge.say(row.id, 'only the rows I selected')
  h.bridge.choose(row.id, 1)
  await h.flush()
  expect(h.views.at(-1)!.card!.rows[0]!.said).toBeUndefined()
  expect(h.bridge.submit('Add an export button for the report.', true)).toContain('Export covers all rows. Not chosen: the filtered rows.')
})

test('a name the project lacks becomes a row offering the closest real names', async () => {
  const { buildVocabulary } = await import('./core/grounding')
  const h = harness()
  h.bridge.config()
  h.bridge.vocabulary(buildVocabulary({
    files: ['src/user.ts', 'src/client.ts'],
    declarations: 'src/user.ts:3:export function getUserProfile\nsrc/client.ts:9:export class ApiClient',
    names: '',
  }))
  h.bridge.draft('Add a retry around `fetchUserProfile` in the client code please.')
  await h.flush()
  const row = h.views.at(-1)!.card?.rows.find((r) => r.origin === 'repo')
  expect(row).toBeDefined()
  expect(row!.options).toContain('getUserProfile')
})

test('an own answer is not counted as a habit', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  h.bridge.say(h.bridge.focusedDraftRow()!.id, 'only the rows I selected')
  h.bridge.submit('Add an export button for the report.', true)
  expect(h.learns).toEqual([])
})

test('a slider pick travels as a plain sentence, without the other stops', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add pagination to the admin list endpoint please.')
  await h.advance(5000)
  h.calls[0]!.resolve('read | You want pagination.\nkind | change\nrow | page_size | page size | range | Default page size {} | 10 rows | 20 rows | 50 rows')
  await h.flush()
  h.bridge.move('right')
  const sent = h.bridge.submit('Add pagination to the admin list endpoint please.', true)
  expect(sent).toMatch(/Default page size \d+ rows\./)
  expect(sent).not.toContain('Not chosen')
})

test('card keys: up goes back, left goes back, a digit picks; a pick is flagged apart from the default', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY.replace('| all rows', '| all rows | the selected rows'))
  await h.flush()
  const row = () => h.views.at(-1)!.card!.rows[0]!
  // A choice starts blank; the first press lands on option 1.
  expect([row().selected, row().chosen]).toEqual([[], false])
  expect(h.bridge.move('right')).toBe(true)
  expect(row().selected).toEqual([0])
  h.bridge.move('right')
  expect(row().selected).toEqual([1])
  h.bridge.move('left')
  expect(row().selected).toEqual([0])
  expect(h.bridge.pick(3)).toBe(true)
  expect([row().selected, row().chosen]).toEqual([[2], true])
  expect(h.bridge.pick(9)).toBe(false)
})

test('a pick-any row sends every ticked option; unticking all leaves the choice open', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY.replace('| one |', '| many |'))
  await h.flush()
  const row = () => h.views.at(-1)!.card!.rows[0]!
  h.bridge.pick(1)
  h.bridge.pick(2)
  expect([row().selected, row().chosen]).toEqual([[0, 1], true])
  h.bridge.pick(1)
  h.bridge.pick(2)
  expect([row().selected, row().chosen]).toEqual([[], false])
  const sent = h.bridge.submit('Add an export button for the report.', true)
  expect(sent).not.toContain('Decisions:')
  expect(sent).toContain('Open choices')
})

test('an untouched choice is never sent as a decision', async () => {
  const h = harness()
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  await h.advance(5000)
  h.calls[0]!.resolve(CARD_REPLY)
  await h.flush()
  expect(h.views.at(-1)!.card!.rows[0]!.selected).toEqual([])
  expect(h.bridge.submit('Add an export button for the report.', true)).not.toContain('Decisions:')
})

test('malformed reader output shows an error and can be retried', async () => {
  const h = harness('key')
  h.bridge.config()
  h.bridge.draft('Add an export button for the report.')
  h.bridge.readNow()
  h.calls[0]!.resolve('Unexpected output format')
  await h.flush()
  expect(h.views.at(-1)!.card?.error).toBe(true)
  h.bridge.readNow()
  expect(h.calls).toHaveLength(2)
  h.calls[1]!.resolve(CARD_REPLY)
  await h.flush()
  expect(h.views.at(-1)!.card?.read).toContain('export button')
})

test('worker name results apply only to the current draft', async () => {
  const { buildVocabulary, indexVocabulary, ground } = await import('./core/grounding')
  const h = harness('key')
  h.bridge.config()
  h.bridge.externalIndex('', [])
  const vocab = buildVocabulary({ files: ['src/user.ts'], declarations: 'src/user.ts:1:export function getUserProfile', names: '' })
  const old = 'Add a retry around `fetchUserProfile` in the client code please.'
  const next = 'Add a retry around the server request without changing anything else.'
  h.bridge.draft(old)
  h.bridge.draft(next)
  h.bridge.externalMatch(old, ground(old, indexVocabulary(vocab)), [])
  expect(h.views.at(-1)?.card?.rows.some((row) => row.origin === 'repo') ?? false).toBe(false)
  h.bridge.draft(old)
  h.bridge.externalMatch(old, ground(old, indexVocabulary(vocab)), [])
  expect(h.views.at(-1)?.card?.rows.some((row) => row.options.includes('getUserProfile'))).toBe(true)
})

test('a repository choice survives an edit while worker matching is pending', async () => {
  const { buildVocabulary, indexVocabulary, ground } = await import('./core/grounding')
  const h = harness('key')
  const old = 'Add a retry around `fetchUserProfile` in the client code please.'
  const next = `${old} Keep the public API.`
  const index = indexVocabulary(buildVocabulary({ files: ['src/user.ts'], declarations: 'src/user.ts:1:export function getUserProfile', names: '' }))
  h.bridge.config()
  h.bridge.externalIndex('', [])
  h.bridge.draft(old)
  h.bridge.externalMatch(old, ground(old, index), [])
  const row = h.views.at(-1)!.card!.rows.find((entry) => entry.origin === 'repo')!
  h.bridge.choose(row.id, 0)
  h.bridge.draft(next)
  expect(h.views.at(-1)!.card!.rows.find((entry) => entry.id === row.id)?.chosen).toBe(true)
  h.bridge.externalMatch(next, ground(next, index), [])
  expect(h.views.at(-1)!.card!.rows.find((entry) => entry.id === row.id)?.chosen).toBe(true)
})
