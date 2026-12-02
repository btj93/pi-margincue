import { expect, test } from 'bun:test'
import { selectReader } from './model'

const session = { provider: 'openai', id: 'example' }
const other = { provider: 'anthropic', id: 'haiku' }

test('choose the configured model only when it is available', () => {
  expect(selectReader([session, other], other, session)).toBe(other)
  expect(selectReader([session], other, session)).toBe(session)
  expect(selectReader([session], other, other)).toBe(session)
  expect(selectReader([], other, session)).toBeUndefined()
})
