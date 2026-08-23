# ShiftShift plan

Open-source, local-first alternative to [Copper by shadcn](https://shadcn.com/copper) — todo list / clipboard / scratchpad for AI workflows — where data persists through a pluggable store interface, with **atproto spaces** as the first adapter.

## Context

- Greenfield project at `~/dev/shiftshift`. No existing code.
- Reference product: Copper ($39, macOS-only) — double-Shift quick capture overlay, todos + clipboard history + scratchpad, local file storage.
- Backend primitive: [atproto spaces alpha](https://atproto.com/blog/atproto-spaces-alpha) (2026-08-20) — gated "mini-atproto" per space; DIDs, lexicon records in repos; no relay/firehose; direct PDS sync with realtime; access control (authority DID grants member DIDs), **not** encryption. Alpha: breaking changes likely, hosted sandbox PDS is disposable, weekly Thursday SDK/PDS drops.
- Electrobun ecosystem: Hutch CLI (`hutch electrobun init`), Cottontail runtime, typed RPC main↔webview, system webview default, Warren UI (`electrobun/main/ui`) GPU-rendered components (experimental).

## Goal

A fast, keyboard-first capture utility where "save the thing" never breaks flow, and your data lives in a store you own — starting with an atproto space on your own DID.

## What

v0.1 ("capture core"):

1. **Global quick capture**: double-tap Shift (configurable).
   - Text selected anywhere → selection is captured immediately (toast confirmation).
   - Empty selection → Raycast-style input spawns centered; paste/type, Enter saves, Esc dismisses.
2. **Capture history view**: the same overlay lists recent captures (scratchpad-style), searchable, copy-out with one keypress.
3. **Store interface** (`packages/store`) with two adapters:
   - `AtprotoSpaceAdapter` — records in a single-member atproto space via OAuth.
   - `LocalAdapter` — plain local persistence fallback that always works offline/no-account (also the dev/test seam).
4. Todos and clipboard-manager panes are explicitly **out of v0.1** — captured items are all one record type for now; panes arrive as views over the same store later.

## Why

- Copper is paid and macOS-only; the interaction model deserves a free, cross-platform, hackable version.
- Every existing capture tool locks private data in its own cloud or a local file. Atproto spaces give us: user-owned storage under their DID, portable across clients, private-by-default (single-member space), with realtime sync — the exact shape this app needs.
- Building early on the spaces alpha positions the project as a reference implementation of a non-trivial space consumer (the ecosystem currently has ~4 PDS implementations and few apps).

## How

### Conceptual model

```
┌────────────────────────────────────────────┐
│ webview: overlay UI (input / list)         │
│        ↑ typed RPC (Electrobun)            │
├────────────────────────────────────────────┤
│ main process (Effect)                      │
│  - global shortcut watcher                 │
│  - selection grabber (per-OS impl)         │
│  - CaptureService                          │
├────────────────────────────────────────────┤
│ Store interface                            │
│  put(item) / get(id) / list(q) / delete(id)│
│  subscribe(cb) → changes                   │
├───────────────┬────────────────────────────┤
│ LocalAdapter  │ AtprotoSpaceAdapter        │
│ sqlite/json   │ outbox → putRecord         │
│               │ pull: listRecords paging   │
│               │ live: space subscribeRepos │
│               │ LWW per rkey               │
└───────────────┴────────────────────────────┘
```

The Store is synchronous-feeling from the UI's perspective: every write lands locally first (optimistic), sync is background reconciliation. `subscribe` drives overlay/history updates regardless of which adapter is active.

### Operations / behavior

| Operation | Behavior |
|---|---|
| Capture (selection) | read clipboard-safe selection → `put({kind:'note', source:'selection'})` → toast |
| Capture (typed/pasted) | overlay input → Enter → `put(...)` → overlay closes |
| Search | fuzzy filter over recent N captures, keyboard-navigable |
| Copy-out | Enter/Cmd-C on item → to clipboard → overlay closes |
| Delete | Cmd-Backspace on item → tombstone/deleteRecord |
| Sync (atproto) | outbox drains → `com.atproto.repo.putRecord`; periodic + realtime pull reconcile |
| Auth (first run) | OAuth device/session flow against PDS; token stored in OS keychain |

### Tech choices

| Choice | Decision | Rationale |
|---|---|---|
| App shell | Electrobun | User decision; Bun-native TS everywhere, typed RPC, small bundles |
| UI layer | Warren UI if it covers our needs after a spike, else React+Tailwind+shadcn-style in `<electrobun-webview>` | Overlay is simple enough for Warren UI primitives (`ui.box`, `textInput`, `onKey`, `live`); spike decides — Warren is marked experimental |
| Effect TS | Yes, throughout main process + store packages | User decision; uniform error channels, retries, scheduling for sync/outbox |
| Sync framework | Custom thin layer (no PowerSync/Zero/ElectricSQL) | Those assume Postgres+sync-service topology; atproto repo semantics (TID rkeys = ordering, commit log = change feed, space subscribe = realtime) already provide the sync substrate; LWW-per-record suffices for single-user notes |
| CRDT (Automerge/Yjs) | Not in v0.1 | Single-user records don't need it; revisit for shared/team spaces |
| Auth | atproto OAuth from day 1 | User decision; app-passwords are legacy path |
| Local cache | SQLite (bun:sqlite) behind LocalAdapter | Doubles as offline cache for atproto adapter later |
| Package manager | pnpm workspaces (or Hutch-managed if init template dictates) | Match Hutch resolver behavior; decide during scaffold |

### Architecture

```mermaid
flowchart LR
    subgraph Main["Electrobun main process"]
        SC[ShortcutWatcher] --> CAP[CaptureService]
        SEL[SelectionGrabber] --> CAP
    end
    subgraph WebView
        OV[Overlay UI]
    end
    CAP <-- typed RPC --> OV
    CAP --> STORE[Store interface]
    STORE --> LOC[LocalAdapter\nsqlite]
    STORE --> ATP[AtprotoSpaceAdapter]
    ATP --> OUTBOX[Outbox queue] --> PDS[PDS putRecord]
    PDS --> PULL[listRecords + subscribeRepos] --> ATP
```

## What this allows

- Instant, flow-preserving capture of any selected text into storage you own.
- Offline-first usage; sync reconciles whenever connected.
- Swapping storage backends without touching UI or capture logic (the whole point of the Store interface).
- Future shared spaces (team prompt libraries) reusing the same adapter with multi-member ACLs.

## What this does not allow (v0.1)

- No todo pane, no dedicated clipboard-history daemon (paste-watch loop) — v0.2+.
- No E2E encryption: spaces are access control only; sensitive content is stored plaintext on the PDS (documented risk; encrypt-before-write lexicon convention is a future idea).
- No production-data guarantees: spaces alpha has no security review, no backups, sandbox PDS gets wiped. LocalAdapter is the durability floor until beta.
- No Windows/Linux guarantee until selection-grabbing is validated per-OS (double-Shift + selection APIs differ; macOS first).

## UI & UX

### Quick capture overlay (Raycast-style)

```
              screen (dimmed)
        ┌──────────────────────────┐
        │                          │
        │   ╔══════════════════╗   │
        │   ║ ▍type or paste…  ║   │  ← focused input
        │   ╠══════════════════╣   │
        │   ║ recent captures  ║   │  ↓↑ navigate, ⏎ copy-out
        │   ║ › last item      ║   │  ⌫ delete, esc dismiss
        │   ║   older item     ║   │
        │   ╚══════════════════╝   │
        └──────────────────────────┘
```

### Common interactions

| Action | Result |
|---|---|
| Double-Shift w/ selection | saved instantly, small toast "captured ✓" near cursor |
| Double-Shift empty | overlay opens, input focused |
| Type + filter-as-you-type | recent list narrows |
| Enter on list item | copies item, closes overlay |
| Esc | closes overlay, input discarded (already-typed text becomes draft? — open question) |
| Double-Shift while overlay open | closes overlay (toggle) |

## Data model

One lexicon for v0.1. NSID proposal (namespace TBD before publishing): `dev.shiftshift.capture`.

```mermaid
erDiagram
    SPACE ||--o{ capture : contains
    capture {
        string rkey PK "TID - ordering + LWW tiebreak"
        string kind "note (v0.1); todo|clipboard later"
        string text "captured content"
        string source "selection | typed | paste"
        string app "foreground bundle id, best-effort"
        datetime createdAt
    }
```

- Record `$type: dev.shiftshift.capture`, created via `com.atproto.repo.createRecord`.
- TID rkeys give chronological ordering and deterministic conflict resolution (LWW by TID).
- Space setup: single-member space whose authority is the user's own DID; space name recorded in app settings.

## Implementation steps

1. **Scaffold**: `hutch electrobun init` in `~/dev/shiftshift`, pick template, get hello-world window building; commit baseline. Spike Warren UI vs webview+React on a static mock of the overlay (decision gate).
2. **Capture plumbing**: global double-Shift listener in main process; overlay show/hide/toggle via typed RPC; Escape/Enter handling.
3. **Selection grabbing**: macOS implementation (accessibility API / cmd-c fallback strategy — spike), wired to instant-capture path; toast confirmation.
4. **Store interface + LocalAdapter**: Effect service `Store` tag, sqlite-backed LocalAdapter, subscribe via in-process emitter. Overlay list/search/copy-out working fully offline.
5. **OAuth + space bootstrap**: atproto OAuth login screen, resolve/create single-member space, persist session in keychain, expose connection status in overlay footer.
6. **AtprotoSpaceAdapter**: lexicon definition, createRecord writes via outbox, listRecords backfill into local mirror, LWW merge, `subscribeRepos`-style realtime listener; kill-switch env var to force LocalAdapter.
7. **Polish v0.1**: settings (shortcut rebinding, PDS choice incl. self-hosted), error toasts, packaging via Hutch bundle, README + LICENSE (MIT), publish alpha notes.
8. **Post-v0.1 seeds** (not started): clipboard watch daemon, todo pane as filtered view, second/third PDS interop testing (ZDS, rsky), encrypted-payload convention proposal.

## Open questions

1. Warren UI maturity: does `textInput` handle IME/multiline paste well enough for the overlay? (spike in step 1 decides React fallback)
2. Selection grabbing on macOS without accessibility permission prompt ugliness: use accessibility API (needs user grant) vs simulated Cmd-C clipboard roundtrip (mutates user clipboard)? Probably offer both, default to Cmd-C + clipboard restore.
3. Exact OAuth scope/flows supported by the alpha PDS for space-scoped tokens — may need to track spaces-alpha updates thread weekly.
4. Lexicon namespace: personal site NSID now vs community naming later if this becomes the reference app?
5. Does the alpha support creating a space programmatically via SDK, or is authority-side setup manual for now?
6. Draft preservation on Esc?

## Acceptance criteria

- [ ] Double-Shift with text selected in another app captures it within ~200ms with visible confirmation, no window focus steal.
- [ ] Double-Shift with nothing selected shows centered overlay input; typing filters recents; Enter saves; Esc dismisses.
- [ ] Captures survive app restart with zero network (LocalAdapter).
- [ ] With atproto adapter configured, a capture made offline appears in the space once connectivity returns.
- [ ] A capture created from a second client (script using the same lexicon) appears in the overlay within ~2s via realtime sync.
- [ ] Deleting in one place propagates; conflicting edits resolve deterministically (LWW by TID).
- [ ] `pnpm typecheck && pnpm test` green; sync layer unit-tested with a fake PDS transport.

## Decisions log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-08-22 | Electrobun over Electron/Tauri | User preference; Bun-native TS, typed RPC, small bundles |
| 2026-08-22 | Warren UI preferred, React+Tailwind+shadcn fallback | User prefers built-in components; Warren experimental so spike gates it |
| 2026-08-22 | atproto OAuth from day 1 | User decision; avoid legacy app-password path |
| 2026-08-22 | Custom thin sync instead of PowerSync/Zero/ElectricSQL | Those require Postgres+sync-service topology; atproto repos already provide ordered change feed + realtime; LWW sufficient for single-user v0.1 |
| 2026-08-22 | Project name/dir `~/dev/shiftshift` | Named after the core gesture |
| 2026-08-22 | v0.1 scope: capture core only (selection + overlay input + history), no todos/clipboard panes | Start small per user |
| 2026-08-22 | v0.1 gesture: double-Shift via `CGEventSourceFlagsState` FFI polling (no Accessibility needed); selection grab = osascript Cmd+C roundtrip w/ clipboard restore (Accessibility required, graceful fallback to input palette) | GlobalShortcut only supports accelerator combos; event taps need permissions; polling flags state doesn't |
| 2026-08-22 | Base template: electrobun `ui-launcher` (Warren UI command palette) | Closest shape to our overlay: global shortcut, transparent always-on-top Cottontail UI window, textInput + fuzzy list |
| 2026-08-22 | Record ids = atproto-compatible TIDs (base32-sortable, micros<<12\|clockid) so local ids map 1:1 to space record keys later | Free ordering + LWW tiebreak parity across adapters |

## Implementation status

- [x] Step 1–2 — Scaffold + capture plumbing. **UI pivoted from Warren to webview** (Warren's GPU text input lacked paste/IME/native feel and its surface ignored Retina backing scale); overlay is now a transparent system-WebKit BrowserWindow over typed RPC.
- [x] Step 3 — Selection grab via CGEventPost Cmd+C roundtrip; requires one-time Accessibility grant bound to the stable `shiftshift-codesign` identity (make-codesign-cert.sh).
- [x] Step 4 — Store interface + LocalAdapter (+ TID ids) + kind filter + dedupe.
- [x] Step 7 (partial) — settings.json service, Quit menu role, clipboard watch daemon, `/todo` prefix + Tab filter, relative timestamps, CI (ubuntu: prepare → typecheck → unit tests).
- [ ] Steps 5–6 — AtprotoSpaceAdapter SCAFFOLDED (com.atproto.space.* XRPC, offline outbox, polling subscribe, app-password auth; OAuth/DPoP pending alpha stabilization). Backend switch via settings.json `backend:"atproto"` — not yet validated against a live space PDS.
- [ ] Realtime: registerNotify-based push replaces polling when the alpha stabilizes.
