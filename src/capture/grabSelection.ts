/**
 * macOS selection grab: simulate Cmd+C on the frontmost app, read what lands
 * on the clipboard, then restore the user's previous clipboard content.
 *
 * Requires the Accessibility permission (System Settings → Privacy & Security
 * → Accessibility → add this app). Without it, osascript fails and we report
 * `granted: false` so callers can fall back to opening the input palette.
 */
import { Effect } from "effect";
import { Utils } from "electrobun/main";

const CMD_C_DELAY_MS = 140;
const RESTORE_DELAY_MS = 500;

export interface GrabResult {
	/** Text grabbed from the selection, or null when nothing new was found. */
	text: string | null;
	/** False when the Accessibility permission is missing. */
	granted: boolean;
}

function sendCmdC(): void {
	Bun.spawn(["osascript", "-e", 'tell application "System Events" to keystroke "c" using command down'], {
		stdout: "ignore",
		stderr: "ignore",
	});
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Try to grab the current selection. Restores the previous clipboard content
 * after reading so we don't clobber whatever the user had copied.
 */
export function grabSelection(): Effect.Effect<GrabResult, never> {
	return Effect.promise(async () => {
		const before = Utils.clipboardReadText();
		sendCmdC();
		await sleep(CMD_C_DELAY_MS);
		const after = Utils.clipboardReadText();

		if (after !== null && after.length > 0 && after !== before) {
			setTimeout(() => {
				Utils.clipboardWriteText(before ?? "");
			}, RESTORE_DELAY_MS);
			return { text: after, granted: true };
		}
		// Clipboard unchanged: either no selection, or no permission (osascript
		// failed silently because we ignore stderr). Treat both as "no grab".
		return { text: null, granted: false };
	});
}
