import { parentPort } from 'node:worker_threads'
import { collectVocabulary } from './repo-index'
import { ground, indexVocabulary, relatedFolders } from './core/grounding'
import type { GroundIndex } from './core/grounding'
import { detectLenses } from './core/project'

let index: GroundIndex | null = null
parentPort?.on('message', async (message: { type: 'index'; root: string; version: number } | { type: 'match'; text: string; version: number }) => {
  if (message.type === 'index') {
    try {
      const vocab = await collectVocabulary(message.root)
      index = vocab ? indexVocabulary(vocab) : null
      parentPort?.postMessage({ type: 'index', version: message.version, map: vocab?.map ?? '', lenses: vocab ? detectLenses(vocab, []) : [] })
    } catch {
      index = null
      parentPort?.postMessage({ type: 'index', version: message.version, map: '', lenses: [] })
    }
  } else {
    parentPort?.postMessage({ type: 'match', version: message.version, text: message.text,
      mentions: index ? ground(message.text, index) : [], folders: index ? relatedFolders(message.text, index) : [] })
  }
})
