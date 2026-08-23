import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	exportAll,
	fromMarkdown,
	importAll,
	toMarkdown,
} from "./markdown";

const ITEM = {
	id: "note-abc123",
	kind: "todo" as const,
	text: "line one\nline two",
	source: "selection" as const,
	app: "Safari",
	createdAt: 1727000000000,
	pinned: true,
	done: false,
};

describe("markdown export/import", () => {
	test("toMarkdown/fromMarkdown roundtrip preserves everything", () => {
		const md = toMarkdown(ITEM);
		const back = fromMarkdown(md);
		expect(back).toEqual(ITEM);
	});

	test("export writes one file per capture; import reads them back", () => {
		const dir = mkdtempSync(join(tmpdir(), "shiftshift-export-"));
		const written = Effect.runSync(
			exportAll([ITEM, { ...ITEM, id: "note-def456", pinned: false }], dir),
		);
		expect(written).toBe(2);
		const files = readdirSync(dir).sort();
		expect(files).toEqual(["note-abc123.md", "note-def456.md"]);

		const imported = Effect.runSync(importAll(dir));
		expect(imported).toHaveLength(2);
		expect(imported.find((i) => i.id === "note-abc123")).toMatchObject({
			kind: "todo",
			pinned: true,
			text: "line one\nline two",
		});
	});

	test("re-export does not clobber file-side edits", () => {
		const dir = mkdtempSync(join(tmpdir(), "shiftshift-export-"));
		Effect.runSync(exportAll([ITEM], dir));
		const file = join(dir, `${ITEM.id}.md`);
		readFileSync(file, "utf8"); // exists
		// simulate a file-side edit
		require("node:fs").writeFileSync(
			file,
			toMarkdown({ ...ITEM, text: "edited on disk" }),
		);
		Effect.runSync(exportAll([{ ...ITEM, text: "newer in-app" }], dir));
		const raw = readFileSync(file, "utf8");
		expect(raw).toContain("edited on disk");
	});

	test("multiline bodies survive the roundtrip", () => {
		const md = toMarkdown(ITEM);
		const back = fromMarkdown(md)!;
		expect(back.text.split("\n")).toHaveLength(2);
	});
});
