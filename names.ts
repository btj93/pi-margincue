import { Worker } from 'node:worker_threads'
import type { Mention } from './core/grounding'
import type { ProjectLens } from './core/project'

type Reply = { type: 'index'; version: number; map: string; lenses: ProjectLens[] } |
  { type: 'match'; version: number; text: string; mentions: Mention[]; folders: { dir: string; files: string[] }[] }

/** Owns the index in a worker and ignores matches for older edits. */
export class NamesWorker {
  private readonly worker = new Worker(new URL('./names-worker.mjs', import.meta.url))
  private version = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private text = ''
  private closed = false
  private ready = false
  private waiter: { version: number; finish: (matched: boolean) => void } | null = null

  constructor(private readonly onIndex: (map: string, lenses: ProjectLens[]) => void,
    private readonly onMatch: (text: string, mentions: Mention[], folders: { dir: string; files: string[] }[]) => void) {
    this.worker.on('error', () => { this.closed = true; this.waiter?.finish(false) })
    this.worker.on('message', (reply: Reply) => {
      if (this.closed) return
      if (reply.type === 'index') {
        this.ready = true
        this.onIndex(reply.map, reply.lenses)
        this.sendMatch()
      } else if (reply.version === this.version && reply.text === this.text) {
        this.onMatch(reply.text, reply.mentions, reply.folders)
        if (this.waiter?.version === reply.version) this.waiter.finish(true)
      }
    })
  }

  index(root: string): void {
    if (!this.closed) {
      this.ready = false
      this.worker.postMessage({ type: 'index', root, version: ++this.version })
    }
  }

  schedule(text: string): void {
    if (this.waiter) this.waiter.finish(false)
    this.text = text
    ++this.version
    clearTimeout(this.timer)
    if (!this.closed && this.ready) this.timer = setTimeout(() => this.sendMatch(), 120)
  }

  private sendMatch(): void {
    if (!this.closed && this.ready) this.worker.postMessage({ type: 'match', text: this.text, version: this.version })
  }

  /** Wait briefly for this exact draft before submitting; an edit cancels the wait. */
  ensure(text: string): Promise<boolean> {
    if (this.closed) return Promise.resolve(false)
    this.schedule(text)
    clearTimeout(this.timer)
    const version = this.version
    return new Promise((resolve) => {
      const timeout = setTimeout(() => finish(false), 3000)
      const finish = (matched: boolean) => {
        clearTimeout(timeout)
        if (this.waiter?.version === version) this.waiter = null
        resolve(matched)
      }
      this.waiter = { version, finish }
      this.sendMatch()
    })
  }

  dispose(): void {
    this.closed = true
    this.waiter?.finish(false)
    clearTimeout(this.timer)
    void this.worker.terminate()
  }
}
