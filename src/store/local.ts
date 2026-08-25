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
	// lightweight migration (ignore error if column already present)
	for (const col of ["pinned", "done", "rank"]) {
		try {
			// rank must stay NULLable: NULL = "never manually moved" → sorts on
			// the chronological timeline (see ranking.ts). A DEFAULT 0 would
			// collapse every item onto the same position and break reordering.
			const ddl =
				col === "rank"
					? "ALTER TABLE captures ADD COLUMN rank REAL"
					: `ALTER TABLE captures ADD COLUMN ${col} INTEGER DEFAULT 0`;
			db.exec(ddl);
		} catch {
			/* column already present */
		}
	}
	db.exec("UPDATE captures SET pinned = 0 WHERE pinned IS NULL");
	db.exec("UPDATE captures SET done = 0 WHERE done IS NULL");
	// one-time repair for DBs created by the old DEFAULT-0 migration: rank 0
	// could only ever come from that default (moves were no-ops), so treat it
	// as "unranked" again.
	db.exec("UPDATE captures SET rank = NULL WHERE rank = 0");

	// rank is written EXPLICITLY as NULL: DBs migrated from the old schema
	// carry `rank INTEGER DEFAULT 0`, and an omitted column would pick up that
	// default — rank 0 sorts below every unranked item (createdAt/1000 ≈ 1.7e6),
	// burying new captures at the bottom of the list.
	const insert = db.prepare(
		`INSERT INTO captures (id, kind, text, source, app, created_at, rank)
		 VALUES (?, ?, ?, ?, ?, ?, NULL)`,
	);
	const COLS =
		"id, kind, text, source, app, created_at AS createdAt, COALESCE(pinned, 0) AS pinned, COALESCE(done, 0) AS done, rank";
	// ranked items interleave with chronological ones on one numeric scale;
	// ties (same millisecond) break by insertion order, newest insert first
	const ORDER =
		"ORDER BY pinned DESC, " +
		"(CASE WHEN rank IS NULL THEN created_at / 1000.0 ELSE rank END) DESC, " +
		"created_at DESC, rowid DESC";
	const selectAll = db.prepare(
		`SELECT ${COLS} FROM captures ${ORDER} LIMIT ?`,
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
		`SELECT ${COLS} FROM captures WHERE kind = ? ${ORDER} LIMIT ?`,
	);

	type RawRow = Omit<CaptureItem, "pinned" | "done"> & {
		pinned: number;
		done: number;
	};
	type Row = RawRow;
	const normalize = (r: RawRow): CaptureItem => ({
		...r,
		pinned: r.pinned === 1,
		done: r.done === 1,
		rank: r.rank ?? undefined,
	});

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
						createdAt: input.createdAt ?? Date.now(),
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
						.query<Row, [string]>(
							`SELECT ${COLS} FROM captures WHERE id = ?`,
						)
						.get(id);
					return row ? normalize(row) : null;
				},
				catch: (cause) => new Error(`store get failed: ${String(cause)}`),
			}),
		list: (options?: ListOptions) =>
			Effect.sync(() => {
				const limit = options?.limit ?? 200;
				let rows: CaptureItem[];
				if (options?.kind) {
					rows = (selectByKind.all(options.kind, limit) as Row[]).map(normalize);
				} else {
					rows = (selectAll.all(limit) as Row[]).map(normalize);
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
					const updated = db
						.query<RawRow, [string]>(
							`SELECT ${COLS} FROM captures WHERE id = ?`,
						)
						.get(id);
					return updated ? normalize(updated) : null;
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
