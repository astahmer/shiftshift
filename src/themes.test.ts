import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	DEFAULT_THEME,
	THEMES,
	getTheme,
	isThemeId,
	normalizeTheme,
	siblingTheme,
} from "./themes";

describe("themes", () => {
	test("registry: unique ids, paired families are light+dark", () => {
		expect(THEMES.length).toBe(16);
		expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
		for (const family of new Set(THEMES.map((t) => t.family))) {
			const modes = THEMES.filter((t) => t.family === family).map((t) => t.mode);
			// single-mode families (dracula, nord, …) are allowed — /light and
			// /dark fall back to the first theme of the requested mode
			expect(new Set(modes).size).toBe(modes.length);
			if (modes.length === 2) expect(modes.sort()).toEqual(["dark", "light"]);
		}
	});

	test("every theme has a complete [data-theme] CSS block", () => {
		const css = readFileSync(join(import.meta.dir, "overlay", "index.css"), "utf8");
		const vars = [
			"--panel",
			"--line",
			"--row-selected",
			"--text",
			"--muted",
			"--faint",
			"--accent",
			"--good",
			"--bad",
			"--on-accent",
			"--input-bg",
			"--btn-bg",
			"--btn-bg-hover",
			"--shadow",
		];
		for (const t of THEMES) {
			const marker = `html[data-theme="${t.id}"] {`;
			const start = css.indexOf(marker);
			expect(start).toBeGreaterThan(-1);
			const end = css.indexOf("}", start);
			const block = css.slice(start, end);
			for (const v of vars) {
				expect(block).toContain(v);
			}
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
