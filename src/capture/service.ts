/**
 * CaptureService — the app-facing API over the Store.
 *
 * Effect-based so sync retries and error channels compose cleanly when the
 * atproto adapter lands; the UI consumes it via runPromise at the edges.
 */
import { Effect } from "effect";
import type {
	CaptureItem,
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
	remove(id: string): Effect.Effect<void, CaptureError>;
	copyOut(id: string): Effect.Effect<CaptureItem, CaptureError>;
	subscribe(cb: () => void): () => void;
}

/** Lazily resolved so importing this module never boots Electrobun FFI
 * (keeps the module headless-testable). */
function systemWriteClipboard(text: string): void {
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	const { Utils } = require("electrobun/main") as {
		Utils: { clipboardWriteText(t: string): void };
	};
	Utils.clipboardWriteText(text);
}

export function makeCaptureService(
	store: Store,
	opts: {
		dedupeWindowMs?: number;
		writeClipboard?: (text: string) => void;
	} = {},
): CaptureServiceApi {
	const writeClipboard = opts.writeClipboard ?? systemWriteClipboard;
	return {
		put: (input) =>
			Effect.gen(function* () {
				// Dedupe: identical text captured within the window returns the
				// existing item instead of a duplicate row.
				const window = opts.dedupeWindowMs ?? 0;
				if (window > 0 && input.text.trim().length > 0) {
					const recent = yield* store.list({ limit: 1 }).pipe(
						Effect.mapError((e) => new CaptureError(e.message)),
					);
					const head = recent[0];
					if (
						head &&
						head.text === input.text &&
						Date.now() - head.createdAt < window
					) {
						return head;
					}
				}
				return yield* store
					.put(input)
					.pipe(Effect.mapError((e) => new CaptureError(e.message)));
			}),
		list: (options) =>
			store
				.list(options)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
		remove: (id) =>
			store
				.remove(id)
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
			),
		subscribe: (cb) => store.subscribe(cb),
	};
}
