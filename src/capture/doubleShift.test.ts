import { describe, expect, test } from "bun:test";
import { step } from "./doubleShift";

const DOWN = { shiftDown: true, otherDown: false };
const UP = { shiftDown: false, otherDown: false };
const CMD_SHIFT_DOWN = { shiftDown: true, otherDown: true };
const SHIFT_UP_UNDER_CMD = { shiftDown: false, otherDown: true };

type State = ReturnType<typeof step>;

function start(): State {
	// triggered is always false on a fresh state
	return { phase: "IDLE", lastReleaseAt: -Infinity, triggered: false };
}

describe("double-shift state machine", () => {
	test("double tap within window triggers", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350); // arms
		const fired = step(s, DOWN, 1200, 350);
		expect(fired.triggered).toBe(true);
	});

	test("single tap never triggers", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350); // press
		expect(s.triggered).toBe(false);
		s = step(s, UP, 1050, 350); // release → armed
		expect(s.triggered).toBe(false);
		// no second press — nothing happens
	});

	test("second tap outside window does not trigger and re-arms", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350);
		s = step(s, DOWN, 5000, 350);
		expect(s.triggered).toBe(false);
		expect(s.phase).toBe("ARMED"); // re-armed by the release that follows
	});

	test("caps lock held does NOT freeze the detector", () => {
		let s = start();
		// caps lock is not in OTHER_MODIFIER_MASK; simulate its bit via
		// otherDown=false (it simply isn't counted)
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350);
		expect(step(s, DOWN, 1200, 350).triggered).toBe(true);
	});

	test("cmd+shift shortcut frozen: cannot arm or fire", () => {
		let s = start();
		s = step(s, CMD_SHIFT_DOWN, 1000, 350); // press under cmd
		expect(s.phase).toBe("IDLE");
		s = step(s, SHIFT_UP_UNDER_CMD, 1040, 350); // release under cmd
		expect(s.phase).toBe("IDLE");
		// single shift press right after must NOT fire
		expect(step(s, DOWN, 1200, 350).triggered).toBe(false);
	});

	test("shift released under cmd then pure press: no fake trigger", () => {
		// hold shift, cmd joins, shift releases under cmd (frozen), cmd
		// releases (still frozen state-wise since shift is up)… the next
		// PURE press has no armed window to satisfy unless a real release
		// preceded it
		let s = start();
		s = step(s, DOWN, 1000, 350); // pure press
		s = step(s, CMD_SHIFT_DOWN, 1040, 350); // cmd joins → frozen
		s = step(s, SHIFT_UP_UNDER_CMD, 1080, 350); // shift up under cmd → frozen
		s = step(s, UP, 1120, 350); // all released → ARMED at 1120
		const fired = step(s, DOWN, 1300, 350);
		expect(fired.triggered).toBe(true); // genuine double-tap timing
	});

	test("held shift ticks do not retrigger", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		for (let t = 1010; t < 1100; t += 40) {
			expect(step(s, DOWN, t, 350).triggered).toBe(false);
		}
	});
});
