import { describe, expect, test } from "bun:test";
import {
	extractFirstUrl,
	hostnameOf,
	isWebUrl,
	splitOnFirstUrl,
} from "./url";

describe("extractFirstUrl", () => {
	test("finds a plain url", () => {
		expect(extractFirstUrl("check https://example.com out")).toBe(
			"https://example.com",
		);
	});

	test("returns null when there is no url", () => {
		expect(extractFirstUrl("just some text")).toBeNull();
		expect(extractFirstUrl("")).toBeNull();
	});

	test("ignores non-web schemes", () => {
		expect(extractFirstUrl("ftp://files.example.com")).toBeNull();
		expect(extractFirstUrl("javascript:alert(1)")).toBeNull();
	});

	test("returns the FIRST url", () => {
		expect(
			extractFirstUrl("a.com https://first.example.com https://second.example.com"),
		).toBe("https://first.example.com");
	});

	test("trims trailing sentence punctuation", () => {
		expect(extractFirstUrl("see https://example.com.")).toBe(
			"https://example.com",
		);
		expect(extractFirstUrl("see https://example.com,")).toBe(
			"https://example.com",
		);
		expect(extractFirstUrl("see https://example.com:")).toBe(
			"https://example.com",
		);
	});

	test("keeps balanced parens (wikipedia-style), trims unbalanced", () => {
		expect(
			extractFirstUrl(
				"https://en.wikipedia.org/wiki/Shift_(disambiguation)",
			),
		).toBe("https://en.wikipedia.org/wiki/Shift_(disambiguation)");
		expect(extractFirstUrl("(open https://example.com)")).toBe(
			"https://example.com",
		);
	});

	test("stops at whitespace and quotes", () => {
		expect(extractFirstUrl('go "https://example.com/x" now')).toBe(
			"https://example.com/x",
		);
		expect(extractFirstUrl("https://example.com/a b")).toBe(
			"https://example.com/a",
		);
	});
});

describe("isWebUrl", () => {
	test("accepts only absolute http(s) urls", () => {
		expect(isWebUrl("https://example.com")).toBe(true);
		expect(isWebUrl("http://example.com/x?y=1")).toBe(true);
		expect(isWebUrl("file:///etc/passwd")).toBe(false);
		expect(isWebUrl("javascript:alert(1)")).toBe(false);
		expect(isWebUrl("https://")).toBe(false);
		expect(isWebUrl("example.com")).toBe(false);
	});
});

describe("splitOnFirstUrl", () => {
	test("plain text without url clips like before", () => {
		expect(splitOnFirstUrl("hello world").url).toBeNull();
		expect(splitOnFirstUrl("hello world")).toEqual({
			before: "hello world",
			url: null,
			after: "",
		});
		const long = "x".repeat(120);
		expect(splitOnFirstUrl(long).before).toHaveLength(90);
		expect(splitOnFirstUrl(long).before.endsWith("…")).toBe(true);
	});

	test("splits around the url", () => {
		expect(splitOnFirstUrl("see https://example.com/a for more")).toEqual({
			before: "see ",
			url: "https://example.com/a",
			after: " for more",
		});
	});

	test("total display length stays within budget", () => {
		const parts = splitOnFirstUrl(
			`${"b".repeat(80)} https://example.com/x ${"z".repeat(80)}`,
		);
		const total =
			parts.before.length + (parts.url?.length ?? 0) + parts.after.length;
		expect(total).toBeLessThanOrEqual(91); // 90 + one ellipsis slack
		expect(parts.before.startsWith("…")).toBe(true);
		expect(parts.after.endsWith("…")).toBe(true);
	});

	test("oversized url is clipped into the plain-text path", () => {
		const parts = splitOnFirstUrl(`https://example.com/${"a".repeat(120)}`);
		expect(parts.url).toBeNull();
		expect(parts.before.endsWith("…")).toBe(true);
	});
});

describe("hostnameOf", () => {
	test("strips scheme, path and www", () => {
		expect(hostnameOf("https://www.example.com/a?b=c")).toBe("example.com");
		expect(hostnameOf("http://sub.domain.io/x")).toBe("sub.domain.io");
	});
	test("falls back to the raw url, never empty", () => {
		expect(hostnameOf("not a url")).toBe("not a url");
		expect(hostnameOf("https://")).not.toBe("");
	});
});
