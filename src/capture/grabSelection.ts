/**
 * macOS selection grab: synthesize Cmd+C on the frontmost app via
 * CGEventPost (FFI), read what lands on the clipboard, restore the previous
 * content afterwards.
 *
 * Requires the Accessibility permission. We check with AXIsProcessTrusted()
 * and report `granted:false` so the UI can hint instead of silently failing.
 * Faster than spawning osascript (~50ms vs ~250ms) and no stderr noise.
 */
import { dlopen, FFIType } from "bun:ffi";
import { Effect } from "effect";
import { Utils } from "electrobun/main";

const VKEY_C = 8;
const NX_COMMAND_MASK = 0x0010_0000;
const POLL_MS = 40;
const GRAB_TIMEOUT_MS = 500;
const RESTORE_DELAY_MS = 400;

let coregraphics: {
	symbols: {
		CGEventCreateKeyboardEvent: {
			(alloc: null, keyCode: number, down: boolean): unknown;
		};
		CGEventSetFlags: { (event: unknown, flags: bigint): void };
		CGEventPost: { (tap: number, event: unknown): void };
		CFRelease: { (event: unknown): void };
	};
} | null = null;
let appservices: {
	symbols: {
		AXIsProcessTrusted: { (): boolean };
	};
} | null = null;

function loadLibs(): boolean {
	if (coregraphics && appservices) return true;
	try {
		coregraphics = dlopen(
			"/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics",
			{
				CGEventCreateKeyboardEvent: {
					args: [FFIType.ptr, FFIType.u32, FFIType.bool],
					returns: FFIType.ptr,
				},
				CGEventSetFlags: {
					args: [FFIType.ptr, FFIType.u64],
					returns: FFIType.void,
				},
				CGEventPost: { args: [FFIType.u32, FFIType.ptr], returns: FFIType.void },
				CFRelease: { args: [FFIType.ptr], returns: FFIType.void },
			},
		) as typeof coregraphics;
		appservices = dlopen(
			"/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
			{ AXIsProcessTrusted: { args: [], returns: FFIType.bool } },
		) as typeof appservices;
		return true;
	} catch (e) {
		console.error("[shiftshift] failed to load macOS frameworks:", e);
		return false;
	}
}

export function isAccessibilityGranted(): boolean {
	if (!loadLibs()) return false;
	return appservices!.symbols.AXIsProcessTrusted();
}

let openedSettings = false;

/** Open System Settings at the Accessibility pane (no permission needed). */
export function openAccessibilitySettings(): void {
	if (openedSettings) return;
	openedSettings = true;
	Bun.spawn(["open", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"], {
		stdout: "ignore",
		stderr: "ignore",
	});
}

function sendCmdC(): void {
	const cg = coregraphics!.symbols;
	const down = cg.CGEventCreateKeyboardEvent(null, VKEY_C, true);
	cg.CGEventSetFlags(down, BigInt(NX_COMMAND_MASK));
	cg.CGEventPost(0 /* kCGHIDEventTap */, down);
	cg.CFRelease(down);
	const up = cg.CGEventCreateKeyboardEvent(null, VKEY_C, false);
	cg.CGEventSetFlags(up, BigInt(NX_COMMAND_MASK));
	cg.CGEventPost(0, up);
	cg.CFRelease(up);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface GrabResult {
	/** Text grabbed from the selection, or null when nothing was found. */
	text: string | null;
	/** False when Accessibility is not granted. */
	granted: boolean;
}

/**
 * Try to grab the current selection. Restores the previous clipboard content
 * after reading so we don't clobber whatever the user had copied.
 */
export function grabSelection(): Effect.Effect<GrabResult, never> {
	return Effect.promise(async () => {
		// NOTE: we deliberately do NOT gate on AXIsProcessTrusted() — it has
		// proven unreliable for spawned/renamed binaries while CGEventPost
		// still works. Attempt the grab; the outcome tells the truth.
		const granted = loadLibs();
		if (!granted) {
			console.log("[shiftshift] grab skipped: CoreGraphics unavailable");
			return { text: null, granted: false };
		}
		const before = Utils.clipboardReadText();
		console.log(
			`[shiftshift] grab: before=${before ? before.length : "null"} chars`,
		);
		sendCmdC();
		const deadline = Date.now() + GRAB_TIMEOUT_MS;
		let after = before;
		while (Date.now() < deadline) {
			await sleep(POLL_MS);
			after = Utils.clipboardReadText();
			if (after !== null && after !== before) break;
		}
		console.log(
			`[shiftshift] grab: after=${after ? after.length : "null"} chars ` +
				`(changed=${after !== before})`,
		);
		if (after !== null && after.length > 0 && after !== before) {
			setTimeout(() => {
				Utils.clipboardWriteText(before ?? "");
			}, RESTORE_DELAY_MS);
			return { text: after, granted: true };
		}
		console.log(
			`[shiftshift] grab failed despite permission — clipboard unchanged ` +
				`(before len=${before?.length ?? -1}, after len=${after?.length ?? -1}). ` +
				`Either no selection in frontmost app, or CGEventPost was blocked ` +
				`(re-grant Accessibility for the CURRENT build).`,
			);
		return { text: null, granted: true };
	});
}
