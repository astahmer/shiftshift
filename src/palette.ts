/**
 * Overlay controller (main process): a transparent, always-on-top
 * BrowserWindow hosting the overlay webview, wired over typed RPC.
 *
 * Replaces the earlier Warren UI implementation — WebKit gives native-grade
 * text editing and crisp HiDPI rendering.
 */
import {
	BrowserView,
	BrowserWindow,
	Screen,
	ApplicationMenu,
	Utils,
} from "electrobun/main";
import { Effect } from "effect";
import type { CaptureServiceApi } from "./capture/service";
import type { CaptureItem, CapturePatch } from "./store/types";
import { computeMoveRank } from "./store/ranking";
import { pasteBack } from "./capture/pasteBack";
import {
	loadSettings,
	saveSettings,
	type Settings,
} from "./settings";
import { getFrontApp } from "./capture/frontApp";

type OverlayRPC = {
	bun: {
		requests: {
			readClipboard: { params: {}; response: { text: string } };
			writeClipboard: { params: { text: string }; response: { ok: boolean } };
			getSettings: { params: {}; response: { settings: Settings } };
			saveSettings: {
				params: { settings: Settings };
				response: { ok: boolean };
			};
			saveCapture: {
				params: { text: string; kind?: string };
				response: { ok: boolean };
			};
			listCaptures: {
				params: { query: string; kind?: string; limit?: number };
				response: { items: CaptureItemDTO[]; exhausted: boolean };
			};
			deleteCapture: { params: { id: string }; response: { ok: boolean } };
			updateCapture: {
				params: { id: string; patch: CapturePatch };
				response: { ok: boolean };
			};
			moveCapture: {
				params: { id: string; direction: "up" | "down" };
				response: { ok: boolean; moved: boolean };
			};
			copyOut: {
				params: { id: string; pasteBack?: boolean };
				response: { ok: boolean };
			};
			hideOverlay: { params: {}; response: { ok: boolean } };
			openA11ySettings: { params: {}; response: { ok: boolean } };
			resize: { params: { height: number }; response: { ok: boolean } };
		};
		messages: {
			setMode: {
				params: {
					mode: "input" | "flash";
					flash?: string;
					status?: string;
					a11y?: boolean;
					text?: string;
					app?: string;
				};
				response: {};
			};
		};
	};
	webview: {
		requests: {
			setQueueMode: { params: { on: boolean }; response: { ok: boolean } };
			getUiState: {
				params: {};
				response: { queueMode: boolean; rows: number; input: string };
			};
		};
		messages: {
			setMode: {
				params: {
					mode: "input" | "flash";
					flash?: string;
					status?: string;
					a11y?: boolean;
					text?: string;
					app?: string;
				};
				response: {};
			};
		};
	};
};

interface CaptureItemDTO {
	id: string;
	text: string;
	source: string;
	app: string | null;
	createdAt: number;
}

const toDTO = (item: CaptureItem): CaptureItemDTO => ({
	id: item.id,
	text: item.text,
	source: item.source,
	app: item.app,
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

export const overlayRpc = BrowserView.defineRPC<OverlayRPC>({
		maxRequestTime: 10000,
		handlers: {
			requests: {
				readClipboard: () => {
					return { text: Utils.clipboardReadText() ?? "" };
				},
				getSettings: () => ({ settings: loadSettings() }),
				saveSettings: ({ settings }) => {
					try {
						saveSettings(settings);
						onSettingsSaved?.(settings);
						return { ok: true };
					} catch (e) {
						console.error("[shiftshift] saveSettings failed", e);
						return { ok: false };
					}
				},
				writeClipboard: ({ text }) => {
					Utils.clipboardWriteText(text);
					return { ok: true };
				},
				saveCapture: ({ text }) => {
					if (deps) {
						// "/todo buy milk" prefix routes the capture to the todo kind
						const isTodo = text.startsWith("/todo ");
						const clean = isTodo ? text.slice("/todo ".length) : text;
						void Effect.runPromise(
							deps.put({
								text: clean.trim(),
								source: "typed",
								kind: isTodo ? "todo" : "note",
							}),
						).catch((e) => console.error("[shiftshift] save failed", e));
					}
					return { ok: true };
				},
				listCaptures: ({ query, kind, limit }) => {
					if (!deps) return { items: [], exhausted: true, total: 0 };
					try {
						const cap = Math.min(limit ?? 50, 500);
						const rows = Effect.runSync(
							deps.list({
								query,
								limit: cap + 1,
								...(kind === "note" || kind === "todo"
									? { kind: kind as "note" | "todo" }
									: {}),
							}),
						);
						const exhausted = rows.length <= cap;
						const total = Effect.runSync(
							deps.total(kind as "note" | "todo" | undefined),
						);
						return {
							items: rows.slice(0, cap).map(toDTO),
							exhausted,
							total,
						};
					} catch (e) {
						console.error("[shiftshift] list failed", e);
						return { items: [], exhausted: true };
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
				updateCapture: ({ id, patch }) => {
					if (deps) {
						void Effect.runPromise(deps.update(id, patch)).catch((e) =>
							console.error("[shiftshift] update failed", e),
						);
					}
					return { ok: true };
				},
				moveCapture: ({ id, direction }) => {
					if (!deps) return { ok: false, moved: false };
					try {
						const rows = Effect.runSync(deps.list({ limit: 500 }));
						const idx = rows.findIndex((r) => r.id === id);
						if (idx === -1) return { ok: true, moved: false };
						const rank = computeMoveRank(rows, idx, direction);
						if (rank === null) return { ok: true, moved: false };
						Effect.runSync(deps.update(id, { rank }));
						return { ok: true, moved: true };
					} catch (e) {
						console.error("[shiftshift] move failed", e);
						return { ok: false, moved: false };
					}
				},
				copyOut: ({ id, pasteBack: wantPasteBack }) => {
					if (deps) {
						void Effect.runPromise(deps.copyOut(id))
							.then(() => onCopyOut?.())
							.then(async () => {
								if (wantPasteBack) {
									hide();
									await pasteBack();
								}
							})
							.catch((e) =>
								console.error("[shiftshift] copyOut failed", e),
							);
					}
					return { ok: true };
				},
				hideOverlay: () => {
					hide();
					return { ok: true };
				},
				openA11ySettings: () => {
					onOpenA11ySettings?.();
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

const overlayWindow = new BrowserWindow({
	title: "shiftshift",
	url: "views://overlay/index.html",
	rpc: overlayRpc,
	transparent: true,
	titleBarStyle: "hidden",
	hidden: true,
	frame: { x: 0, y: 0, width: FULL_W, height: 104 },
	// Raycast-style non-activating panel: takes key focus WITHOUT activating
	// our (LSUIElement) app. The user's app keeps focus the whole time, so
	// dismissing the palette never leaves the system with an active-but-
	// windowless app — which used to beep on every keystroke until the user
	// clicked somewhere.
	styleMask: {
		NonactivatingPanel: true,
		UtilityWindow: true,
	},
});

// Wire the standard Edit menu roles: WKWebView performs copy/paste/undo
// through NSResponder selectors, which need a menu to be reachable. Without
// this, Cmd+C/V beep and do nothing.
try {
	ApplicationMenu.setApplicationMenu([
		{ type: "normal", label: "shiftshift", submenu: [
			{ role: "quit" },
		]},
		{ type: "normal", label: "Edit", submenu: [
			{ role: "undo" },
			{ role: "redo" },
			{ type: "separator" },
			{ role: "cut" },
			{ role: "copy" },
			{ role: "paste" },
			{ role: "pasteAndMatchStyle" },
			{ role: "selectAll" },
		]},
	]);
} catch (e) {
	console.error("[shiftshift] setApplicationMenu failed", e);
}

overlayWindow.setAlwaysOnTop(true);

// Clicking anywhere outside the overlay dismisses it.
overlayWindow.on("blur", () => {
	if (visible) hide();
});

// All-spaces so invoking never switches virtual desktops. Only safe when
// the app is launched via LaunchServices (`open`) — direct binary spawns
// (hutch dev) don't activate the app and windows stay off-screen.
try {
	if (process.env.SHIFTSHIFT_LS_LAUNCHED === "1" || process.env.LSUIElement !== "1") {
		overlayWindow.setVisibleOnAllWorkspaces(true);
	}
} catch {
	/* best-effort */
}

/** Center the window on the display the cursor is currently on. */
function positionOnCursorDisplay(width: number, height: number): void {
	const cursor = Screen.getCursorScreenPoint();
	const displays = Screen.getAllDisplays();
	const display =
		displays.find(
			(d) =>
				cursor.x >= d.bounds.x &&
				cursor.x < d.bounds.x + d.bounds.width &&
				cursor.y >= d.bounds.y &&
				cursor.y < d.bounds.y + d.bounds.height,
		) ?? Screen.getPrimaryDisplay();
	const b = display.bounds;
	const x = Math.round(b.x + (b.width - width) / 2);
	const y = Math.round(b.y + Math.max(120, (b.height - height) / 3));
	overlayWindow.setPosition(x, y);
}

function applyHeight(h: number): void {
	if (!Number.isFinite(h) || h < 80 || h > 600) return;
	if (h === lastHeight) return;
	lastHeight = h;
	overlayWindow.setSize(FULL_W, h);
}

export function isOpen(): boolean {
	return visible;
}

/** Logical window frame, for tests/diagnostics. */
export function getFrame(): { x: number; y: number; width: number; height: number } {
	return overlayWindow.getFrame();
}

/** Register the capture service (called once from main). */
export function initPalette(service: CaptureServiceApi): void {
	deps = service;
}

/** The app that was frontmost when the palette opened — we hand focus back
 * to it on hide() so the system never ends up "active app with no windows"
 * (which makes every keystroke beep until the user clicks somewhere). */
let focusDonor: string | null = null;
function rememberFocusDonor(): void {
	Effect.runPromise(getFrontApp())
		.then((app) => {
			focusDonor = app?.bundleId ?? null;
		})
		.catch(() => {});
}

/** Open the input palette centered and focused. */
export function openInput(
	initial: { text: string; app?: string | null } = { text: "" },
): void {
	rememberFocusDonor();
	setMode({
		mode: "input",
		status: currentStatus,
		a11y: isA11yGranted(),
		text: initial.text,
		app: initial.app ?? undefined,
	});
	visible = true;
	applyHeight(104);
	positionOnCursorDisplay(FULL_W, lastHeight || 104);
	// show() orders front + makes key; with the NonactivatingPanel style mask
	// macOS does NOT activate our app — the user's app stays frontmost
	overlayWindow.show();
}

/** Brief confirmation toast (used for instant selection captures). */
export function openFlash(message: string): void {
	setMode({ mode: "flash", flash: message });
	visible = true;
	lastFlash = message;
	applyHeight(64);
	positionOnCursorDisplay(FULL_W, 64);
	overlayWindow.showInactive();
	if (flashTimer) clearTimeout(flashTimer);
	flashTimer = setTimeout(() => {
		if (visible && lastFlash !== null && isOpen()) hide();
	}, FLASH_MS);
}

/** Fill the (already open) input with externally-grabbed text.
 * If the user already typed something, keep theirs and store ours silently. */
export function fillInput(text: string, appLabel?: string): void {
	rememberFocusDonor();
	setMode({
		mode: "input",
		text,
		app: appLabel,
		status: currentStatus,
	});
	visible = true;
	overlayWindow.show();
}

export function hide(): void {
	visible = false;
	lastFlash = null;
	overlayWindow.hide();
	const donor = focusDonor;
	focusDonor = null;
	if (donor && donor !== "dev.shiftshift.app") {
		// Hand focus back to whatever the user was in. Without this, our
		// LSUIElement app can stay the active application with zero windows
		// after Escape — macOS then beeps on every keystroke until the user
		// clicks somewhere (Raycast avoids this by returning focus too).
		setTimeout(() => {
			try {
				Bun.spawn(["open", "-b", donor], { stdout: "ignore", stderr: "ignore" });
			} catch {}
		}, 60);
	}
}

export function toggle(): void {
	if (visible) hide();
	else openInput();
}

let isA11yGranted: () => boolean = () => true;
export function setA11yProvider(fn: () => boolean): void {
	isA11yGranted = fn;
}

let onOpenA11ySettings: (() => void) | null = null;
export function setOnOpenA11ySettings(fn: () => void): void {
	onOpenA11ySettings = fn;
}

function setMode(params: {
	mode: "input" | "flash";
	flash?: string;
	status?: string;
	a11y?: boolean;
	text?: string;
	app?: string;
}): void {
	overlayRpc.send("setMode", { params, response: {} });
}

export function setStatus(status: string): void {
	currentStatus = status;
}

let onCopyOut: (() => void) | null = null;
/** Register a callback fired after we write to the system clipboard
 * (lets the clipboard watcher skip our own writes). */
export function setOnCopyOut(fn: () => void): void {
	onCopyOut = fn;
}

let onSettingsSaved: ((settings: Settings) => void) | null = null;
/** Register a callback fired when settings are saved from the overlay. */
export function setOnSettingsSaved(
	fn: (settings: Settings) => void,
): void {
	onSettingsSaved = fn;
}
