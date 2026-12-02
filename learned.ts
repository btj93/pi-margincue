// Picks made on cards, counted per project, so a pick made twice becomes the row's default.
// Kept in ~/.pi/agent/margincue-learned.json, never in the project itself.

import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeJson } from './storage'

export type Learned = Record<string, { label: string; count: number }>
type Store = Record<string, Learned>

/** Row keys kept per project; the oldest go first. */
const MAX_KEYS = 200

export function learnedPath(agentDir: string): string {
  return join(agentDir, 'margincue-learned.json')
}

/** Counts a pick: the same option again adds one, another option starts over at one. */
export function countPick(picks: Learned, key: string, label: string): Learned {
  const next = { ...picks }
  const prior = next[key]
  delete next[key]
  next[key] = prior && prior.label.toLowerCase() === label.toLowerCase() ? { label, count: prior.count + 1 } : { label, count: 1 }
  const keys = Object.keys(next)
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_KEYS))) delete next[old]
  return next
}

function readStore(path: string): Store {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Store) : {}
  } catch {
    return {}
  }
}

/** The project's counted picks; anything malformed is skipped. */
export function loadLearned(path: string, root: string): Learned {
  const out: Learned = {}
  const picks = readStore(path)[root]
  if (!picks || typeof picks !== 'object') return out
  for (const [key, entry] of Object.entries(picks)) {
    if (typeof entry?.label === 'string' && typeof entry.count === 'number') out[key] = { label: entry.label, count: entry.count }
  }
  return out
}

/** Counts one pick for the project and returns the project's picks after it. */
export async function saveLearned(path: string, root: string, key: string, label: string): Promise<Learned> {
  mkdirSync(dirname(path), { recursive: true })
  const lock = `${path}.lock`
  const deadline = Date.now() + 3000
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || Date.now() >= deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
  try {
    const store = readStore(path)
    const picks = countPick(loadLearned(path, root), key, label)
    store[root] = picks
    writeJson(path, store)
    return picks
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}
