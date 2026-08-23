/**
 * LocalAdapter — SQLite-backed Store. The durability floor: works fully
 * offline, no account, and doubles as the local mirror for the atproto
 * adapter later.
 */
import { Effect } from "effect";
import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { newTID } from "./tid";
import type { CaptureItem, ListOptions, NewCapture, Store } from "./types";

export function defaultDbPath(): string {
	const dir = join(homedir(), ".local", "share", "shiftshift");
	mkdirSync(dir, { recursive: true });
	return join(dir, "captures.db");
}

export function makeLocalStore(dbPath: string = defaultDbPath()): Store {
	const db = new Database(dbPath, { create: true });
	db.exec("PRAGMA journal_mode = WAL;");
	db.exec(`
		CREATE TABLE IF NOT EXISTS captures (
			id TEXT PRIMARY KEY,
			kind TEXT NOT NULL,
			text TEXT NOT NULL,
			source TEXT NOT NULL,
			app TEXT,
			created_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_captures_created
			ON captures (created_at DESC);
	`);

	const insert = db.prepare(
		`INSERT INTO captures (id, kind, text, source, app, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
	);
	const selectAll = db.prepare(
		`SELECT id, kind, text, source, app, created_at AS createdAt
		 FROM captures ORDER BY created_at DESC, id DESC LIMIT ?`,
	);
	const selectByKind = db.prepare(
		`SELECT id, kind, text, source, app, created_at AS createdAt
		 FROM captures WHERE kind = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
	);

	const listeners = new Set<() => void>();
	const notify = () => {
		for (const cb of listeners) cb();
	};

	const store: Store = {
		put: (input: NewCapture) =>
			Effect.try({
				try: () => {
					const item: CaptureItem = {
						id: newTID(),
						kind: input.kind ?? "note",
						text: input.text,
						source: input.source,
						app: input.app ?? null,
						createdAt: Date.now(),
					};
					insert.run(
						item.id,
						item.kind,
						item.text,
						item.source,
						item.app,
						item.createdAt,
					);
					notify();
					return item;
				},
				catch: (cause) => new Error(`store put failed: ${String(cause)}`),
			}),
		get: (id) =>
			Effect.try({
				try: () => {
					const row = db
						.query<CaptureItem, [string]>(
							`SELECT id, kind, text, source, app, created_at AS createdAt
							 FROM captures WHERE id = ?`,
						)
						.get(id);
					return row ?? null;
				},
				catch: (cause) => new Error(`store get failed: ${String(cause)}`),
			}),
		list: (options?: ListOptions) =>
			Effect.sync(() => {
				const limit = options?.limit ?? 200;
				let rows: CaptureItem[];
				if (options?.kind) {
					rows = selectByKind.all(options.kind, limit) as CaptureItem[];
				} else {
					rows = selectAll.all(limit) as CaptureItem[];
				}
				const q = options?.query?.trim().toLowerCase();
				if (!q) return rows;
				return rows.filter((r) =>
					r.text.toLowerCase().includes(q),
				);
			}),
		remove: (id) =>
			Effect.try({
				try: () => {
					db.prepare("DELETE FROM captures WHERE id = ?").run(id);
					notify();
				},
				catch: (cause) => new Error(`store remove failed: ${String(cause)}`),
			}),
		subscribe: (cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
	};

	return store;
}
