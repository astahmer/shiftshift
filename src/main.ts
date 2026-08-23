/**
 * shiftshift entrypoint.
 *
 * Wires: Store (SQLite) → CaptureService → overlay palette + double-Shift
 * detector + selection grabber. The atproto adapter will slot in behind the
 * same Store interface (see plans/shiftshift.md).
 */
import { Effect } from "effect";
import { makeLocalStore, defaultDbPath } from "./store/local";
import { makeCaptureService } from "./capture/service";
import { startDoubleShift } from "./capture/doubleShift";
import {
	grabSelection,
	isAccessibilityGranted,
	openAccessibilitySettings,
} from "./capture/grabSelection";
import {
	initPalette,
	openInput,
	openFlash,
	isOpen,
	hide,
	setStatus,
} from "./palette";

const store = makeLocalStore(defaultDbPath());
const service = makeCaptureService(store);

initPalette(service);

function statusLine(): string {
	return isAccessibilityGranted()
		? "local · sqlite"
		: "local · sqlite · ⚠︎ enable Accessibility for selection capture";
}
setStatus(statusLine());
console.log(
	`[shiftshift] accessibility granted: ${isAccessibilityGranted()}`,
);

/**
 * Double-Shift behavior:
 *  - palette open → close it (toggle)
 *  - selection present in the frontmost app → capture instantly + flash
 *  - otherwise → open the input palette
 */
async function handleDoubleShift(): Promise<void> {
	if (isOpen()) {
		hide();
		return;
	}
	const grab = await Effect.runPromise(grabSelection());
	if (grab.text) {
		const text = grab.text.trim();
		if (text.length > 0) {
			await Effect.runPromise(
				service.put({ text, source: "selection", kind: "note" }),
			);
			openFlash("captured ✓");
			return;
		}
	}
	if (!grab.granted) {
		console.log("[shiftshift] accessibility missing — opening settings pane");
		setStatus("⚠︎ System Settings → Privacy → Accessibility → enable shiftshift");
		openAccessibilitySettings();
	}
	openInput();
}

const stopDoubleShift = startDoubleShift({
	onTrigger: () => {
		void handleDoubleShift();
	},
});

process.on("exit", () => stopDoubleShift());

// --- e2e/debug endpoint ------------------------------------------------------
// Local-only health probe so tests can verify the app booted, the FFI loaded,
// and the store works — without GUI automation.

const HEALTH_PORT = Number(process.env.SHIFTSHIFT_HEALTH_PORT ?? 47474);

Bun.serve({
	port: HEALTH_PORT,
	hostname: "127.0.0.1",
	async fetch(req) {
		const url = new URL(req.url);
		if (url.pathname !== "/health") return new Response("not found", { status: 404 });
		let captures = -1;
		try {
			captures = (await Effect.runPromise(service.list({ limit: 1000 }))).length;
		} catch {}
		return Response.json({
			ok: true,
			version: "0.0.1",
			accessibilityGranted: isAccessibilityGranted(),
			doubleShiftActive: true,
			captures,
		});
	},
	error() {
		return new Response("error", { status: 500 });
	},
});

console.log(`[shiftshift] running — double-tap Shift to capture · :${HEALTH_PORT}/health`);
