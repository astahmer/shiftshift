/**
 * CaptureService — the app-facing API over the Store.
 *
 * Effect-based so sync retries and error channels compose cleanly when the
 * atproto adapter lands; the UI consumes it via runPromise at the edges.
 */
import { Effect } from "effect";
import { Utils } from "electrobun/main";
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

export function makeCaptureService(store: Store): CaptureServiceApi {
	return {
		put: (input) =>
			store
				.put(input)
				.pipe(Effect.mapError((e) => new CaptureError(e.message))),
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
					Effect.sync(() => Utils.clipboardWriteText(item.text)),
				),
			),
		subscribe: (cb) => store.subscribe(cb),
	};
}
