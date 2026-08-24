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
/** A press held longer than this is text-selection/shortcut usage, not a tap. */
const MAX_TAP_HOLD_MS = 220;
/** After firing, ignore everything briefly so one trigger can't chain. */
const TRIGGER_COOLDOWN_MS = 400;
const POLL_MS = 40;

interface CoreGraphicsLib {
	symbols: {
		CGEventSourceFlagsState: {
			(stateId: number): bigint;
		};
	};
}

let appservices: {
	symbols: {
		IsSecureEventInputEnabled: { (): boolean };
	};
} | null = null;

/** True while a password field / secure input session is active. */
function secureInputActive(): boolean {
	try {
		appservices = dlopen(
			"/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
			{ IsSecureEventInputEnabled: { args: [], returns: FFIType.bool } },
		) as unknown as typeof appservices;
		return appservices!.symbols.IsSecureEventInputEnabled();
	} catch {
		return false;
	}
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

/** Append-only forensics: every fired trigger with its transition history. */
function logTrigger(history: Array<Record<string, unknown>>): void {
	try {
		const entry = JSON.stringify({ at: new Date().toISOString(), history });
		const { appendFileSync } = require("node:fs") as typeof import("node:fs");
		appendFileSync("/tmp/shiftshift-triggers.log", entry + "\n");
	} catch {}
}

export interface DoubleShiftOptions {
	onTrigger: () => void;
	windowMs?: number;
	/** While true, the machine freezes (e.g. our own overlay is open). */
	paused?: () => boolean;
}

/**
 * Pure transition step, exported for tests.
 *
 * Semantics: every clean shift RELEASE arms a window; the next clean PRESS
 * inside it fires. Long holds (>MAX_TAP_HOLD_MS) never arm — selection and
 * shortcut usage is hold-based, not tap-based. While ctrl/alt/cmd are held
 * the state is frozen: modifier shortcuts can never arm, fire, or fake a
 * release. A post-trigger cooldown prevents chain-firing.
 */
export type Phase = "IDLE" | "PRESSED" | "ARMED";

/** Minimum press duration for a shift edge to count as a real tap. */
const MIN_TAP_HOLD_MS = 30;

export interface ShiftState {
	phase: Phase;
	lastReleaseAt: number;
	pressStartedAt: number;
	cooldownUntil: number;
}

export function step(
	state: ShiftState,
	flags: { shiftDown: boolean; otherDown: boolean },
	now: number,
	windowMs: number,
): ShiftState & { triggered: boolean } {
	if (now < state.cooldownUntil) return { ...state, triggered: false };
	if (flags.otherDown) return { ...state, triggered: false };

	if (flags.shiftDown) {
		if (
			state.phase === "ARMED" &&
			now - state.lastReleaseAt <= windowMs
		) {
			return {
				phase: "IDLE",
				lastReleaseAt: state.lastReleaseAt,
				pressStartedAt: now,
				cooldownUntil: now + TRIGGER_COOLDOWN_MS,
				triggered: true,
			};
		}
		return {
			...state,
			phase: "PRESSED",
			pressStartedAt: now,
			triggered: false,
		};
	}
	// shift released
	if (state.phase === "PRESSED") {
		const held = now - state.pressStartedAt;
		if (held < MIN_TAP_HOLD_MS || held > MAX_TAP_HOLD_MS) {
			return { ...state, phase: "IDLE", triggered: false };
		}
		return {
			phase: "ARMED",
			lastReleaseAt: now,
			pressStartedAt: state.pressStartedAt,
			cooldownUntil: state.cooldownUntil,
			triggered: false,
		};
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

	let state: ShiftState = {
		phase: "IDLE",
		lastReleaseAt: -Infinity,
		pressStartedAt: 0,
		cooldownUntil: 0,
	};
	const start = (): ShiftState => ({
		phase: "IDLE",
		lastReleaseAt: -Infinity,
		pressStartedAt: 0,
		cooldownUntil: 0,
	});
	const history: Array<Record<string, unknown>> = [];

	const tick = () => {
		// Our own overlay is open — typing capitals in it must not toggle it.
		if (options.paused?.()) return;

		if (process.env.SHIFTSHIFT_DEBUG_KEYS === "1") {
			console.log(`[keys] phase=${state.phase}`);
		}
		// Password fields: never fire while secure input is active, and
		// require an observed clean press edge before arming.
		if (secureInputActive()) {
			state = { ...start(), lastReleaseAt: -Infinity };
			return;
		}
		const flags = lib!.symbols.CGEventSourceFlagsState(K_COMBINED_SESSION_STATE);
		const otherDown = (flags & BigInt(OTHER_MODIFIER_MASK)) !== 0n;
		const shiftDown =
			(flags & BigInt(NX_SHIFT_MASK)) !== 0n && !otherDown;

		const now = Date.now();

		const next = step(
			state,
			{ shiftDown, otherDown },
			now,
			options.windowMs ?? DOUBLE_TAP_WINDOW_MS,
		);
		history.push({
			t: now,
			down: shiftDown,
			fired: next.triggered,
			phase: next.phase,
		});
		if (history.length > 12) history.shift();

		if (next.triggered) {
			logTrigger(history);
			options.onTrigger();
		}
		state = {
			phase: next.phase,
			lastReleaseAt: next.lastReleaseAt,
			pressStartedAt: next.pressStartedAt,
			cooldownUntil: next.cooldownUntil,
		};
	};

	const timer = setInterval(tick, POLL_MS);
	return () => clearInterval(timer);
}
