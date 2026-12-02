// Run with `bun run bench/performance.ts`. Local synthetic inputs only; no provider calls.
import { performance } from 'node:perf_hooks'
import { createCore } from '../core/index'
import { ASSETS } from '../assets'
import { MarginWidget } from '../widget'
import { lastExchange } from '../context'

function bench(label: string, iterations: number, fn: () => void): void {
  for (let i = 0; i < 20; i++) fn()
  const samples = Array.from({ length: iterations }, () => {
    const start = performance.now()
    fn()
    return performance.now() - start
  }).sort((a, b) => a - b)
  console.log(`${label}: median ${samples[Math.floor(iterations / 2)]!.toFixed(3)} ms, p95 ${samples[Math.floor(iterations * 0.95)]!.toFixed(3)} ms`)
}

const core = createCore(ASSETS)
core.handle({ type: 'config', enabled: true, mode: 'auto', read: 'key', sheet: true, refs: true, profile: 'general', streaming: false, eagerPlan: false })
core.handle({ type: 'externalIndex', map: '', lenses: [] })
let i = 0
bench('draft edits with external index', 500, () => {
  core.handle({ type: 'draft', now: ++i, text: `Add a retry around the client code and update the report ${i}`, origin: 'type' })
})
const widget = new MarginWidget(Array.from({ length: 20 }, () => ({ indent: 4, parts: [{ text: 'A long question and its choices to lay out' }] })))
bench('cached widget render', 500, () => { widget.render(80) })
const entries = Array.from({ length: 10000 }, (_, n) => ({ type: 'message', message: { role: n % 2 ? 'assistant' : 'user', content: 'example response' } }))
bench('previous exchange, 10000 entries (uncached)', 100, () => { lastExchange(entries) })
