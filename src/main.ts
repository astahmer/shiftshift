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
import {
	startDoubleShift,
} from "./capture/doubleShift";
import { grabSelection, isAccessibilityGranted } from "./capture/grabSelection";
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
setStatus(
	isAccessibilityGranted()
		? "local · sqlite"
		: "local · sqlite · ⚠︎ enable Accessibility for selection capture",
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
		setStatus("⚠︎ System Settings → Privacy → Accessibility → enable shiftshift");
	}
	openInput();
}

const stopDoubleShift = startDoubleShift({
	onTrigger: () => {
		void handleDoubleShift();
	},
});

process.on("exit", () => stopDoubleShift());

console.log("[shiftshift] running — double-tap Shift to capture");
