import { describe, expect, test } from "bun:test";
import { expandTemplate } from "./templateVars";

const NOW = new Date("2026-08-23T14:30:00");

describe("snippet templates", () => {
	test("{{date}} and {{time}} expand", () => {
		const out = expandTemplate("standup {{date}} at {{time}}", { now: NOW });
		expect(out).toContain("Aug 23, 2026");
		expect(out).toContain("02:30 PM");
	});

	test("{{clipboard}} injects provided clipboard", () => {
		const out = expandTemplate("review: {{clipboard}}", {
			clipboard: "diff-here",
		});
		expect(out).toBe("review: diff-here");
	});

	test("unknown placeholders stay untouched", () => {
		expect(expandTemplate("{{mystery}}", { now: NOW })).toBe("{{mystery}}");
	});

	test("no placeholders → unchanged", () => {
		expect(expandTemplate("plain text", {})).toBe("plain text");
	});
});
