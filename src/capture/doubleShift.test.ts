import { describe, expect, test } from "bun:test";
import { step } from "./doubleShift";

const DOWN = { shiftDown: true, otherDown: false };
const UP = { shiftDown: false, otherDown: false };
const CMD_SHIFT_DOWN = { shiftDown: true, otherDown: true };
const SHIFT_UP_UNDER_CMD = { shiftDown: false, otherDown: true };

type State = ReturnType<typeof step>;

function start(): State {
	return { phase: "IDLE", lastReleaseAt: -Infinity, triggered: false };
}

describe("double-shift state machine", () => {
	test("double tap within window triggers", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		expect(s.phase).toBe("PRESSED");
		s = step(s, UP, 1050, 350);
		expect(s.phase).toBe("ARMED");
		const fired = step(s, DOWN, 1200, 350);
		expect(fired.triggered).toBe(true);
	});

	test("single tap never triggers", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350); // armed…
		// …but nothing else happens without a second press
		s = step(s, UP, 2000, 350);
		expect(s.triggered).toBe(false);
	});

	test("second tap outside window just restarts press", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350);
		const fired = step(s, DOWN, 5000, 350);
		expect(fired.triggered).toBe(false);
		expect(fired.phase).toBe("PRESSED");
	});

	test("modifier combos never arm or trigger", () => {
		// cmd+shift shortcut: press and release entirely under cmd → frozen
		let s = start();
		s = step(s, CMD_SHIFT_DOWN, 1000, 350);
		expect(s.phase).toBe("IDLE");
		s = step(s, SHIFT_UP_UNDER_CMD, 1040, 350);
		expect(s.phase).toBe("IDLE");
		// a single shift press right after must NOT fire
		const fired = step(s, DOWN, 1200, 350);
		expect(fired.triggered).toBe(false);
	});

	test("shift held while cmd joins: release under cmd does not arm", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350); // pure press
		s = step(s, CMD_SHIFT_DOWN, 1040, 350); // cmd joins mid-hold → frozen
		s = step(s, SHIFT_UP_UNDER_CMD, 1080, 350); // shift released under cmd
		expect(s.lastReleaseAt).toBe(-Infinity); // no fake release recorded
		// later single press + release + quick re-press is a genuine double tap
		const a = step(s, DOWN, 5000, 350);
		const b = step(a, UP, 5040, 350);
		const c = step(b, DOWN, 5200, 350);
		expect(c.triggered).toBe(true);
	});

	test("empty list navigation is a no-op equivalent for taps", () => {
		// rapid held-shift ticks don't retrigger
		let s = start();
		s = step(s, DOWN, 1000, 350);
		for (let t = 1010; t < 1100; t += 40) s = step(s, DOWN, t, 350);
		expect(s.triggered).toBe(false);
	});
});
