/**
 * CaptureService — the app-facing API over the Store.
 *
 * Effect-based so sync retries and error channels compose cleanly when the
 * atproto adapter lands; the UI consumes it via runPromise at the edges.
 */
import { Effect } from "effect";
import type {
	CaptureItem,
	CaptureKind,
	CapturePatch,
	ListOptions,
	NewCapture,
	Store,
} from "../store/types";

export class CaptureError extends Error {
	readonly _tag = "CaptureError";
	constructor(message: string) {
		super(message);
		this.name = "CaptureError";
	}
}

export interface CaptureServiceApi {
	put(input: NewCapture): Effect.Effect<CaptureItem, CaptureError>;
	list(options?: ListOptions): Effect.Effect<CaptureItem[], CaptureError>;
	total(kind?: CaptureKind): Effect.Effect<number, CaptureError>;
	update(
		id: string,
		patch: CapturePatch,
	): Effect.Effect<CaptureItem | null, CaptureError>;
	remove(id: string): Effect.Effect<void, CaptureError>;
	copyOut(id: string): Effect.Effect<CaptureItem, CaptureError>;
	subscribe(cb: () => void): () => void;
}

/** Lazily resolved so importing this module never boots Electrobun FFI
 * (keeps the module headless-testable). */
function systemWriteClipboard(text: string): void {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const { Utils } = require("electrobun/main") as {
			Utils: { clipboardWriteText(t: string): void };
		};
		Utils.clipboardWriteText(text);
	} catch {
		// headless test environment — no clipboard to write
	}
}

export function makeCaptureService(
	store: Store,
	opts: { writeClipboard?: (text: string) => void } = {},
): CaptureServiceApi {
	const writeClipboard = opts.writeClipboard ?? systemWriteClipboard;
	return {
		put: (input) =>
			store
				.put(input)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
		list: (options) =>
			store
				.list(options)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
		total: (kind) =>
			store
				.total(kind)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
		remove: (id) =>
			store
				.remove(id)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
		update: (id, patch) =>
			store
				.update(id, patch)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
		copyOut: (id) =>
			store.get(id).pipe(
				Effect.mapError((e) => new CaptureError(e.message)),
				Effect.flatMap((item) =>
					item === null
						? Effect.fail(new CaptureError(`item not found: ${id}`))
						: Effect.succeed(item),
				),
				Effect.tap((item) =>
					Effect.sync(() => writeClipboard(item.text)),
				),
				// Copper loop: copying a todo out marks it done
				Effect.tap((item) =>
					item.kind === "todo" && !item.done
						? store
								.update(id, { done: true })
								.pipe(Effect.as(item))
								.pipe(Effect.mapError((e) => new CaptureError(e.message)))
						: Effect.succeed(item),
				),
			),
		subscribe: (cb) => store.subscribe(cb),
	};
}
