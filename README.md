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

## Development

Requires [Nix](https://nixos.org) with flakes; the toolchain (hutch, bun, node) is provided via direnv:

```sh
direnv allow                       # first time entering the repo
hutch install                      # deps per hutch.lock
hutch pm exec tsc --noEmit         # typecheck
hutch test src/store/local.test.ts # unit tests
hutch electrobun dev               # run the app in dev mode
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
