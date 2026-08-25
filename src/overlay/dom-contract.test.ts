/**
 * DOM contract guard: every `getElementById("x")` in overlay code must have a
 * matching id in index.html. This is the automated version of the
 * "transparent window with invisible TypeError" failure we shipped once.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dir;
const html = readFileSync(join(here, "index.html"), "utf8");
const script = readFileSync(join(here, "index.ts"), "utf8");
const css = readFileSync(join(here, "index.css"), "utf8");

const htmlIds = new Set(
	[...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]),
);

describe("overlay DOM contract", () => {
	test("every getElementById target exists in index.html", () => {
		const wanted = [...script.matchAll(/getElementById\("([^"]+)"\)/g)].map(
			(m) => m[1],
		);
		expect(wanted.length).toBeGreaterThan(5);
		const missing = wanted.filter((id) => !htmlIds.has(id));
		expect(missing).toEqual([]);
	});

	test("REQUIRED_IDS guard covers every getElementById target", () => {
		const guardMatch = /REQUIRED_IDS = \[([^\]]+)\]/.exec(script);
		expect(guardMatch).not.toBeNull();
		const guarded = [...guardMatch![1].matchAll(/"([^"]+)"/g)].map(
			(m) => m[1],
		);
		const wanted = [...script.matchAll(/getElementById\("([^"]+)"\)/g)].map(
			(m) => m[1],
		);
		const unguarded = wanted.filter((id) => !guarded.includes(id));
		expect(unguarded).toEqual([]);
	});

	test("dynamic css classes exist in index.css", () => {
		expect(css).toContain(".hidden");
		expect(css).toContain(".row.selected");
	});

	test("rich link rows: chip/url spans styled, no innerHTML for capture text", () => {
		// appendRichTitle builds the url span + domain chip — both need styling
		expect(css).toContain(".chip");
		expect(css).toContain(".text .url");
		// XSS posture: captured text must only flow through textContent/append
		const renderBody = /function render\(\): void \{[\s\S]*?\n\}/.exec(script);
		expect(renderBody).not.toBeNull();
		// XSS posture: captured text must only flow through textContent/append;
		// every innerHTML assignment in render must be the empty literal (list reset)
		const assignments = [
			...renderBody![0].matchAll(/\.innerHTML\s*=\s*([^;]+);/g),
		];
		expect(assignments.length).toBeGreaterThan(0);
		for (const a of assignments) expect(a[1].trim()).toBe('""');
		expect(script).toContain("appendRichTitle");
	});
});
