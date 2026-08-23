import { describe, expect, test } from "bun:test";
import { computeMoveRank, effectiveRank } from "./ranking";

// items in display order (best first); ranks absent → chronological
function items(times: number[]) {
	return times.map((t) => ({ id: `i${t}`, createdAt: t * 1000 }));
}

describe("fractional ranking", () => {
	test("effectiveRank falls back to createdAt seconds", () => {
		expect(effectiveRank({ createdAt: 1727000000000 })).toBe(1727000000);
		expect(effectiveRank({ createdAt: 1000, rank: 42 })).toBe(42);
	});

	test("move up between two neighbors interpolates midpoint", () => {
		const list = [
			{ id: "a", createdAt: 3000 * 1000 }, // top (newest)
			{ id: "b", createdAt: 2000 * 1000 },
			{ id: "c", createdAt: 1000 * 1000 },
		];
		// move c up: lands between a and b → midpoint of their effective ranks
		const rank = computeMoveRank(list, 2, "up");
		expect(rank).toBeGreaterThan(2000);
		expect(rank).toBeLessThan(3000);
	});

	test("move down between neighbors interpolates", () => {
		const list = [
			{ id: "a", createdAt: 3000 * 1000 },
			{ id: "b", createdAt: 2000 * 1000 },
			{ id: "c", createdAt: 1000 * 1000 },
		];
		const rank = computeMoveRank(list, 0, "down"); // a down: below b, above c
		expect(rank).toBeLessThan(2000);
		expect(rank).toBeGreaterThan(1000);
	});

	test("moving at the very edges returns null (nowhere to go)", () => {
		const list = [{ id: "a", createdAt: 5000 * 1000 }];
		expect(computeMoveRank(list, 0, "up")).toBeNull();
		expect(computeMoveRank(list, 0, "down")).toBeNull();
	});

	test("at edges returns null", () => {
		const list = items([3000, 2000]);
		expect(computeMoveRank(list, 0, "up")).toBeNull();
		expect(computeMoveRank(list, 1, "down")).toBeNull();
	});
});
