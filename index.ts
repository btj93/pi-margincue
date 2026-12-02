// MarginCue for pi: reads the draft as you type, through the same core the Claude Code and
// Codex mods use, and shows the open choices in a widget above the editor. The editor itself is
// left alone: keys come from pi's raw input and the draft from the editor's text.
// Settings: /margincue. Off until its mode is set (the default).

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { isKeyRelease, isKittyProtocolActive, matchesKey, parseKey, visibleWidth } from '@earendil-works/pi-tui'
import type { createBridge } from './bridge'
import type { Assets } from './core/index'
import type { View } from './core/index'
import { createContextCache } from './context-cache'
import { learnedPath, loadLearned, saveLearned } from './learned'
import { selectReader } from './model'
import type { NamesWorker } from './names'
import type { Settings } from './settings'
import { DEFAULTS, keyLabel, loadSettings, saveSettings, settingsPath } from './settings'
import type { KeyAction } from './settings'
import type { Line, Part } from './widget'
import { MarginWidget } from './widget'

const WIDGET = 'margincue'
const TIMEOUT_MS = 8000
const PROFILES = ['general', 'ml-research', 'product', 'system-design']
/** The project's names are collected again after a turn, at most this often. */
const REINDEX_MS = 45000

/**
 * The core's config for these settings. Enter mode is the core's auto mode with no readings while
 * typing: its readings come from Enter, through the key-read path.
 */
function toConfig(s: Settings) {
  const { model: _model, trace: _trace, keys: _keys, context: _context, mode, read, ...rest } = s
  return {
    ...rest,
    mode: mode === 'enter' ? ('auto' as const) : mode,
    read: mode === 'enter' ? ('key' as const) : read,
    sheet: true,
    streaming: false,
    eagerPlan: false,
    depths: {},
  }
}

const textOf = (content: { type: string; text?: string }[]): string =>
  content.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('')

export default function (pi: ExtensionAPI) {
  let ctx: ExtensionContext | null = null
  let bridge: ReturnType<typeof createBridge> | null = null
  let assets: Assets | null = null
  let joinList: (items: string[]) => string = () => ''
  let NamesWorkerClass: typeof NamesWorker | null = null
  let initializing: Promise<ReturnType<typeof createBridge> | null> | null = null
  let startupTimer: ReturnType<typeof setTimeout> | null = null
  let generation = 0
  let settings: Settings = { ...DEFAULTS }
  let promptOpen = false
  let cachedContext = createContextCache()
  let unlisten: (() => void) | null = null
  /** The draft the last Enter read; the next Enter sends it. */
  let enterRead: string | null = null
  let enterPending = false
  /** A turn is running: Enter then sends a follow-up as it always does. */
  let turnActive = false
  /** The quiet-mode card is open: keys.card opened it, and a new draft closes it again. */
  let expanded = false
  /** Keys go to the card (keys.card) instead of the editor, until keys.back. */
  let inCard = false
  /** While the agent works, the widget is one line until its title is clicked or the card key is pressed. */
  let turnOpen = false
  /** The last view painted, to repaint when only the host's own state changed. */
  let lastView: View | null = null
  const repaint = () => { if (lastView) paint(lastView) }
  /** The draft as the last key left it, to notice when a key changed the text. */
  let lastText = ''
  /** The follow-up prompt MarginCue last wrote into the editor; a later one may replace it. */
  let lastFill: string | null = null
  let names: NamesWorker | null = null
  let indexedAt = -Infinity
  /** The key whose press was consumed, so its release is consumed too. */
  let swallowed: string | null = null

  function reindex(force: boolean): void {
    if (!ctx || !bridge || !names || !live() || !settings.refs) return
    if (!force && performance.now() - indexedAt < REINDEX_MS) return
    indexedAt = performance.now()
    names.index(ctx.cwd)
  }

  /** o in the card, or a click on "your own": a box for the person's own answer to a draft row. */
  async function askOwn(rowId: string, label: string): Promise<void> {
    if (!ctx) return
    const answer = await ctx.ui.input(`Your own answer for "${label}"`, 'what you want instead of the options')
    if (answer?.trim()) bridge?.say(rowId, answer.trim())
  }

  /** The model and trace file, with the environment overriding the settings when it is set. */
  const modelRef = () => process.env['MARGINCUE_MODEL'] ?? settings.model
  const traceFile = () => process.env['MARGINCUE_TRACE'] ?? settings.trace
  const live = () => bridge !== null && settings.mode !== 'off'
  /** Whether `data` is one of the keys bound to `action` (settings `keys`). */
  const pressed = (data: string, action: KeyAction) => settings.keys[action].some((id) => matchesKey(data, id as never))
  /**
   * The key a hint names for `action`: the first bound key this terminal can send. ctrl+shift keys need the
   * kitty keyboard protocol; without it they arrive as plain ctrl keys, so the hint names the next key instead.
   */
  const k = (action: KeyAction) => {
    const keys = settings.keys[action]
    const usable = keys.find((id) => isKittyProtocolActive() || !(id.includes('ctrl+') && id.includes('shift+')))
    return keyLabel(usable ?? keys[0]!)
  }
  /** Two keys side by side: arrows run together (↑↓), other keys get a slash (k/j). */
  const pair = (a: KeyAction, b: KeyAction) => [k(a), k(b)].every((x) => /^[←↑→↓]$/.test(x)) ? `${k(a)}${k(b)}` : `${k(a)}/${k(b)}`

  function pickModel(c: ExtensionContext) {
    const ref = modelRef()
    const slash = ref.indexOf('/')
    const configured = slash < 0 ? undefined : c.modelRegistry.find(ref.slice(0, slash), ref.slice(slash + 1))
    return selectReader(c.modelRegistry.getAvailable(), configured, c.model)
  }

  function paint(view: View): void {
    if (!ctx) return
    const t = ctx.ui.theme
    lastView = view
    if (!view.enabled) return ctx.ui.setWidget(WIDGET, undefined)
    if (inCard && !view.card?.rows.length) inCard = false
    const lines: Line[] = []
    // A line wraps to fit the widget; its wrapped rows start at `indent`.
    const line = (...parts: Part[]) => lines.push({ parts, indent: 4 })
    const s = (text: string, style: (text: string) => string, onClick?: () => void): Part => ({ text, style, onClick })

    const card = view.card
    const dim = (x: string) => t.fg('dim', x)
    const title = view.phase === 'reviewing' ? 'MarginCue reading…' : view.phase === 'error' ? 'MarginCue reading failed' : 'MarginCue'
    const titleStyle = (x: string) => t.bold(t.fg('accent', x))
    // While the agent works, everything but a draft being typed folds into the title line. A draft typed during
    // the turn stays open: it is what the person is working on.
    if (turnActive && card?.stage !== 'draft') {
      const toggle = () => {
        turnOpen = !turnOpen
        if (!turnOpen) inCard = false
        repaint()
      }
      const choices = card?.stage === 'turn' ? card.rows.length : 0
      if (!turnOpen) {
        const what = choices ? `${choices} agent choice${choices === 1 ? '' : 's'}` : 'no agent choices yet'
        lines.push({ parts: [s(`▸ ${title}`, titleStyle, toggle), s(`  ${what} · click or ${k('card')} to open`, dim)], indent: 4 })
        ctx.ui.setWidget(WIDGET, () => new MarginWidget(lines, visibleWidth), { placement: 'aboveEditor' })
        return
      }
      line(s(`▾ ${title}`, titleStyle, toggle), s('  click to fold', dim))
    } else {
      line(s(title, titleStyle))
    }

    /** A card's rows: each with its statement, its kind, and its options as clickable controls. */
    const drawRows = (rows: NonNullable<View['card']>['rows'], focusId: string | null, canSay: boolean) => {
      rows.forEach((row, n) => {
        // A blank line between choices, so long ones stay apart.
        if (n > 0) lines.push({ parts: [], indent: 0 })
        // The focus only means something while keys go to the card.
        const focused = inCard && row.id === focusId
        // The answer in the question's blank: your own words, or every ticked option. Nothing yet: a blank.
        const picked = row.selected.flatMap((i) => (row.options[i] === undefined ? [] : [row.options[i]!]))
        const answer = row.said ?? (picked.length ? joinList(picked) : null)
        const optionStyle = (x: string) => t.fg('accent', x)
        const chosenStyle = (x: string) => t.bold(t.fg('accent', x))
        const focus = () => bridge?.focusRow(row.id)
        const marker = focused ? s('› ', (x) => t.fg('accent', x)) : s('  ', (x) => x)
        // An agent row's statement already starts with its label.
        const label = row.origin === 'agent' ? null : s(`${row.label}: `, (x) => focused ? t.bold(t.fg('accent', x)) : x, focus)
        // The statement around its value, so the value stays bold wherever the line wraps.
        const at = row.statement.indexOf('{}')
        const statement: Part[] = at < 0
          ? [{ text: row.statement, onClick: focus }]
          : [{ text: row.statement.slice(0, at), onClick: focus }, { text: answer ?? '___', style: answer === null ? dim : chosenStyle, onClick: focus },
              { text: row.statement.slice(at + 2), onClick: focus }]
        line(marker, ...(label ? [label] : []), ...statement)
        const options: Part[] = [{ text: '    ' }]
        row.options.forEach((option, i) => {
          if (i > 0) options.push({ text: '   ' })
          const chosen = row.said === undefined && row.selected.includes(i)
          // Radio buttons pick one (sliders too), checkboxes pick any.
          const mark = row.type === 'many' ? (chosen ? '☑' : '☐') : chosen ? '●' : '○'
          const text = `${mark} ${i + 1} ${option}`
          // Options in the accent colour; the ticked ones bold, beside a filled mark.
          const style = chosen ? chosenStyle : optionStyle
          options.push({ text, style, onClick: () => bridge?.choose(row.id, i), whole: true })
        })
        if (canSay) {
          options.push({ text: '   ' })
          const own = row.said !== undefined ? `● ✎ ${row.said}` : '✎ your own…'
          options.push({ ...s(own, row.said !== undefined ? chosenStyle : optionStyle, () => void askOwn(row.id, row.label)), whole: true })
        }
        // Options that do not fit on one line go one per line, never split.
        lines.push({ parts: options, indent: 4, stack: true })
      })
    }

    // The draft card and the agent's running choices. The after-turn card is drawn with the receipt.
    if (card && card.stage !== 'after') {
      if (card.reading) line(s('  reading…', dim))
      else if (card.error) line(s('  the reading failed', (x) => t.fg('error', x)))
      if (card.read) {
        lines.push({ parts: [s(`  ${card.read}`, (x) => t.fg('muted', x))], indent: 2 })
        if (card.rows.length && !(card.collapsed && card.stage === 'draft' && !expanded)) lines.push({ parts: [], indent: 0 })
      }
      if (card.collapsed && card.stage === 'draft' && card.rows.length && !expanded) {
        line(s(`  ${card.rows.length} choices · ${k('card')} to review`, dim))
      } else {
        drawRows(card.rows, card.focus, card.stage === 'draft')
        if (card.stage === 'draft' && card.rows.length) {
          lines.push({ parts: [], indent: 0 })
          line(s(inCard ? `  ${pair('up', 'down')} choice · ${pair('prev', 'next')} or 1–9 option · ${k('own')} your own answer · ${k('drop')} drop · ${k('back')} back` : `  ${k('card')} choices · ${k('read')} read now`, dim))
        }
        if (card.sketch && card.sketch.lines.length) {
          line(s(`  ${card.sketch.title}`, (x) => t.bold(x)))
          for (const text of card.sketch.lines) line(s(`  ${text}`, dim))
        }
      }
    }
    // Enter mode: say what Enter does next.
    if (settings.mode === 'enter' && view.text.trim() !== '' && (!card || card.stage === 'draft') && !card?.reading) {
      if (card?.read && !inCard) line(s(`  Enter sends · ${k('card')} changes a choice first`, dim))
      else if (!card?.rows.length) line(s('  Enter reads the draft', dim))
    }
    if (card?.stage === 'turn' && card.rows.length) {
      line(s(inCard ? `  ${pair('up', 'down')} choice · ${pair('prev', 'next')} or 1–9 switch it (the agent gets it at its next step) · ${k('back')} back` : `  ${k('card')} switch the agent's choices`, dim))
    }
    if (view.receipt && !turnActive) {
      line(s('  Receipt', (x) => t.bold(t.fg('accent', x))))
      if (view.receipt.yours.length) line(s('  Yours: ', (x) => x), s(view.receipt.yours.join('; '), (x) => t.fg('accent', x)))
      if (card?.stage === 'after') {
        // The agent's choices stay switchable: a switch writes the follow-up prompt into the editor.
        drawRows(card.rows, card.focus, false)
        line(s(inCard ? `  ${pair('up', 'down')} choice · ${pair('prev', 'next')} or 1–9 switch it (writes the follow-up) · ${k('drop')} drop · ${k('back')} back` : `  ${k('card')} switch a choice (writes a follow-up)`, dim))
      } else {
        for (const a of view.receipt.agent) {
          const was = a.was ? [s(` (was ${a.was})`, dim)] : []
          line(s(`  ${a.label}: `, (x) => x), s(a.value, (x) => t.bold(t.fg('accent', x))), ...was)
        }
      }
    }
    if (view.note) line(s(`  ${view.note}`, (x) => t.fg('warning', x)))
    ctx.ui.setWidget(WIDGET, () => new MarginWidget(lines, visibleWidth), { placement: 'aboveEditor' })
  }

  /**
   * Every raw key, before the editor takes it. The card's keys are consumed here; the other keys
   * pass through, and the draft is read from the editor once it has taken them.
   */
  function onKey(data: string): { consume: true } | undefined {
    // With the kitty keyboard protocol a key also sends a release, which parses as the same key: acting on
    // it would fire every card key twice. A release is swallowed only when its press was.
    if (isKeyRelease(data)) {
      if (swallowed === null || parseKey(data) !== swallowed) return undefined
      swallowed = null
      return { consume: true }
    }
    const result = onPress(data)
    swallowed = result ? parseKey(data) ?? null : null
    return result
  }

  function onPress(data: string): { consume: true } | undefined {
    if (!ctx || settings.mode === 'off' || promptOpen) return undefined
    if (!bridge) {
      if (pressed(data, 'read')) {
        void ensureReady().then((ready) => ready?.readNow())
        return { consume: true }
      }
      const text = ctx.ui.getEditorText()
      if (settings.mode === 'enter' && !turnActive && matchesKey(data, 'enter') &&
        !text.trim().startsWith('/') && text.trim().split(/\s+/).length >= 6) {
        if (!enterPending) {
          const epoch = generation
          enterPending = true
          void ensureReady().then(() => {
            if (epoch !== generation) return
            enterPending = false
            if (ctx?.ui.getEditorText() === text && settings.mode === 'enter') onPress(data)
          })
        }
        return { consume: true }
      }
      return undefined
    }
    if (pressed(data, 'read')) {
      bridge?.readNow()
      return { consume: true }
    }
    if (inCard && cardKey(data)) return { consume: true }
    if (pressed(data, 'card') && bridge?.hasChoices()) {
      inCard = true
      turnOpen = true
      expanded = true
      repaint()
      return { consume: true }
    }
    const text = ctx.ui.getEditorText()
    // A slash command runs as it is typed, and a follow-up MarginCue wrote was already read; only a prompt
    // the person typed waits for the reading.
    if (matchesKey(data, 'enter') && settings.mode === 'enter' && !turnActive && text.trim() !== '' && !text.trim().startsWith('/') && text !== lastFill) {
      // Read at the first Enter, and send at the next one. While the reading is still coming, Enter waits.
      if (enterPending) return { consume: true }
      if (enterRead === text) return bridge?.reading() ? { consume: true } : undefined
      if (names && settings.refs && text.trim().split(/\s+/).length >= 6) {
        const owner = bridge
        owner?.draft(text)
        enterPending = true
        void names.ensure(text).then((matched) => {
          enterPending = false
          if (owner !== bridge || !ctx || ctx.ui.getEditorText() !== text || settings.mode !== 'enter') return
          if (!matched) owner?.externalMatch(text, [], [])
          if (owner?.enter(text)) enterRead = text
        })
        return { consume: true }
      }
      if (bridge?.enter(text)) {
        enterRead = text
        return { consume: true }
      }
      return undefined
    }
    if (!matchesKey(data, 'enter')) {
      setTimeout(() => {
        if (!live() || !ctx) return
        const now = ctx.ui.getEditorText()
        if (now !== lastText) {
          lastText = now
          expanded = false
          bridge?.draft(now)
          names?.schedule(now)
        }
      }, 0)
    }
    return undefined
  }

  /**
   * A key while the card has the keys. True when the card took it. Any other key leaves the card and goes to
   * the editor, so typing never gets stuck.
   */
  function cardKey(data: string): boolean {
    const leave = () => {
      inCard = false
      repaint()
    }
    if (!bridge?.hasChoices()) {
      leave()
      return false
    }
    // In this order, so a key bound to two actions does the first.
    if (pressed(data, 'back')) {
      leave()
      return true
    }
    const moves = [['up', 'up'], ['down', 'down'], ['prev', 'left'], ['next', 'right']] as const
    for (const [action, dir] of moves) {
      if (pressed(data, action)) return bridge.move(dir)
    }
    if (/^[1-9]$/.test(data)) {
      bridge.pick(Number(data))
      return true
    }
    if (pressed(data, 'own')) {
      const row = bridge.focusedDraftRow()
      if (row) void askOwn(row.id, row.label)
      return true
    }
    if (pressed(data, 'drop')) {
      bridge.dismiss()
      if (!bridge.hasChoices()) leave()
      return true
    }
    leave()
    return false
  }

  // /margincue: the settings in a floating panel. ctrl+s saves them, and they apply at once.
  pi.registerCommand('margincue', {
    description: 'Change MarginCue settings',
    handler: async (_args, c) => {
      if (c.mode !== 'tui') return c.ui.notify('/margincue needs the interactive terminal', 'error')
      const { SettingsPanel } = await import('./panel')
      const models = {
        scoped: c.scopedModels.map(({ model }) => `${model.provider}/${model.id}`),
        all: c.modelRegistry.getAvailable().map((model) => `${model.provider}/${model.id}`),
      }
      await c.ui.custom<boolean>((_tui, theme, _keybindings, done) => new SettingsPanel(settings, PROFILES, theme, (next) => {
        saveSettings(settingsPath(getAgentDir()), next)
        settings = next
        bridge?.configure(toConfig(next))
        if (next.mode !== 'off' && !bridge) void ensureReady()
        // Run a worker only while the feature is enabled.
        if (!next.refs || next.mode === 'off') {
          names?.dispose()
          names = null
          bridge?.vocabulary(null)
        } else if (bridge && NamesWorkerClass) {
          if (!names) names = makeNames(NamesWorkerClass)
          reindex(true)
        }
        c.ui.notify('MarginCue settings saved', 'info')
      }, done, models), {
        overlay: true,
        // Centred, but the top edge is fixed a quarter down the screen, so the panel grows downward
        // as descriptions change instead of jumping. A % row would move with the panel's height.
        overlayOptions: () => ({ width: 80, maxHeight: '85%', col: '50%', row: Math.floor((process.stdout.rows ?? 40) / 4) }),
      })
    },
  })

  function makeNames(WorkerClass: typeof NamesWorker): NamesWorker {
    return new WorkerClass(
      (map, lenses) => bridge?.externalIndex(map, lenses),
      (text, mentions, folders) => bridge?.externalMatch(text, mentions, folders),
    )
  }

  async function ensureReady(): Promise<ReturnType<typeof createBridge> | null> {
    if (!ctx || settings.mode === 'off') return null
    if (bridge) return bridge
    if (initializing) return initializing
    const owner = ctx
    const epoch = generation
    const loading = (async () => {
      const [assetModule, bridgeModule, cardModule, workerModule] = await Promise.all([
        import('./assets'), import('./bridge'), import('./core/card'), import('./names'),
      ])
      if (ctx !== owner || generation !== epoch || settings.mode === 'off') return null
      assets = assetModule.ASSETS
      joinList = cardModule.joinList
      NamesWorkerClass = workerModule.NamesWorker
      bridge = bridgeModule.createBridge(assets, {
        now: () => performance.now(),
        setTimer: (ms, fire) => {
          const timer = setTimeout(fire, ms)
          return () => clearTimeout(timer)
        },
        show: paint,
        amend: (text) => {
          // Only a running turn can take it: while idle, steer would start a new turn.
          if (ctx && !ctx.isIdle()) pi.sendUserMessage(text, { deliverAs: 'steer' })
        },
        // Effects arrive while the core is still handling an event: act on them once it is done.
        fill: (text, replaces) => queueMicrotask(() => {
          if (!ctx) return
          const box = ctx.ui.getEditorText()
          // Never overwrite what the person is writing; only an empty box or an earlier fill.
          if (box !== '' && box !== replaces && box !== lastFill) return
          if (text === '' && box === '') return
          lastFill = text || null
          ctx.ui.setEditorText(text)
          lastText = text
          bridge?.draft(text)
        }),
        learn: (key, label) => queueMicrotask(async () => {
          // A typed answer has no listed option to count.
          if (!ctx || !label.trim()) return
          const owner = bridge
          try {
            const picks = await saveLearned(learnedPath(getAgentDir()), ctx.cwd, key, label)
            if (bridge === owner) bridge?.learned(picks)
          } catch {
            // A pick that cannot be counted is still sent.
          }
        }),
        complete: async ({ system, prompt, maxTokens, signal }) => {
          const model = ctx ? pickModel(ctx) : undefined
          if (!ctx || !model) return null
          // The previous exchange goes last in the system text, so the fixed part before it stays cached.
          const session = ctx.sessionManager
          const context = settings.context
            ? cachedContext(session.getLeafId(), () => session.getBranch())
            : null
          const full = context ? [...system, context] : system
          const message = await ctx.modelRegistry.complete(
            model,
            { systemPrompt: full.join('\n\n'), messages: [{ role: 'user', content: prompt, timestamp: Date.now() }] },
            { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]), maxTokens },
          )
          const text = textOf(message.content)
          // Provider failures can arrive as an assistant message instead of throwing.
          if (message.stopReason === 'error' || message.stopReason === 'aborted' || !text.trim()) return null
          return text
        },
      }, toConfig(settings))
      bridge.config()
      bridge.learned(loadLearned(learnedPath(getAgentDir()), owner.cwd))
      names?.dispose()
      names = settings.refs ? makeNames(workerModule.NamesWorker) : null
      indexedAt = -Infinity
      reindex(true)
      // The editor may have changed while modules were loading; replay the current draft once.
      const draft = owner.hasUI ? owner.ui.getEditorText() : ''
      if (draft) {
        lastText = draft
        bridge.draft(draft)
        names?.schedule(draft)
      }
      if (turnActive) bridge.turnStart()
      return bridge
    })()
    initializing = loading
    try {
      return await loading
    } catch (error) {
      if (ctx === owner && generation === epoch) owner.ui.notify(`MarginCue could not start: ${error}`, 'error')
      return null
    } finally {
      if (initializing === loading) initializing = null
    }
  }

  pi.on('session_start', (_event, c) => {
    generation++
    ctx = c
    enterRead = null
    enterPending = false
    turnActive = false
    turnOpen = false
    expanded = false
    inCard = false
    lastView = null
    lastText = ''
    lastFill = null
    promptOpen = false
    cachedContext = createContextCache()
    settings = loadSettings(settingsPath(getAgentDir()), PROFILES)
    bridge?.dispose()
    bridge = null
    names?.dispose()
    names = null
    initializing = null
    unlisten?.()
    unlisten = c.ui.onTerminalInput(onKey)
    if (startupTimer) clearTimeout(startupTimer)
    if (settings.mode !== 'off') startupTimer = setTimeout(() => {
      startupTimer = null
      void ensureReady()
    }, 0)
  })

  pi.on('ui_prompt_start', () => {
    promptOpen = true
  })
  pi.on('ui_prompt_end', () => {
    promptOpen = false
  })

  // The agent learns to mark its own choices, so the person can see them on the receipt.
  pi.on('before_agent_start', async (event, c) => {
    if (!c.hasUI || settings.mode === 'off') return
    await ensureReady()
    if (!live() || !assets?.blanksProtocol) return
    const options = event.systemPromptOptions
    options.sections = { ...options.sections, margincue_blanks: assets.blanksProtocol }
  })

  // Enter sends the draft: the core attaches picks and open choices, and the text the agent gets changes.
  pi.on('input', async (event) => {
    if (settings.mode === 'off' || event.source === 'extension') return
    const owner = await ensureReady()
    if (!owner || owner !== bridge) return
    // Ensure late name results cannot be attached to a different prompt.
    if (names && settings.refs) {
      owner.draft(event.text)
      const matched = await names.ensure(event.text)
      if (owner !== bridge) return
      if (!matched) owner.externalMatch(event.text, [], [])
    }
    const sent = owner.submit(event.text, event.streamingBehavior === undefined)
    enterRead = null
    lastText = ''
    lastFill = null
    expanded = false
    inCard = false
    const trace = traceFile()
    if (trace) {
      // A trace that cannot be written must not change what is sent.
      try {
        mkdirSync(dirname(trace), { recursive: true })
        appendFileSync(trace, `SENT ${JSON.stringify(sent)}\n`)
      } catch {}
    }
    return sent === event.text ? undefined : { action: 'transform' as const, text: sent }
  })

  pi.on('agent_start', () => {
    turnActive = true
    turnOpen = false
    if (live()) bridge?.turnStart()
  })

  // Each finished assistant message: its marked choices become switches while the turn runs.
  pi.on('message_end', (event) => {
    if (live() && event.message.role === 'assistant') bridge?.agentText(textOf(event.message.content))
  })

  // agent_settled: the run is final (no automatic continuation), so the receipt is built once.
  pi.on('agent_settled', () => {
    turnActive = false
    turnOpen = false
    if (live()) bridge?.turnEnd()
    // The turn may have added files and names.
    void reindex(false)
  })

  pi.on('session_shutdown', () => {
    generation++
    if (startupTimer) clearTimeout(startupTimer)
    startupTimer = null
    initializing = null
    unlisten?.()
    unlisten = null
    names?.dispose()
    names = null
    bridge?.dispose()
    bridge = null
    ctx = null
  })
}
