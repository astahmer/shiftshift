import { describe, expect, test } from "bun:test";
import {
	FLASH_H,
	MAX_VISIBLE_ROWS,
	paletteHeight,
	listHeight,
} from "./paletteGeometry";

describe("palette geometry", () => {
	test("empty list collapses to chrome only", () => {
		const h = paletteHeight(0);
		expect(h).toBeLessThan(paletteHeight(1));
		expect(listHeight(0)).toBe(0);
	});

	test("grows per row up to the visible cap", () => {
		for (let rows = 1; rows < MAX_VISIBLE_ROWS; rows++) {
			expect(paletteHeight(rows + 1) - paletteHeight(rows)).toBe(40 + 2);
		}
	});

	test("caps at MAX_VISIBLE_ROWS", () => {
		expect(paletteHeight(MAX_VISIBLE_ROWS)).toBe(
			paletteHeight(MAX_VISIBLE_ROWS + 50),
		);
	});

	test("flash toast is compact", () => {
		expect(FLASH_H).toBeLessThan(paletteHeight(1));
	});
});
