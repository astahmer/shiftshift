/**
 * Store interface — the seam between the app and any persistence backend.
 *
 * Everything above this line (capture service, UI) only knows these types.
 * Adapters: `local` (SQLite, always available) today; `atproto-space`
 * (records in a single-member atproto space) next.
 *
 * All async operations are Effect-based so error channels and retries
 * compose without callback coloring.
 */
import type { Effect } from "effect";

/** Record kinds. v0.1 only persists `note`; others reserved. */
export type CaptureKind = "note" | "todo" | "clipboard";

export type CaptureSource = "selection" | "typed" | "paste";

export interface CaptureItem {
	/** TID string — sortable id, doubles as atproto record key later. */
	id: string;
	kind: CaptureKind;
	text: string;
	source: CaptureSource;
	/** Foreground bundle id at capture time, best-effort; null when unknown. */
	app: string | null;
	/** Unix epoch milliseconds. */
	createdAt: number;
	/** Pinned items sort above everything else and never auto-expire. */
	pinned?: boolean;
	/** Todos only: completed. Copying a todo out marks it done (Copper loop). */
	done?: boolean;
	/**
	 * Manual position override (fractional ranking). When absent, the item
	 * sorts by its creation time — rank lives on the same numeric scale
	 * (epoch seconds), so moved items interleave naturally with new ones.
	 */
	rank?: number;
}

export interface NewCapture {
	kind?: CaptureKind;
	text: string;
	source: CaptureSource;
	app?: string | null;
	/** Override creation time (epoch ms) — used by imports/backfills/tests. */
	createdAt?: number;
}

export interface ListOptions {
	/** Fuzzy query over item text; empty/undefined returns recent items. */
	query?: string;
	/** Restrict to one record kind. */
	kind?: CaptureKind;
	limit?: number;
}

export interface CapturePatch {
	kind?: CaptureKind;
	pinned?: boolean;
	done?: boolean;
	rank?: number;
}

export interface Store {
	update(
		id: string,
		patch: CapturePatch,
	): Effect.Effect<CaptureItem | null, Error>;
	/** Total item count, optionally filtered by kind (for "X of Y" UI). */
	total(kind?: CaptureKind): Effect.Effect<number, Error>;
	put(input: NewCapture): Effect.Effect<CaptureItem, Error>;
	get(id: string): Effect.Effect<CaptureItem | null, Error>;
	list(options?: ListOptions): Effect.Effect<CaptureItem[], Error>;
	remove(id: string): Effect.Effect<void, Error>;
	/**
	 * Notify listeners of data changes (writes from this process or synced
	 * from a remote). Returns an unsubscribe function. Callbacks are sync
	 * and must not perform long work.
	 */
	subscribe(cb: () => void): () => void;
}
