// The MarginCue settings panel: a floating window with the settings in headed groups. Up and down
// move, enter or space changes a value, Enter on a text setting opens a box to type in, ctrl+s saves
// all, esc discards. Keys opens a sub-list with one box per action.

import type { Theme } from '@earendil-works/pi-coding-agent'
import { getSelectListTheme, getSettingsListTheme } from '@earendil-works/pi-coding-agent'
import type { Component, SettingItem, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui'
import { Input, SelectList, SettingsList, getKeybindings, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui'
import { KEY_ACTIONS, fieldsFor, fromText, parseBinding, toText } from './settings'
import type { Field, KeyAction, Keys, Settings } from './settings'

type Target = Field | 'keys'
type Item = { field: Target; label: string; description: string; values?: readonly string[] }
type Group = { title: string; items: Item[] }

/** The groups the panel shows, in order. Each setting keeps its label, description and values. */
const GROUPS: { title: string; fields: Target[] }[] = [
  { title: 'Reading and sending', fields: ['mode', 'read', 'refs', 'context', 'send'] },
  { title: 'Display', fields: ['sketch', 'language', 'profile'] },
  { title: 'Model and files', fields: ['model', 'trace'] },
  { title: 'Keys', fields: ['keys'] },
]

/** A one-line box for a text setting. Enter keeps the text, Esc keeps the old one. */
function textBox(label: string, current: string, done: (value?: string) => void): Component {
  const input = new Input({ prompt: `${label}: `, placeholder: 'type a value, then enter' })
  // As a paste, so the cursor ends after the old value (setValue leaves it at the start).
  input.handleInput(`\x1b[200~${current}\x1b[201~`)
  input.focused = true
  input.onSubmit = (value) => done(value.trim())
  input.onEscape = () => done()
  return input
}

const keysText = (keys: string[]) => keys.join(', ')
const keysSummary = (keys: Keys) => `card ${keys.card.join('/')} · read ${keys.read.join('/')} · …`

/**
 * The key sub-list: one box per action, keys separated by commas. A key that pi cannot read, or a bare key
 * for an action pressed while typing, is dropped; with none left, the action keeps its default.
 */
function keysList(keys: Keys, done: () => void): Component {
  const items: SettingItem[] = (Object.keys(KEY_ACTIONS) as KeyAction[]).map((action) => ({
    id: action,
    label: KEY_ACTIONS[action].label,
    description: `${KEY_ACTIONS[action].description} · default ${KEY_ACTIONS[action].default.join(', ')}`,
    currentValue: keysText(keys[action]),
    submenu: (value: string, close: (text?: string) => void) => textBox(KEY_ACTIONS[action].label, value, (text) =>
      close(text === undefined ? undefined : keysText(parseBinding(action, text)))),
  }))
  return new SettingsList(items, items.length, getSettingsListTheme(), (id, text) => {
    keys[id as KeyAction] = parseBinding(id as KeyAction, text)
  }, done)
}

export class SettingsPanel implements Component {
  private readonly staged: Settings
  private readonly original: string
  private confirmingDiscard = false
  private confirmLines: { discard: number; keep: number } | null = null
  private readonly groups: Group[]
  private readonly flat: Item[]
  private selected = 0
  private editing: { index: number; input: Component } | null = null
  private keysView: Component | null = null
  private modelPicker: Component | null = null
  /** Render line -> item index, so a click can find its row. */
  private lineItem = new Map<number, number>()

  constructor(
    current: Settings,
    profiles: readonly string[],
    private readonly theme: Theme,
    private readonly onSave: (next: Settings) => void,
    private readonly onClose: (saved: boolean) => void,
    private readonly models: { scoped: readonly string[]; all: readonly string[] },
  ) {
    this.staged = { ...current, keys: structuredClone(current.keys) }
    this.original = JSON.stringify(this.staged)
    const fields = fieldsFor(profiles)
    this.groups = GROUPS.map((group) => ({
      title: group.title,
      items: group.fields.map((field): Item => (field === 'keys'
        ? { field, label: 'Keys', description: 'the keys for each action; enter to change them. Digits 1–9 always pick an option in the card.' }
        : { field, label: fields[field].label, description: fields[field].description, values: fields[field].values })),
    }))
    this.flat = this.groups.flatMap((group) => group.items)
  }

  private valueOf(item: Item): string {
    if (item.field === 'keys') return keysSummary(this.staged.keys)
    return toText(item.field, this.staged[item.field])
  }

  /** One setting's row: the cursor, the label, and the value. The selected row is highlighted in full. */
  private row(item: Item, focused: boolean, inner: number): string {
    const t = this.theme
    const value = this.valueOf(item)
    const cursor = focused ? t.fg('accent', '›') : ' '
    const label = item.label.padEnd(16)
    // Arrows around the value indicate that left and right cycle through the choices.
    const shown = item.values && focused ? `‹ ${value} ›` : value
    const valueText = value === '' ? t.fg('dim', '(none)') : t.fg('accent', shown)
    const line = `${cursor} ${focused ? t.bold(label) : label} ${valueText}`
    const padded = line + ' '.repeat(Math.max(0, inner - 2 - visibleWidth(line)))
    return `  ${focused ? t.bg('selectedBg', padded) : padded}`
  }

  /** Enter or space on a row: step a choice, open a text box, or open the keys. */
  private activate(index: number): void {
    const item = this.flat[index]
    if (!item) return
    const field = item.field
    if (field === 'model') {
      const search = new Input()
      search.focused = true
      const keys = getKeybindings()
      const hasScope = this.models.scoped.length > 0
      let scope: 'scoped' | 'all' = hasScope ? 'scoped' : 'all'
      let matchCount = 0
      const makeList = (preferred: string) => {
        const query = search.getValue().trim().toLowerCase()
        const matches = this.models[scope].filter((model) => model.toLowerCase().includes(query))
        matchCount = matches.length
        const list = new SelectList(matches.map((model) => ({ value: model, label: model })), 8, getSelectListTheme())
        const selected = matches.indexOf(preferred)
        if (selected >= 0) list.setSelectedIndex(selected)
        list.onSelect = (item) => { this.staged.model = item.value; this.modelPicker = null }
        list.onCancel = () => { this.modelPicker = null }
        return list
      }
      let list = makeList(this.staged.model)
      const scopeKey = keys.getKeys('tui.input.tab').join('/')
      const scopeHint = hasScope && scopeKey ? ` · ${scopeKey} switch scope` : ''
      this.modelPicker = {
        render: (width) => [
          this.theme.bold('Choose reading model'),
          this.theme.fg('muted', 'Scope: ') + (hasScope
            ? this.theme.fg(scope === 'scoped' ? 'accent' : 'muted', 'scoped') + this.theme.fg('muted', ' | ') +
              this.theme.fg(scope === 'all' ? 'accent' : 'muted', 'all')
            : this.theme.fg('accent', 'all')),
          ...search.render(width),
          ...(matchCount ? list.render(width) : [this.theme.fg('dim', 'No matching models')]),
          this.theme.fg('dim', `Type to search${scopeHint} · ↑↓ move · enter select · esc back`),
        ],
        handleInput: (data) => {
          if (keys.matches(data, 'tui.input.tab')) {
            if (hasScope) {
              scope = scope === 'scoped' ? 'all' : 'scoped'
              list = makeList(list.getSelectedItem()?.value ?? this.staged.model)
            }
          } else if ((['tui.select.up', 'tui.select.down', 'tui.select.confirm', 'tui.select.cancel', 'tui.select.pageUp', 'tui.select.pageDown'] as const)
            .some((action) => keys.matches(data, action))) {
            list.handleInput(data)
          } else {
            const before = search.getValue()
            search.handleInput(data)
            if (before !== search.getValue()) list = makeList(this.staged.model)
          }
        },
        invalidate: () => { search.invalidate(); list.invalidate() },
      }
      return
    }
    if (field === 'keys') {
      this.keysView = keysList(this.staged.keys, () => { this.keysView = null })
      return
    }
    if (item.values) {
      this.cycle(index, 1)
      return
    }
    this.editing = {
      index,
      input: textBox(item.label, toText(field, this.staged[field]), (value) => {
        this.editing = null
        // An empty model is ignored; an empty trace file means none, so it is kept.
        if (value !== undefined && (value !== '' || field === 'trace')) Object.assign(this.staged, { [field]: fromText(field, value) })
      }),
    }
  }

  private cycle(index: number, direction: 1 | -1): void {
    const item = this.flat[index]
    if (!item?.values?.length || item.field === 'keys') return
    const at = item.values.indexOf(toText(item.field, this.staged[item.field]))
    const next = item.values[(at + direction + item.values.length) % item.values.length]!
    Object.assign(this.staged, { [item.field]: fromText(item.field, next) })
  }

  render(width: number): readonly string[] {
    const t = this.theme
    const inner = Math.max(20, width - 4)
    const out: string[] = []
    const add = (line: string) => out.push(truncateToWidth(line, width))
    this.lineItem = new Map()

    add('')
    add(`  ${t.bold(t.fg('accent', 'MarginCue settings'))}${this.isDirty() ? `  ${t.fg('warning', '● Unsaved changes')}` : ''}`)
    add(`  ${t.fg('dim', 'ctrl+s save all · esc close')}`)

    if (this.confirmingDiscard) {
      add('')
      add(`  ${t.bold('Discard unsaved changes?')}`)
      this.confirmLines = { discard: out.length, keep: out.length + 1 }
      add(`  ${t.fg('warning', '[y] Discard changes')}`)
      add(`  ${t.fg('accent', '[n] Keep editing (Esc)')}`)
      add('')
      return out
    }
    this.confirmLines = null

    if (this.modelPicker) {
      add('')
      for (const line of this.modelPicker.render(inner - 2)) add(`  ${line}`)
      add('')
      return out
    }

    if (this.keysView) {
      add('')
      add(`  ${t.bold('Keys')}  ${t.fg('dim', 'esc back')}`)
      for (const line of this.keysView.render(inner - 2)) add(`  ${line}`)
      add('')
      return out
    }

    // Each group has a heading and a blank line above it, so the window stays short enough to show a text box.
    let index = 0
    this.groups.forEach((group, n) => {
      if (n > 0) add('')
      add(`  ${t.bold(t.fg('accent', group.title))}`)
      for (const item of group.items) {
        const at = index
        this.lineItem.set(out.length, at)
        add(this.row(item, at === this.selected, inner))
        if (this.editing?.index === at) for (const line of this.editing.input.render(inner - 4)) add(`    ${line}`)
        index++
      }
    })

    add('')
    const description = this.flat[this.selected]?.description ?? ''
    for (const line of wrapTextWithAnsi(t.fg('muted', description), inner - 2)) add(`  ${line}`)
    add('')
    add(`  ${t.fg('dim', '↑↓ move · ←→ change · enter open/change · ctrl+s save · esc close')}`)
    add('')
    return out
  }

  private isDirty(): boolean {
    return JSON.stringify(this.staged) !== this.original
  }

  handleInput(data: string): void {
    if (this.confirmingDiscard) {
      if (data === 'y' || data === 'Y') this.onClose(false)
      else if (data === 'n' || data === 'N' || matchesKey(data, 'escape')) this.confirmingDiscard = false
      return
    }
    if (this.modelPicker) {
      this.modelPicker.handleInput?.(data)
      return
    }
    if (this.keysView) {
      this.keysView.handleInput?.(data)
      return
    }
    if (this.editing) {
      this.editing.input.handleInput?.(data)
      return
    }
    if (matchesKey(data, 'ctrl+s')) {
      this.onSave(this.staged)
      this.onClose(true)
      return
    }
    if (matchesKey(data, 'escape')) {
      if (this.isDirty()) this.confirmingDiscard = true
      else this.onClose(false)
      return
    }
    if (matchesKey(data, 'up')) this.selected = (this.selected - 1 + this.flat.length) % this.flat.length
    else if (matchesKey(data, 'down')) this.selected = (this.selected + 1) % this.flat.length
    else if (matchesKey(data, 'left')) this.cycle(this.selected, -1)
    else if (matchesKey(data, 'right')) this.cycle(this.selected, 1)
    else if (matchesKey(data, 'enter') || data === ' ') this.activate(this.selected)
  }

  /** A left click on a row selects it and acts on it, as enter does. */
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.confirmingDiscard) {
      if (event.type !== 'click' || event.button !== 'left') return undefined
      if (event.y === this.confirmLines?.discard) this.onClose(false)
      else if (event.y === this.confirmLines?.keep) this.confirmingDiscard = false
      else return undefined
      return { handled: true }
    }
    if (this.modelPicker || this.keysView || this.editing) return undefined
    if (event.type !== 'click' || event.button !== 'left') return undefined
    const index = this.lineItem.get(event.y)
    if (index === undefined) return undefined
    this.selected = index
    this.activate(index)
    return { handled: true }
  }

  invalidate(): void {}
}
