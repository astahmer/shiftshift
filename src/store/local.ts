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
	// lightweight migration: pinned column (ignore error if it exists)
	for (const col of ["pinned", "done", "rank"]) {
		try {
			db.exec(`ALTER TABLE captures ADD COLUMN ${col} INTEGER DEFAULT 0`);
		} catch {
			/* column already present */
		}
	}
	db.exec("UPDATE captures SET pinned = 0 WHERE pinned IS NULL");
	db.exec("UPDATE captures SET done = 0 WHERE done IS NULL");
	db.exec("UPDATE captures SET rank = 0 WHERE rank IS NULL");

	const insert = db.prepare(
		`INSERT INTO captures (id, kind, text, source, app, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
	);
	const COLS =
		"id, kind, text, source, app, created_at AS createdAt, COALESCE(pinned, 0) AS pinned, COALESCE(done, 0) AS done, COALESCE(rank, 0) AS rank";
	const selectAll = db.prepare(
		`SELECT ${COLS} FROM captures
		 ORDER BY pinned DESC, created_at DESC, id DESC LIMIT ?`,
	);
	const countAll = db.prepare("SELECT COUNT(*) AS c FROM captures");
	const countByKind = db.prepare("SELECT COUNT(*) AS c FROM captures WHERE kind = ?");

	const totalItems = (kind?: string): number => {
		const row = kind
			? (countByKind.get(kind) as { c: number })
			: (countAll.get() as { c: number });
		return row.c;
	};

	const selectByKind = db.prepare(
		`SELECT ${COLS} FROM captures WHERE kind = ?
		 ORDER BY pinned DESC, created_at DESC, id DESC LIMIT ?`,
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
							`SELECT ${COLS} FROM captures WHERE id = ?`,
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
		total: (kind) =>
			Effect.sync(() => totalItems(kind)),
		update: (id, patch) =>
			Effect.try({
				try: () => {
					const sets: string[] = [];
					const vals: Array<string | number> = [];
					if (patch.kind !== undefined) {
						sets.push("kind = ?");
						vals.push(patch.kind);
					}
					if (patch.pinned !== undefined) {
						sets.push("pinned = ?");
						vals.push(patch.pinned ? 1 : 0);
					}
					if (patch.done !== undefined) {
						sets.push("done = ?");
						vals.push(patch.done ? 1 : 0);
					}
					if (patch.rank !== undefined) {
						sets.push("rank = ?");
						vals.push(patch.rank);
					}
					if (sets.length === 0) return null;
					db.prepare(`UPDATE captures SET ${sets.join(", ")} WHERE id = ?`).run(
						...vals,
						id,
					);
					notify();
					return (
						db
							.query<CaptureItem, [string]>(
								`SELECT ${COLS} FROM captures WHERE id = ?`,
							)
							.get(id) ?? null
					);
				},
				catch: (cause) => new Error(`store update failed: ${String(cause)}`),
			}),
		subscribe: (cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
	};

	return store;
}
