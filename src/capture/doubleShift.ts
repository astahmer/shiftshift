/**
 * Double-shift detector for macOS.
 *
 * Polls the session's modifier-flag state via CGEventSourceFlagsState (FFI).
 * This needs no Accessibility permission — unlike an event tap — and costs
 * one call per tick.
 *
 * State machine (pure, unit-tested in doubleShift.test.ts):
 *   idle → tap1(press) → wait(release) → tap2(press within window) → TRIGGER
 * Presses/releases while ANY other modifier is held are ignored entirely and
 * leave the machine untouched — otherwise Cmd+Shift shortcuts create
 * synthetic transitions that fire on a later single Shift press.
 */
import { dlopen, FFIType } from "bun:ffi";

const K_COMBINED_SESSION_STATE = 0;
const NX_SHIFT_MASK = 0x0002_0000; // kCGEventFlagMaskShift
// Any of these held disqualifies a transition (caps/ctrl/alt/cmd/fn/help).
const OTHER_MODIFIER_MASK =
	0x0001_0000 |
	0x0004_0000 |
	0x0008_0000 |
	0x0010_0000 |
	0x0000_0040 |
	0x0000_0020;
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

/**
 * Pure transition step, exported for tests.
 *
 * States: IDLE → PRESSED (pure shift down) → ARMED (released) →
 * (second press within window) → TRIGGER.
 * Any transition with other modifiers held leaves the state untouched, so
 * modifier shortcuts can never arm, fire, or fake a release.
 */
export type Phase = "IDLE" | "PRESSED" | "ARMED";

export interface ShiftState {
	phase: Phase;
	lastReleaseAt: number;
}

export function step(
	state: ShiftState,
	flags: { shiftDown: boolean; otherDown: boolean },
	now: number,
	windowMs: number,
): ShiftState & { triggered: boolean } {
	if (flags.otherDown) return { ...state, triggered: false };

	if (flags.shiftDown) {
		if (
			state.phase === "ARMED" &&
			now - state.lastReleaseAt <= windowMs
		) {
			return { phase: "PRESSED", lastReleaseAt: state.lastReleaseAt, triggered: true };
		}
		return { phase: "PRESSED", lastReleaseAt: state.lastReleaseAt, triggered: false };
	}
	if (state.phase === "PRESSED") {
		return { phase: "ARMED", lastReleaseAt: now, triggered: false };
	}
	return { ...state, triggered: false };
}

export function startDoubleShift(options: DoubleShiftOptions): () => void {
	lib ??= loadCoreGraphics();
	if (!lib) {
		console.error(
			"[shiftshift] CoreGraphics unavailable; double-Shift disabled",
		);
		return () => {};
	}

	let state: ShiftState = { phase: "IDLE", lastReleaseAt: -Infinity };

	const tick = () => {
		const flags = lib!.symbols.CGEventSourceFlagsState(K_COMBINED_SESSION_STATE);
		const otherDown = (flags & BigInt(OTHER_MODIFIER_MASK)) !== 0n;
		const shiftDown =
			(flags & BigInt(NX_SHIFT_MASK)) !== 0n && !otherDown;

		const next = step(
			state,
			{ shiftDown, otherDown },
			Date.now(),
			options.windowMs ?? DOUBLE_TAP_WINDOW_MS,
		);
		if (next.triggered) options.onTrigger();
		state = { phase: next.phase, lastReleaseAt: next.lastReleaseAt };
	};

	const timer = setInterval(tick, POLL_MS);
	return () => clearInterval(timer);
}
