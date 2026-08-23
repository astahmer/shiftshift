/**
 * Double-shift detector for macOS.
 *
 * Polls the session's modifier-flag state via CGEventSourceFlagsState (FFI).
 * This needs no Accessibility permission — unlike an event tap — and costs
 * one syscall-ish call per tick. A tap is: Shift down → (≤350ms) → Shift down
 * again, with a clean release in between. Left and right shift are treated as
 * the same key.
 */
import { dlopen, FFIType } from "bun:ffi";

// kCGEventSourceStateCombinedSessionState = 0
const K_COMBINED_SESSION_STATE = 0;
const NX_SHIFT_MASK = 0x0002_0000; // kCGEventFlagMaskShift
// Other modifiers disqualify a tap: pressing Cmd+Shift / Alt+Shift etc. for
// some unrelated shortcut must never open the overlay.
const OTHER_MODIFIER_MASK =
	0x0001_0000 | // alpha shift (caps lock)
		0x0004_0000 | // control
		0x0008_0000 | // option/alt
		0x0010_0000 | // command
		0x0000_0040 | // function key held
		0x0000_0020; // help
const DOUBLE_TAP_WINDOW_MS = 350;
const POLL_MS = 40;

interface CoreGraphicsLib {
	symbols: {
		CGEventSourceFlagsState: {
			(stateId: number): bigint;
		};
	};
}

let lib: CoreGraphicsLib | null = null;

function loadCoreGraphics(): CoreGraphicsLib | null {
	try {
		const opened = dlopen(
			`/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics`,
			{
				CGEventSourceFlagsState: {
					args: [FFIType.u32],
					returns: FFIType.u64,
				},
			},
		);
		return opened as unknown as CoreGraphicsLib;
	} catch {
		return null;
	}
}

export interface DoubleShiftOptions {
	onTrigger: () => void;
	windowMs?: number;
}

export function startDoubleShift(options: DoubleShiftOptions): () => void {
	lib ??= loadCoreGraphics();
	if (!lib) {
		console.error(
			"[shiftshift] CoreGraphics unavailable; double-Shift disabled",
		);
		return () => {};
	}

	let shiftWasDown = false;
	let lastReleaseAt = -Infinity;

	const tick = () => {
		const flags = lib!.symbols.CGEventSourceFlagsState(K_COMBINED_SESSION_STATE);
		const otherDown =
			(flags & BigInt(OTHER_MODIFIER_MASK)) !== 0n;
		const shiftDown =
			(flags & BigInt(NX_SHIFT_MASK)) !== 0n && !otherDown;
		if (shiftDown && !shiftWasDown) {
			const now = Date.now();
			if (now - lastReleaseAt <= (options.windowMs ?? DOUBLE_TAP_WINDOW_MS)) {
				lastReleaseAt = -Infinity; // require a fresh release before retriggering
				options.onTrigger();
			}
		}
		if (!shiftDown && shiftWasDown) {
			lastReleaseAt = Date.now();
		}
		shiftWasDown = shiftDown;
	};

	const timer = setInterval(tick, POLL_MS);
	return () => clearInterval(timer);
}
