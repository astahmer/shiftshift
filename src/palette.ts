/**
 * Overlay controller (main process): a transparent, always-on-top
 * BrowserWindow hosting the overlay webview, wired over typed RPC.
 *
 * Replaces the earlier Warren UI implementation — WebKit gives native-grade
 * text editing and crisp HiDPI rendering.
 */
import { BrowserView, BrowserWindow } from "electrobun/main";
import { Effect } from "effect";
import type { CaptureServiceApi } from "./capture/service";
import type { CaptureItem } from "./store/types";

type OverlayRPC = {
	bun: {
		requests: {
			saveCapture: { params: { text: string }; response: { ok: boolean } };
			listCaptures: {
				params: { query: string };
				response: { items: CaptureItemDTO[] };
			};
			deleteCapture: { params: { id: string }; response: { ok: boolean } };
			copyOut: { params: { id: string }; response: { ok: boolean } };
			hideOverlay: { params: {}; response: { ok: boolean } };
			resize: { params: { height: number }; response: { ok: boolean } };
		};
		messages: {
			setMode: {
				params: { mode: "input" | "flash"; flash?: string; status?: string };
				response: {};
			};
		};
	};
	webview: {
		requests: {};
		messages: {
			// each side declares the shared message channel from its own view
			setMode: {
				params: { mode: "input" | "flash"; flash?: string; status?: string };
				response: {};
			};
		};
	};
};

interface CaptureItemDTO {
	id: string;
	text: string;
	source: string;
	createdAt: number;
}

const toDTO = (item: CaptureItem): CaptureItemDTO => ({
	id: item.id,
	text: item.text,
	source: item.source,
	createdAt: item.createdAt,
});

const FULL_W = 620;
const FLASH_MS = 900;

let deps: CaptureServiceApi | null = null;
let visible = false;
let flashTimer: ReturnType<typeof setTimeout> | null = null;
let lastHeight = 0;
let lastFlash: string | null = null;
let currentStatus = "local · sqlite";

const overlayRpc = BrowserView.defineRPC<OverlayRPC>({
		maxRequestTime: 10000,
		handlers: {
			requests: {
				saveCapture: ({ text }) => {
					if (deps) {
						void Effect.runPromise(
							deps.put({ text, source: "typed", kind: "note" }),
						).catch((e) => console.error("[shiftshift] save failed", e));
					}
					return { ok: true };
				},
				listCaptures: ({ query }) => {
					if (!deps) return { items: [] };
					try {
						const rows = Effect.runSync(deps.list({ query, limit: 100 }));
						return { items: rows.map(toDTO) };
					} catch (e) {
						console.error("[shiftshift] list failed", e);
						return { items: [] };
					}
				},
				deleteCapture: ({ id }) => {
					if (deps) {
						void Effect.runPromise(deps.remove(id)).catch((e) =>
							console.error("[shiftshift] delete failed", e),
						);
					}
					return { ok: true };
				},
				copyOut: ({ id }) => {
					if (deps) {
						void Effect.runPromise(deps.copyOut(id)).catch((e) =>
							console.error("[shiftshift] copyOut failed", e),
						);
					}
					return { ok: true };
				},
				hideOverlay: () => {
					hide();
					return { ok: true };
				},
				resize: ({ height }) => {
					applyHeight(height);
					return { ok: true };
				},
			},
			messages: {},
	},
});

export const overlayWindow = new BrowserWindow({
	title: "shiftshift",
	url: "views://overlay/index.html",
	rpc: overlayRpc,
	transparent: true,
	titleBarStyle: "hidden",
	hidden: true,
	frame: { x: 0, y: 0, width: FULL_W, height: 104 },
});

// Clicking anywhere outside the overlay dismisses it.
overlayWindow.on("blur", () => {
	if (visible) hide();
});

function applyHeight(h: number): void {
	if (!Number.isFinite(h) || h < 80 || h > 600) return;
	if (h === lastHeight) return;
	lastHeight = h;
	overlayWindow.setSize(FULL_W, h);
}

export function isOpen(): boolean {
	return visible;
}

/** Register the capture service (called once from main). */
export function initPalette(service: CaptureServiceApi): void {
	deps = service;
}

/** Open the input palette centered and focused. */
export function openInput(): void {
	setMode({ mode: "input", status: currentStatus });
	visible = true;
	applyHeight(104);
	overlayWindow.show();
	overlayWindow.activate();
}

/** Brief confirmation toast (used for instant selection captures). */
export function openFlash(message: string): void {
	setMode({ mode: "flash", flash: message });
	visible = true;
	lastFlash = message;
	applyHeight(64);
	overlayWindow.showInactive();
	if (flashTimer) clearTimeout(flashTimer);
	flashTimer = setTimeout(() => {
		if (visible && lastFlash !== null && isOpen()) hide();
	}, FLASH_MS);
}

export function hide(): void {
	visible = false;
	lastFlash = null;
	overlayWindow.hide();
}

export function toggle(): void {
	if (visible) hide();
	else openInput();
}

function setMode(params: {
	mode: "input" | "flash";
	flash?: string;
	status?: string;
}): void {
	overlayRpc.send("setMode", { params, response: {} });
}

export function setStatus(status: string): void {
	currentStatus = status;
}
