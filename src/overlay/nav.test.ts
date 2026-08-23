import { describe, expect, test } from "bun:test";
import { INITIAL_NAV, moveDown, moveUp } from "./nav";

describe("overlay list navigation", () => {
	test("first ArrowDown highlights row 0 without skipping it", () => {
		const next = moveDown(INITIAL_NAV, 3);
		expect(next).toEqual({ selected: 0, navMode: true });
	});

	test("subsequent ArrowDown moves through rows", () => {
		let s = moveDown(INITIAL_NAV, 3);
		s = moveDown(s, 3);
		s = moveDown(s, 3);
		expect(s.selected).toBe(2);
	});

	test("ArrowDown stops at the last row", () => {
		let s = INITIAL_NAV;
		for (let i = 0; i < 10; i++) s = moveDown(s, 3);
		expect(s.selected).toBe(2);
	});

	test("ArrowUp walks back and exits list mode at the top", () => {
		let s = moveDown(moveDown(moveDown(INITIAL_NAV, 3), 3), 3);
		expect(s.selected).toBe(2);
		s = moveUp(s);
		expect(s.selected).toBe(1);
		s = moveUp(s);
		expect(s).toEqual({ selected: 0, navMode: true });
		s = moveUp(s);
		expect(s).toEqual({ selected: 0, navMode: false });
	});

	test("navigation is a no-op with an empty list", () => {
		expect(moveDown(INITIAL_NAV, 0)).toEqual(INITIAL_NAV);
		expect(moveUp(INITIAL_NAV)).toEqual(INITIAL_NAV);
	});
});
