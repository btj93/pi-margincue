// Run: bun test ~/.pi/agent/extensions/pi-margincue/context.test.ts
import { expect, test } from 'bun:test'
import { contextBlock, lastExchange } from './context'

const msg = (role: string, content: unknown) => ({ type: 'message', message: { role, content } })

test('the last prompt and the agent text after it; tool-only and empty messages skipped', () => {
  const entries = [
    msg('user', 'first'), msg('assistant', 'one'),
    { type: 'model_change' },
    msg('user', [{ type: 'text', text: 'second' }]),
    msg('assistant', [{ type: 'text', text: 'two, part 1' }]),
    msg('assistant', [{ type: 'toolCall', name: 'bash' }]),
    msg('assistant', 'two, final'),
  ]
  expect(lastExchange(entries)).toEqual({ user: 'second', assistant: 'two, final' })
})

test('a mid-turn amendment is not a new exchange; a prompt with no reply yet gives nothing', () => {
  expect(lastExchange([msg('user', 'go'), msg('user', 'Amendment to my last prompt: use PDF'), msg('assistant', 'done')]))
    .toEqual({ user: 'go', assistant: 'done' })
  expect(lastExchange([msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c')])).toBeNull()
  expect(lastExchange([])).toBeNull()
})

test('long text is cut: the prompt keeps its start, the reply its end', () => {
  const block = contextBlock({ user: 'u'.repeat(2000) + 'END', assistant: 'START' + 'a'.repeat(3000) })
  expect(block).not.toContain('END')
  expect(block).not.toContain('START')
  expect(block).toContain('[…]')
})

test('context cache reads the branch once per leaf and refreshes on branch changes', async () => {
  const { createContextCache } = await import('./context-cache')
  const cache = createContextCache()
  let calls = 0
  const branch = () => { calls++; return [msg('user', 'go'), msg('assistant', 'done')] }
  expect(cache('one', branch)).toContain('done')
  expect(cache('one', branch)).toContain('done')
  expect(calls).toBe(1)
  cache('two', branch)
  expect(calls).toBe(2)
})
