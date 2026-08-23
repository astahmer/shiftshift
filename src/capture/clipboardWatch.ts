/**
 * Clipboard watch daemon: polls the system clipboard and auto-captures new
 * text as `clipboard` items. Copper-style "everything I copy is saved".
 *
 * Self-writes are suppressed via a suppression window: our own copyOut and
 * the selection-grab's Cmd+C roundtrip must not re-capture what we put on
 * the clipboard ourselves.
 */
import { Effect } from "effect";
import type { CaptureServiceApi } from "./service";

export interface ClipboardWatchOptions {
	service: CaptureServiceApi;
	readClipboard: () => string | null;
	pollMs?: number;
	/** ms during which clipboard changes are ignored after suppress(). */
	suppressMs?: number;
	onCapture?: (text: string) => void;
}

export class ClipboardWatch {
	private lastSeen: string | null = null;
	private suppressUntil = 0;
	private timer: ReturnType<typeof setInterval> | null = null;
	private readonly opts: Required<Omit<ClipboardWatchOptions, "service" | "readClipboard" | "onCapture">> &
		ClipboardWatchOptions;

	constructor(options: ClipboardWatchOptions) {
		this.opts = {
			pollMs: options.pollMs ?? 600,
			suppressMs: options.suppressMs ?? 1500,
			...options,
		};
		this.lastSeen = this.opts.readClipboard();
	}

	/** Ignore clipboard changes for a window (our own writes / grab roundtrips). */
	suppress(ms = this.opts.suppressMs): void {
		this.suppressUntil = Date.now() + ms;
	}

	isRunning(): boolean {
		return this.timer !== null;
	}

	start(): void {
		if (this.timer) return;
		this.timer = setInterval(() => void this.tick(), this.opts.pollMs);
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	async tick(): Promise<void> {
		const text = this.opts.readClipboard();
		if (text === null || text.length === 0) return;
		if (text === this.lastSeen) return;
		this.lastSeen = text;
		if (Date.now() < this.suppressUntil) return;
		const trimmed = text.trim();
		if (trimmed.length === 0) return;
		await Effect.runPromise(
			this.opts.service.put({ text: trimmed, source: "paste", kind: "clipboard" }),
		).catch((e) => console.error("[shiftshift] clipboard capture failed", e));
		this.opts.onCapture?.(trimmed);
	}
}
