# shiftshift

Open-source, local-first capture utility for AI workflows — an alternative to [Copper](https://shadcn.com/copper) built on [Electrobun](https://github.com/blackboardsh/electrobun) with storage via a pluggable store interface (atproto spaces adapter first).

Double-tap Shift anywhere:
- text selected → captured instantly
- nothing selected → Raycast-style input spawns; type/paste, `enter` saves, `esc` dismisses

Features:
- **Clipboard watch** — everything you copy is captured automatically (own writes excluded)
- **`/todo` prefix** — type `/todo buy milk` to file a todo; `Tab` cycles the list filter (all → notes → todos)
- **Dedupe** — identical captures within a window collapse into one item
- **Backends** — local SQLite (default) or an atproto space via `settings.json` (`backend: "atproto"` + app password)

Data lives in your own atproto space (private, single-member, synced to your PDS) — or plain local SQLite if you don't want an account.

## Try it

**Daily use (recommended)** — stable build, permanent install:

```sh
bash scripts/install-app.sh
```

This builds, patches (Retina + URL scheme), signs with your stable identity,
installs to `/Applications/shiftshift.app`, and launches it. First run only:
add `/Applications/shiftshift.app` in System Settings → Privacy → Security →
Accessibility (the app's footer link opens the right pane). The grant persists
across rebuilds — same identity, same path. Re-run the script anytime to update.

**Development loop:**

```sh
hutch start        # dev build + patch watcher; auto-rebuilds on save
```

Note: dev builds self-modify their bundle at runtime (HMR scratch), so macOS
treats each dev launch as untrusted — selection capture won't work in dev
mode. Use the installed app for anything involving permissions.

**Verify everything:**

```sh
nix develop -c bash scripts/e2e-smoke.sh   # typecheck + tests + boot + screenshots
```

Screenshots land in `artifacts/screens/`.

## Commands

Type `/` in the capture input to see suggestions:

| Command | Effect |
|---|---|
| `/todo <text>` | capture as a todo |
| `/tpl` | list snippet templates → click to copy (supports `{{date}}`, `{{time}}`, `{{clipboard}}`) |
| `/settings` | open the settings panel |
| `/help` | list commands |

Keyboard: `↑↓` browse · `⏎` copy/save · `⌥↑↓` move row · `⌘⏎` quick-save
(input) / note↔todo (row) · `⌘Y` pin/unpin · `⌘L` queue mode · `Tab` filter or
complete commands · `esc` dismiss.

### CLI capture

```sh
shift "idea from the terminal"
shift -t "todo from a script"      # capture as todo
git log -1 --format=%B | shift     # stdin works too
```

Installed to `~/.local/bin/shift` by `install-app.sh`. Requires the app running.

### Snippet templates

Add to `settings.json`:

```json
"snippets": [
  { "name": "standup", "text": "Yesterday: … Today: … Blocks: …" },
  { "name": "review checklist", "text": "Security ✓  Tests ✓  {{date}}" }
]
```

Variables: `{{date}}`, `{{time}}`, `{{clipboard}}` — expanded when copied.

Pinned items (`⌘Y`) sort first and never expire. Reorder rows with `⌥↑/↓` —
moved items get fractional ranks that interleave naturally with new captures.

## Sync backends

Configure via `/settings` or `~/.local/share/shiftshift/settings.json`:

- **local** (default) — SQLite under `~/.local/share/shiftshift/`
- **atproto space** — private records on your PDS (spaces alpha)
- **s3** — any S3-compatible bucket (R2, MinIO, B2, AWS); one JSON object per capture

## Development

Requires [Nix](https://nixos.org) with flakes; the toolchain (hutch, bun, node) is provided via direnv:

```sh
direnv allow                       # first time entering the repo
hutch install                      # deps per hutch.lock
hutch pm exec tsc --noEmit         # typecheck
hutch test src                     # unit tests
hutch start                        # dev mode (patch+sign watcher included)
```

One-time machine setup:

```sh
bash scripts/make-codesign-cert.sh # stable codesigning identity (keychain)
```

Layout:

```
src/
├── main.ts            wiring: store → service → palette + double-Shift detector
├── palette.ts         Warren UI overlay (input palette / flash toast)
├── store/             Store interface + SQLite LocalAdapter + TID generation
├── capture/           Effect service, double-Shift FFI, selection grabber
└── lib/               fuzzy scoring
```

> ⚠️ targets the [atproto spaces alpha](https://atproto.com/blog/atproto-spaces-alpha): expect breaking changes. Full plan and decisions log: `plans/shiftshift.md`.
