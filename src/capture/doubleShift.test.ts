import { describe, expect, test } from "bun:test";
import { step, type ShiftFlags } from "./doubleShift";

const DOWN: ShiftFlags = { shiftDown: true, otherDown: false };
const UP: ShiftFlags = { shiftDown: false, otherDown: false };
const CMD_SHIFT_DOWN = { shiftDown: true, otherDown: true };
const SHIFT_UP_UNDER_CMD = { shiftDown: false, otherDown: true };

type State = ReturnType<typeof step>;

function start(): State {
	// triggered is always false on a fresh state
	return {
		phase: "IDLE",
		lastReleaseAt: -Infinity,
		pressStartedAt: 0,
		cooldownUntil: 0,
		triggered: false,
	};
}

describe("double-shift state machine", () => {
	test("double tap within window triggers (on second release)", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350); // arms
		s = step(s, DOWN, 1200, 350); // CONFIRM — not fired yet
		expect(s.triggered).toBe(false);
		expect(s.phase).toBe("CONFIRM");
		const fired = step(s, UP, 1260, 350); // quick release → fire
		expect(fired.triggered).toBe(true);
	});

	test("second press held into a hold NEVER fires (capital/shortcut)", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350); // armed
		s = step(s, DOWN, 1200, 350); // CONFIRM
		// user actually holds shift for shift+letter / a shortcut:
		for (let t = 1210; t < 1500; t += 40) {
			expect(step(s, DOWN, t, 350).triggered).toBe(false);
		}
		const up = step(s, UP, 1520, 350); // released after 320ms — a hold
		expect(up.triggered).toBe(false);
		expect(up.phase).toBe("IDLE");
	});

	test("single tap never triggers", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350); // press
		expect(s.triggered).toBe(false);
		s = step(s, UP, 1050, 350); // release → armed
		expect(s.triggered).toBe(false);
		// no second press — nothing happens
	});

	test("second tap outside window does not trigger; release re-arms", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350);
		s = step(s, DOWN, 5000, 350);
		expect(s.triggered).toBe(false);
		const released = step(s, UP, 5100, 350);
		expect(released.phase).toBe("ARMED");
	});

	test("long holds never arm (selection/shortcut usage)", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350); // press
		const up = step(s, UP, 1400, 350); // held 400ms → not a tap
		expect(up.phase).toBe("IDLE");
	});

	test("post-trigger cooldown blocks chain firing", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350);
		s = step(s, DOWN, 1200, 350); // CONFIRM
		s = step(s, UP, 1250, 350); // fires, cooldown until 1650
		expect(s.triggered).toBe(true);
		// another full double-tap inside the cooldown window
		let t = step(s, DOWN, 1350, 350);
		t = step(t, UP, 1400, 350);
		t = step(t, DOWN, 1450, 350);
		t = step(t, UP, 1500, 350);
		expect(t.triggered).toBe(false);
	});

	test("caps lock held does NOT freeze the detector", () => {
		let s = start();
		// caps lock is not in OTHER_MODIFIER_MASK; simulate its bit via
		// otherDown=false (it simply isn't counted)
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350);
		s = step(s, DOWN, 1200, 350);
		expect(step(s, UP, 1250, 350).triggered).toBe(true);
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

	test("modifier overlap cancels the pending gesture", () => {
		// any event while cmd is held drops the machine to IDLE — shortcut
		// sequences can never leave an armed window behind
		let s = start();
		s = step(s, DOWN, 1000, 350); // pure press
		s = step(s, CMD_SHIFT_DOWN, 1040, 350); // cmd joins → cancelled
		expect(s.phase).toBe("IDLE");
		s = step(s, SHIFT_UP_UNDER_CMD, 1080, 350); // still IDLE under cmd
		s = step(s, UP, 1120, 350);
		expect(s.phase).toBe("IDLE");
		// even perfectly-timed timing afterwards cannot fire from nothing
		expect(step(s, DOWN, 1300, 350).triggered).toBe(false);
	});

	test("held shift ticks do not retrigger", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		for (let t = 1010; t < 1100; t += 40) {
			expect(step(s, DOWN, t, 350).triggered).toBe(false);
		}
	});

	test("typing between taps prevents trigger (capital-letter usage)", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350); // shift held for a capital
		s = step(s, { ...UP, typingRecently: false }, 1040, 350);
		// letter keys struck after the release → typing context
		s = step(s, { ...UP, typingRecently: true }, 1080, 350);
		s = step(s, { ...DOWN, typingRecently: true }, 1200, 350); // next capital
		expect(s.triggered).toBe(false);
		expect(s.phase).toBe("IDLE"); // typing resets the machine entirely
	});

	test("typing invalidates an armed window", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350); // armed
		s = step(s, { ...UP, typingRecently: true }, 1100, 350); // user typed
		const fired = step(s, DOWN, 1250, 350); // would-be second tap
		expect(fired.triggered).toBe(false);
	});

	test("typing during CONFIRM cancels the gesture", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		s = step(s, UP, 1050, 350); // armed
		s = step(s, { ...DOWN, typingRecently: true }, 1200, 350); // letter struck
		expect(s.phase).toBe("IDLE");
		const up = step(s, { ...UP, typingRecently: true }, 1250, 350);
		expect(up.triggered).toBe(false);
	});

	test("clean double-tap with quiet keyboard still fires", () => {
		let s = start();
		s = step(s, { ...DOWN, typingRecently: false }, 1000, 350);
		s = step(s, { ...UP, typingRecently: false }, 1050, 350);
		s = step(s, { ...DOWN, typingRecently: false }, 1200, 350);
		const fired = step(s, { ...UP, typingRecently: false }, 1260, 350);
		expect(fired.triggered).toBe(true);
	});
});

describe("tap-hold bounds", () => {
	test("ultra-short edges (<30ms) are glitch-filtered", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350); // press at 1000
		const up = step(s, UP, 1010, 350); // released 10ms later → glitch
		expect(up.phase).toBe("IDLE"); // not armed
	});

	test("normal taps (~80ms hold) still arm", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		const up = step(s, UP, 1080, 350);
		expect(up.phase).toBe("ARMED");
	});

	test("medium holds (~200ms) never arm — only very short taps count", () => {
		let s = start();
		s = step(s, DOWN, 1000, 350);
		const up = step(s, UP, 1205, 350); // held ~205ms > MAX_TAP_HOLD_MS
		expect(up.phase).toBe("IDLE");
	});
});
