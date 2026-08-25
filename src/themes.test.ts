import { describe, expect, test } from "bun:test";
import {
	DEFAULT_THEME,
	THEMES,
	getTheme,
	isThemeId,
	normalizeTheme,
	siblingTheme,
} from "./themes";

describe("themes", () => {
	test("registry: unique ids, every family has a light and dark variant", () => {
		expect(THEMES.length).toBeGreaterThanOrEqual(8);
		expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
		for (const family of new Set(THEMES.map((t) => t.family))) {
			const modes = THEMES.filter((t) => t.family === family).map((t) => t.mode);
			expect(modes.sort()).toEqual(["dark", "light"]);
		}
	});

	test("isThemeId", () => {
		expect(isThemeId("tokyo-night")).toBe(true);
		expect(isThemeId("dark")).toBe(false);
		expect(isThemeId("")).toBe(false);
	});

	test("normalizeTheme passes valid ids through", () => {
		expect(normalizeTheme("catppuccin-latte")).toBe("catppuccin-latte");
		expect(normalizeTheme("github-dark")).toBe("github-dark");
	});

	test("normalizeTheme maps legacy dark/light settings values", () => {
		expect(normalizeTheme("dark")).toBe("tokyo-night");
		expect(normalizeTheme("light")).toBe("vscode-light");
	});

	test("normalizeTheme falls back to default on missing/garbage", () => {
		expect(normalizeTheme(undefined)).toBe(DEFAULT_THEME);
		expect(normalizeTheme(null)).toBe(DEFAULT_THEME);
		expect(normalizeTheme("solarized")).toBe(DEFAULT_THEME);
	});

	test("siblingTheme stays within the family", () => {
		expect(siblingTheme("tokyo-night", "light")).toBe("tokyo-light");
		expect(siblingTheme("tokyo-light", "dark")).toBe("tokyo-night");
		expect(siblingTheme("catppuccin-mocha", "light")).toBe("catppuccin-latte");
		expect(siblingTheme("vscode-light", "dark")).toBe("vscode-dark");
	});

	test("getTheme falls back to the default theme", () => {
		expect(getTheme("tokyo-night").label).toBe("Tokyo Night");
		// @ts-expect-error — runtime garbage must not crash the overlay
		expect(getTheme("nope").id).toBe(DEFAULT_THEME);
	});
});
