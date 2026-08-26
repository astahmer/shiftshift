import { describe, expect, test } from "bun:test";
import { kindGlyph } from "./kind";

describe("kindGlyph", () => {
	test("pin wins over everything", () => {
		expect(kindGlyph({ pinned: true, done: true, kind: "todo" })).toBe("📌 ");
		expect(kindGlyph({ pinned: true })).toBe("📌 ");
	});

	test("todo: open vs done", () => {
		expect(kindGlyph({ kind: "todo" })).toBe("☐ ");
		expect(kindGlyph({ kind: "todo", done: true })).toBe("✓ ");
	});

	test("clipboard glyph", () => {
		expect(kindGlyph({ kind: "clipboard" })).toBe("⎘ ");
	});

	test("notes (the default) get no glyph — plain rows stay clean", () => {
		expect(kindGlyph({ kind: "note" })).toBe("");
		expect(kindGlyph({})).toBe("");
		expect(kindGlyph({ kind: undefined })).toBe("");
	});
});
