# MarginCue for pi

Shows how the agent will read your prompt, and the choices it would make alone, in a widget above the editor. Off by default.

This is a port of [MarginCue](https://github.com/fus3r/margincue) by Riad Darwish to pi. See [Credits](#credits).

## Install and start

Tested with Pi 1.6.1. Install from GitHub:

```sh
pi install git:github.com/btj93/pi-margincue
```

Restart Pi, open `/margincue`, set **Mode** to `auto` or `enter`, and save with Ctrl+S. A reading needs an available, authenticated model. The configured reading model is used when available; otherwise MarginCue uses the session model if available, or another available model. Model calls may incur provider charges.

To remove the package, run `pi remove git:github.com/btj93/pi-margincue`.

## Privacy

When enabled, draft readings send the prompt to the selected model provider, potentially before you press Enter. With Names enabled, readings also include a repository outline, matching file paths and declared names; the local index examines source files. With Last turn enabled, readings also include part of the preceding conversation. Trace is off by default; enabling it writes sent prompts to the chosen file. The extension has the same permissions as Pi.

## Settings file

`margincue.json` in Pi's agent directory (normally `~/.pi/agent/`; follows `PI_CODING_AGENT_DIR` and `--agent-dir`). Edit it with `/margincue`, or ask the agent to edit the JSON, for example:

- "Set MarginCue to enter mode."
- "Set MarginCue to auto mode, send only the choices I pick, and turn sketches on."

Changes made with `/margincue` apply when you save. Select **Model** and type to filter the list. The picker starts with scoped models when the session has a scope. Press Tab to switch between scoped and all available models. `MARGINCUE_MODEL` overrides the saved choice when set. After a direct edit to the file, run `/reload`.

| Key | Values | Default | What it does |
|---|---|---|---|
| `mode` | `off`, `auto`, `quiet`, `enter` | `off` | `off`: disabled. `auto`: reads after each pause. `quiet`: reads as you type but shows one line until you open the card (`ctrl+shift+c`). `enter`: the first Enter reads the draft, and the second sends it. |
| `send` | `open`, `picked` | `open` | `open`: your picks, plus the choices you left alone as open choices for the agent. `picked`: only your picks. (An old `all` reads as `open`.) |
| `read` | `auto`, `key` | `auto` | `key`: reads only on the read key (`ctrl+shift+r`). Ignored in `enter` mode. |
| `sketch` | `true`, `false` | `false` | Draws a small sketch of the result. Costs one extra model call. |
| `refs` | `true`, `false` | `true` | Checks names in the draft against the project's files and declarations (git, or ripgrep outside git). A name the project lacks becomes a row offering the closest real names. Never indexes your home folder. |
| `context` | `true`, `false` | `false` | Gives the reading your previous prompt and the last 2,000 characters of the agent's reply, so follow-ups like "do the same" or "change it back" are read against what just happened. More input tokens per reading, and the agent's reply goes to the reading model. |
| `language` | `en`, `auto` | `en` | `auto`: readings in the draft's language. |
| `profile` | `general`, `ml-research`, `product`, `system-design` | `general` | The kind of work the readings assume. |
| `model` | `provider/model-id` | `anthropic/claude-haiku-5-5` | The model that reads drafts. Must contain `/`. Falls back to an available model when it cannot be used. |
| `trace` | a file path, or `""` | `""` | Appends each sent prompt to this file. The file holds your prompts. |
| `keys` | an object, see [Keys](#keys) | see below | The key for each action. |

A missing key or an invalid value falls back to its default. Unknown keys are ignored.

Example:

```json
{
  "mode": "enter",
  "send": "picked",
  "read": "auto",
  "sketch": false,
  "refs": true,
  "context": false,
  "language": "en",
  "profile": "general",
  "model": "anthropic/claude-haiku-5-5",
  "trace": ""
}
```

When set, the environment variables `MARGINCUE_MODEL` and `MARGINCUE_TRACE` override `model` and `trace`.

## Keys

Change them under **Keys** in `/margincue`, or in the `keys` object of `margincue.json`. Each action takes one key or a list, in pi's key syntax (`alt+c`, `ctrl+k`, `f2`, `up`, `o`; letters lowercase, so write `shift+o` for `O`):

```json
"keys": {
  "card": ["ctrl+shift+c", "alt+c"], "read": ["ctrl+shift+r", "alt+r"],
  "up": "up", "down": "down", "prev": "left", "next": "right",
  "own": "o", "drop": "x", "back": ["escape", "enter"]
}
```

`ctrl+shift+…` keys need a terminal with the kitty keyboard protocol (Rex, kitty, Ghostty, WezTerm); elsewhere they arrive as plain `ctrl+…`, so the `alt+` fallbacks stay bound and the hints name whichever works. `card` and `read` are pressed while you type, so they need a modifier (`alt+`, `ctrl+`, ...) or an f-key. A key pi can't read is dropped, and an action left with no valid key keeps its default. If two card actions share a key, the first in the list above wins. Digits `1`–`9` always pick an option and can't be rebound. Hints on the card show your keys. Run `/reload` after editing the file by hand.

Defaults:

- `ctrl+shift+c` (or `alt+c`): put the keys on the card. Then:
  - `↑` / `↓`: previous / next choice.
  - `←` / `→`, or `1`–`9`: change the focused choice.
  - `o`: type your own answer (or click `✎ your own…`). Picking a listed option afterwards replaces it.
  - `x`: drop the choice, so it is not sent.
  - `Esc` or `Enter`: back to the editor. Enter here does not send. Any other key also goes back to the editor and is typed.
- A click on an option or a choice works without opening the card.
- `ctrl+shift+r` (or `alt+r`): read the draft now.

On the card, ○/● marks a pick-one choice and ☐/☑ a pick-any one. A choice starts blank (`___`): nothing is picked for you. Options are in the accent colour, and the ones you tick are bold. Unticking everything makes the choice open again.
- While the agent works, `ctrl+shift+c` then `←→` or `1`–`9` switches one of its marked choices. The agent gets the change at its next step.
- After a turn, the agent's choices stay on the receipt. Switching one (`ctrl+shift+c`, then `←→` or `1`–`9`) writes a follow-up prompt into the editor ("Change …"), which you send with Enter. It never overwrites text you typed.

## Learned picks

An option you pick twice in a row for the same choice becomes that choice's default (shown as "your usual"). Counts are kept per project in `margincue-learned.json` in Pi's agent directory, never in the project. Delete the file to forget them. Concurrent updates use a lock directory beside it; if Pi crashes during a write, remove `margincue-learned.json.lock` after ensuring no session is writing.

## Contributing

Bug reports and pull requests are welcome. To run the tests from a checkout, install [Bun](https://bun.sh/) and run `bun test`. After changing `names-worker.ts`, `repo-index.ts`, `core/grounding.ts`, or `core/project.ts`, run `bun run build:worker` and include the generated `names-worker.mjs`. Run `bun run bench/performance.ts` for local synthetic performance measurements. Please describe the Pi version and steps to reproduce UI issues. Do not include private prompts, credentials, or trace files in reports.

## Credits

Based on [fus3r/margincue](https://github.com/fus3r/margincue). `core/` and `assets.ts` are copied from its Claude Code mod (`mods/claude-code/core` and `mods/claude-code/hooks/assets.ts`), under the MIT License, Copyright (c) 2026 Riad Darwish. The full notice is in [LICENSE](LICENSE).

Changes from upstream:
- `core/card.ts`, `core/core.ts`, `core/decisions.ts`, and `core/types.ts` add the "none of the above" option and decision lines that list the question and the options not chosen.
- `index.ts`, `bridge.ts`, `panel.ts`, `settings.ts`, and `widget.ts` are new. They are the pi host, written in place of upstream's Claude Code host.

The pi port and these changes are Copyright (c) 2026 Jeffrey Cheung, under the same MIT License.

Upstream MarginCue credits [Bruce Liu's Feedforward](https://x.com/liu_xingyu/status/2121015724374397183) as its inspiration.
