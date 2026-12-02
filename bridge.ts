// Feeds the MarginCue core from a host and carries out its effects. Host-independent:
// the clock, timers, model call and painting are injected, so this runs under test.

import { parseBlanks } from './core/card'
import { createCore, diffSplice } from './core/index'
import type { Assets, Effect, Event, View } from './core/index'
import type { Vocabulary } from './core/grounding'
import type { ProjectLens } from './core/project'
import type { Mention } from './core/grounding'

export type BridgeIO = {
  now(): number
  /** Run `fire` after `ms`; returns a cancel function. */
  setTimer(ms: number, fire: () => void): () => void
  /** One model call for a `request` effect. Resolves the reply text, or null on failure. */
  complete(req: { req: number; system: string[]; prompt: string; maxTokens: number; signal: AbortSignal }): Promise<string | null>
  show(view: View): void
  /** An amendment for the running turn: the agent takes it at its next step. */
  amend(text: string): void
  /** A follow-up prompt for the editor; `replaces` is the earlier fill it may overwrite. */
  fill(text: string, replaces: string | null): void
  /** Count a pick made on a card, so a habit becomes the row's default. */
  learn(key: string, label: string): void
}

type Config = Omit<Extract<Event, { type: 'config' }>, 'type' | 'enabled'>

export function createBridge(assets: Assets, io: BridgeIO, initial: Config) {
  const core = createCore(assets)
  const inflight = new Map<number, AbortController>()
  let cancelTimer: (() => void) | null = null
  let draft = ''
  let config = initial

  function run(event: Event): Effect[] {
    const effects = core.handle(event)
    for (const fx of effects) dispatch(fx)
    return effects
  }

  function dispatch(fx: Effect): void {
    switch (fx.type) {
      case 'view':
        io.show(fx.view)
        break
      case 'request':
        void request(fx)
        break
      case 'cancel':
        inflight.get(fx.req)?.abort()
        inflight.delete(fx.req)
        break
      case 'timer':
        cancelTimer?.()
        cancelTimer = fx.at === null ? null : io.setTimer(Math.max(0, fx.at - io.now()), () => {
          cancelTimer = null
          run({ type: 'timer', now: io.now() })
        })
        break
      case 'amend':
        io.amend(fx.text)
        break
      case 'fill':
        io.fill(fx.text, fx.replaces)
        break
      case 'learn':
        io.learn(fx.key, fx.label)
        break
      // persist (standing decisions) and metric: not used by the pi host.
      default:
        break
    }
  }

  async function request(fx: Extract<Effect, { type: 'request' }>): Promise<void> {
    const abort = new AbortController()
    inflight.set(fx.req, abort)
    const text = await io.complete({ req: fx.req, system: fx.system, prompt: fx.prompt, maxTokens: fx.maxTokens, signal: abort.signal })
      .catch(() => null)
    if (abort.signal.aborted) return
    inflight.delete(fx.req)
    run({ type: 'reply', now: io.now(), req: fx.req, text: text ?? '', done: true, ok: text !== null })
  }

  return {
    config(): void {
      run({ type: 'config', ...config, enabled: config.mode !== 'off' })
    },
    /** Replaces the settings and applies them to the running core. */
    configure(next: Config): void {
      config = next
      run({ type: 'config', ...config, enabled: config.mode !== 'off' })
    },
    /** alt+r: read the draft now, whatever the reading mode. */
    readNow(): void {
      run({ type: 'cardRead', now: io.now() })
    },
    /**
     * Enter in enter mode: the draft is read now, with the choices held at Enter, and the next Enter
     * sends it. False when the core will show no choices for this text (too short), so Enter just sends.
     */
    enter(text: string): boolean {
      this.draft(text)
      run({ type: 'draft', now: io.now(), text, origin: 'restore', atEnter: true, cursor: text.length })
      run({ type: 'cardRead', now: io.now() })
      const card = core.currentView().card
      return card?.reading === true || (card?.read ?? null) !== null
    },
    /** Whether a reading of the draft is still on its way. */
    reading(): boolean {
      return core.currentView().card?.reading === true
    },
    /** The whole draft as the editor holds it now; the splice is derived from the previous one. */
    draft(text: string): void {
      if (text === draft) return
      const edit = diffSplice(draft, text)
      draft = text
      run({ type: 'draft', now: io.now(), text, origin: 'type', edit, cursor: text.length })
    },
    /** The person sent `text`. Returns what goes to the agent: the text with picks and open choices attached. */
    submit(text: string, amendable: boolean): string {
      const effects = run({ type: 'submit', now: io.now(), text, amendable })
      draft = ''
      const sent = effects.find((fx) => fx.type === 'submit')
      return sent?.type === 'submit' ? sent.text : text
    },
    turnStart(): void {
      run({ type: 'turnStart', now: io.now() })
    },
    /** One assistant message of the running turn: the choices it marks become switches, and the receipt's rows. */
    agentText(text: string): void {
      for (const blank of parseBlanks(text)) {
        run({ type: 'blank', now: io.now(), label: blank.label, choice: blank.choice, alternatives: blank.alternatives })
      }
    },
    /** Whether a card with choices is shown: the draft's, the agent's during a turn, or the one after it. */
    hasChoices(): boolean {
      return (core.currentView().card?.rows.length ?? 0) > 0
    },
    /**
     * A digit in the card: option `digit` (1-based) of the focused choice. Before sending it is your pick;
     * during a turn it switches the agent's choice; after it, it writes the follow-up. False when there is none.
     */
    pick(digit: number): boolean {
      const card = core.currentView().card
      const row = card?.rows.find((entry) => entry.id === card.focus)
      if (!row || row.options[digit - 1] === undefined) return false
      run({ type: 'cardSet', now: io.now(), row: row.id, option: digit - 1 })
      return true
    },
    /** An arrow in the card: up and down move between choices, left and right change the focused one. */
    move(dir: 'up' | 'down' | 'left' | 'right'): boolean {
      if (!this.hasChoices()) return false
      if (dir === 'up' || dir === 'down') run({ type: 'cardFocus', dir: dir === 'down' ? 1 : -1 })
      else run({ type: 'cardCycle', now: io.now(), dir: dir === 'right' ? 1 : -1 })
      return true
    },
    /** A click on option `option` (0-based) of the row `rowId`: the same change a key makes. */
    choose(rowId: string, option: number): void {
      run({ type: 'cardSet', now: io.now(), row: rowId, option })
    },
    /** A click on a row's label: focus it, as alt+up does. */
    focusRow(rowId: string): void {
      run({ type: 'cardFocus', row: rowId })
    },
    /** The focused row of the draft card, for the "your own answer" box. */
    focusedDraftRow(): { id: string; label: string } | null {
      const card = core.currentView().card
      const row = card?.stage === 'draft' ? card.rows.find((entry) => entry.id === card.focus) : undefined
      return row ? { id: row.id, label: row.label } : null
    },
    /** The person's own answer for a draft row, in place of its options. */
    say(rowId: string, text: string): void {
      run({ type: 'cardSay', now: io.now(), row: rowId, text })
    },
    /** alt+x: drop the focused row from the draft or after-turn card. False when there is none. */
    dismiss(): boolean {
      const card = core.currentView().card
      if ((card?.stage !== 'draft' && card?.stage !== 'after') || card.focus === null) return false
      run({ type: 'cardDismiss', now: io.now(), row: card.focus })
      return true
    },
    /** The project's counted picks. */
    learned(picks: Record<string, { label: string; count: number }>): void {
      run({ type: 'learned', picks })
    },
    /** The project's names, or null when there is no index. */
    vocabulary(vocab: Vocabulary | null): void {
      run({ type: 'vocabulary', vocab })
    },
    externalIndex(map: string, lenses: ProjectLens[]): void {
      run({ type: 'externalIndex', map, lenses })
    },
    externalMatch(text: string, mentions: Mention[], folders: { dir: string; files: string[] }[]): void {
      run({ type: 'externalMatch', text, mentions, folders })
    },
    /** The turn is over: the receipt is built from the choices it marked. */
    turnEnd(): void {
      run({ type: 'endAmendment', now: io.now() })
    },
    dispose(): void {
      cancelTimer?.()
      cancelTimer = null
      for (const abort of inflight.values()) abort.abort()
      inflight.clear()
    },
  }
}
