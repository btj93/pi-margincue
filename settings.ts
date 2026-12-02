// MarginCue settings: the file, its defaults, and the values each setting can take.
// Invalid or missing values fall back to the defaults, so a bad file never stops the extension.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJson } from './storage'

const MODES = ['off', 'auto', 'quiet', 'enter'] as const
const SENDS = ['open', 'picked'] as const
const READS = ['auto', 'key'] as const
const LANGUAGES = ['en', 'auto'] as const

export type Settings = {
  /** off: MarginCue does nothing. The default, so a fresh install makes no model calls. */
  mode: (typeof MODES)[number]
  send: (typeof SENDS)[number]
  read: (typeof READS)[number]
  sketch: boolean
  /** Check names in the draft against the project's files and declarations. */
  refs: boolean
  /** Give the reading the previous prompt and the end of the agent's reply. */
  context: boolean
  language: (typeof LANGUAGES)[number]
  profile: string
  /** provider/model-id for the readings. MARGINCUE_MODEL overrides it when set. */
  model: string
  /** A file that records each prompt sent, or '' for none. MARGINCUE_TRACE overrides it when set. */
  trace: string
  /** The keys for each action, in pi's key syntax. */
  keys: Keys
}

/**
 * The actions a key can be bound to. `editor` actions are pressed while you type, so they need a modifier
 * (or an f-key): a bare key there would stop that character being typed. The others work inside the card.
 */
export const KEY_ACTIONS = {
  card: { label: 'Open card', description: 'put the keys on the choices card', editor: true, default: ['ctrl+shift+c', 'alt+c'] },
  read: { label: 'Read now', description: 'read the draft now', editor: true, default: ['ctrl+shift+r', 'alt+r'] },
  up: { label: 'Previous choice', description: 'in the card: the choice above', editor: false, default: ['up'] },
  down: { label: 'Next choice', description: 'in the card: the choice below', editor: false, default: ['down'] },
  prev: { label: 'Previous option', description: 'in the card: the option before', editor: false, default: ['left'] },
  next: { label: 'Next option', description: 'in the card: the option after', editor: false, default: ['right'] },
  own: { label: 'Own answer', description: 'in the card: type your own answer', editor: false, default: ['o'] },
  drop: { label: 'Drop', description: 'in the card: drop the choice, so it is not sent', editor: false, default: ['x'] },
  back: { label: 'Back', description: 'in the card: back to the editor (never sends)', editor: false, default: ['escape', 'enter'] },
} as const

export type KeyAction = keyof typeof KEY_ACTIONS
export type Keys = Record<KeyAction, string[]>

const defaultKeys = (): Keys =>
  Object.fromEntries(Object.entries(KEY_ACTIONS).map(([action, info]) => [action, [...info.default]])) as Keys

const NAMED = ['escape', 'esc', 'enter', 'return', 'tab', 'space', 'backspace', 'delete', 'insert', 'clear', 'home', 'end',
  'pageup', 'pagedown', 'up', 'down', 'left', 'right', ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]
const MODIFIERS = ['ctrl', 'shift', 'alt', 'super']

/** A key in pi's syntax, normalised (lowercase, pageUp/pageDown as pi spells them), or null when it is not one. */
export function parseKeyId(text: string): string | null {
  const parts = text.trim().toLowerCase().split('+')
  const base = parts.pop() ?? ''
  if (parts.some((mod) => !MODIFIERS.includes(mod)) || new Set(parts).size !== parts.length) return null
  if (!NAMED.includes(base) && !/^[\x21-\x7e]$/.test(base)) return null
  const named = base === 'pageup' ? 'pageUp' : base === 'pagedown' ? 'pageDown' : base
  return [...parts, named].join('+')
}

/** Whether a key can be pressed while typing without eating a character or an editing key. */
const editorSafe = (id: string) => id.includes('+') || /^f\d+$/.test(id)

/** The valid keys among `raw` for one action; the default when none is valid. */
export function parseBinding(action: KeyAction, raw: unknown): string[] {
  const list = typeof raw === 'string' ? raw.split(/[\s,]+/) : Array.isArray(raw) ? raw : []
  const ids = list.flatMap((item) => (typeof item === 'string' ? [parseKeyId(item)] : []))
    .filter((id): id is string => id !== null && (!KEY_ACTIONS[action].editor || editorSafe(id)))
  const unique = [...new Set(ids)]
  return unique.length ? unique : [...KEY_ACTIONS[action].default]
}

export function parseKeys(raw: unknown): Keys {
  const o = (raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const keys = defaultKeys()
  for (const action of Object.keys(KEY_ACTIONS) as KeyAction[]) keys[action] = parseBinding(action, o[action])
  return keys
}

/** How a key reads in a hint: arrows as arrows. */
export function keyLabel(id: string): string {
  return ({ up: '↑', down: '↓', left: '←', right: '→', escape: 'esc' } as Record<string, string>)[id] ?? id
}

export const DEFAULTS: Settings = {
  mode: 'off', send: 'open', read: 'auto', sketch: false, refs: true, context: false, language: 'en', profile: 'general',
  model: 'anthropic/claude-haiku-5-5', trace: '', keys: defaultKeys(),
}

/** The settings with one value each; `keys` has its own sub-list in the panel. */
export type Field = Exclude<keyof Settings, 'keys'>

export type FieldInfo = {
  label: string
  description: string
  /** The values the setting cycles through. Absent for free text, which the panel edits in a box. */
  values?: readonly string[]
}

/** How the panel shows each setting. */
export function fieldsFor(profiles: readonly string[]): Record<Field, FieldInfo> {
  return {
    mode: {
      label: 'Mode',
      description: 'off: disabled · auto: read after each pause · quiet: read as you type, one line until you open the card (ctrl+shift+c) · enter: read when you press Enter, then Enter again sends',
      values: MODES,
    },
    send: {
      label: 'Send',
      description: 'open: your picks, plus the choices you left alone as open choices for the agent · picked: only your picks, no open choices',
      values: SENDS,
    },
    read: {
      label: 'Read',
      description: 'auto: read after each pause · key: read only when you press the read key (ctrl+shift+r)',
      values: READS,
    },
    sketch: {
      label: 'Sketch',
      description: 'draw a small sketch of the result under the choices (one extra model call)',
      values: ['off', 'on'],
    },
    refs: {
      label: 'Names',
      description: 'check names in your draft against the project (git or ripgrep), and offer the closest real names',
      values: ['on', 'off'],
    },
    context: {
      label: 'Last turn',
      description: "give the reading your previous prompt and the end of the agent's reply, so follow-ups like \"do the same\" are read right (more tokens per reading)",
      values: ['off', 'on'],
    },
    language: {
      label: 'Language',
      description: 'en: readings in English · auto: in the language of your draft',
      values: LANGUAGES,
    },
    profile: {
      label: 'Profile',
      description: 'the kind of work the readings assume',
      values: profiles,
    },
    model: {
      label: 'Model',
      description: 'provider/model-id that reads your draft (MARGINCUE_MODEL overrides it)',
    },
    trace: {
      label: 'Trace file',
      description: 'writes each prompt sent to this file; empty for none (MARGINCUE_TRACE overrides it). It holds your prompts.',
    },
  }
}

/** The file's text for a setting value: booleans read as on/off. */
export function toText(field: Field, value: Settings[Field]): string {
  return typeof value === 'boolean' ? (value ? 'on' : 'off') : value
}

/** The setting value a panel text stands for. */
export function fromText(field: Field, text: string): Settings[Field] {
  if (field === 'sketch' || field === 'refs' || field === 'context') return text === 'on'
  return text as never
}

export function settingsPath(agentDir: string): string {
  return join(agentDir, 'margincue.json')
}

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

export function parseSettings(raw: unknown, profiles: readonly string[]): Settings {
  const o = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    // 'on' was the same as 'auto' for the choices card; old files keep working.
    mode: pick(o['mode'] === 'on' ? 'auto' : o['mode'], MODES, DEFAULTS.mode),
    // 'all' sent untouched choices at their default; choices no longer have one, so it reads as 'open'.
    send: pick(o['send'] === 'all' ? 'open' : o['send'], SENDS, DEFAULTS.send),
    read: pick(o['read'], READS, DEFAULTS.read),
    sketch: typeof o['sketch'] === 'boolean' ? o['sketch'] : DEFAULTS.sketch,
    refs: typeof o['refs'] === 'boolean' ? o['refs'] : DEFAULTS.refs,
    context: typeof o['context'] === 'boolean' ? o['context'] : DEFAULTS.context,
    language: pick(o['language'], LANGUAGES, DEFAULTS.language),
    profile: pick(o['profile'], profiles, DEFAULTS.profile),
    model: typeof o['model'] === 'string' && o['model'].includes('/') ? o['model'] : DEFAULTS.model,
    trace: typeof o['trace'] === 'string' ? o['trace'] : DEFAULTS.trace,
    keys: parseKeys(o['keys']),
  }
}

/** Reads the settings file. A missing or unreadable file gives the defaults. */
export function loadSettings(path: string, profiles: readonly string[]): Settings {
  try {
    return parseSettings(JSON.parse(readFileSync(path, 'utf8')), profiles)
  } catch {
    return { ...DEFAULTS, keys: defaultKeys() }
  }
}

/** Writes the file through a temporary name, so a crash cannot leave half a file. */
export function saveSettings(path: string, settings: Settings): void {
  writeJson(path, settings)
}
