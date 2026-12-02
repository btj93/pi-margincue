import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NamesWorker } from './names'

test('indexes in worker, matches latest draft and discards earlier edits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mc-names-'))
  execFileSync('git', ['init', '-q', root])
  writeFileSync(join(root, 'user.ts'), 'export function getUserProfile() {}\n')
  let worker: NamesWorker
  const result = new Promise<{ text: string; mentions: { phrase: string; near: { name: string }[] }[] }>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('name worker timed out')), 10000)
    worker = new NamesWorker(() => {
      worker.schedule('Add a retry around `fetchUserProfile` in the client code please.')
    }, (text, mentions) => {
      if (!text) return
      clearTimeout(timeout)
      resolve({ text, mentions })
    })
    worker.index(root)
    worker.schedule('This old draft should never win.')
  })
  try {
    const match = await result
    expect(match.text).toContain('fetchUserProfile')
    expect(match.mentions.find((item) => item.phrase === 'fetchUserProfile')?.near.map((item) => item.name)).toContain('getUserProfile')
  } finally {
    worker!.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}, 15000)

test('ensure waits for indexing and matches the exact draft before resolving', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mc-names-'))
  writeFileSync(join(root, 'user.ts'), 'export function getUserProfile() {}\n')
  const matches: string[] = []
  const worker = new NamesWorker(() => {}, (text) => matches.push(text))
  try {
    worker.index(root)
    const draft = 'Add a retry around `fetchUserProfile` in the client code please.'
    expect(await worker.ensure(draft)).toBe(true)
    expect(matches.at(-1)).toBe(draft)
  } finally {
    worker.dispose()
  }
}, 15000)

test('an edit supersedes a pending ensure', async () => {
  const worker = new NamesWorker(() => {}, () => {})
  try {
    const pending = worker.ensure('old draft')
    worker.schedule('new draft')
    expect(await pending).toBe(false)
  } finally {
    worker.dispose()
  }
})
