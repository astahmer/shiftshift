/**
 * Paste-back: synthesize Cmd+V into the frontmost app via CGEventPost.
 * Same Accessibility requirement as the selection grab. Callers must hide
 * the overlay first and wait a beat so the paste lands in the previous app.
 */
import { dlopen, FFIType } from "bun:ffi";

const VKEY_V = 9; // kVK_ANSI_V
const NX_COMMAND_MASK = 0x0010_0000;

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

function loadLibs(): boolean {
	if (coregraphics) return true;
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
		) as unknown as typeof coregraphics;
		return true;
	} catch (e) {
		console.error("[shiftshift] failed to load CoreGraphics:", e);
		return false;
	}
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Post Cmd+V after `delayMs` (gives the overlay time to hide). */
export async function pasteBack(delayMs = 250): Promise<void> {
	if (!loadLibs()) return;
	await sleep(delayMs);
	const cg = coregraphics!.symbols;
	for (const down of [true, false]) {
		const ev = cg.CGEventCreateKeyboardEvent(null, VKEY_V, down);
		cg.CGEventSetFlags(ev, BigInt(NX_COMMAND_MASK));
		cg.CGEventPost(0 /* kCGHIDEventTap */, ev);
		cg.CFRelease(ev);
	}
}
