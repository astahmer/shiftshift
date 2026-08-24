/**
 * Integration tests for the user-facing flows that kept regressing:
 * todo check-off on copy-out, rank-based reordering, pagination bounds.
 */
import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaptureItem } from "../store/types";
import { makeLocalStore } from "../store/local";
import { computeMoveRank } from "../store/ranking";
import { makeCaptureService } from "./service";

function setup() {
	const dir = mkdtempSync(join(tmpdir(), "shiftshift-flows-"));
	const store = makeLocalStore(join(dir, "t.db"));
	const service = makeCaptureService(store);
	return { store, service };
}

describe("todo check-off flow (Copper loop)", () => {
	test("copyOut on a todo marks it done; notes unaffected", async () => {
		const { store, service } = setup();
		const todo = await Effect.runPromise(
			store.put({ text: "prompt A", source: "typed", kind: "todo" }),
		);
		const note = await Effect.runPromise(
			store.put({ text: "just a note", source: "typed" }),
		);

		await Effect.runPromise(service.copyOut(todo.id));
		await Effect.runPromise(service.copyOut(note.id));

		const afterTodo = await Effect.runPromise(store.get(todo.id));
		const afterNote = await Effect.runPromise(store.get(note.id));
		expect(afterTodo?.done).toBe(true);
		expect(afterNote?.done).toBe(false);
	});

	test("copying an already-done todo keeps it done", async () => {
		const { store, service } = setup();
		const todo = await Effect.runPromise(
			store.put({ text: "twice", source: "typed", kind: "todo" }),
		);
		await Effect.runPromise(service.copyOut(todo.id));
		const again = await Effect.runPromise(service.copyOut(todo.id));
		expect(again.done).toBe(true);
	});
});

describe("rank reordering flow", () => {
	function effectiveRank(i: CaptureItem): number {
		return i.rank !== undefined ? i.rank : i.createdAt / 1000;
	}

	test("moved items keep their slot; new captures sort chronologically above them", async () => {
		const { store } = setup();
		const now = Date.now();
		// creation times spaced so interpolated ranks never collide:
		// display order (best first) is c, b, a
		const a = await Effect.runPromise(
			store.put({ text: "a", source: "typed", createdAt: now - 300_000 }),
		);
		const b = await Effect.runPromise(
			store.put({ text: "b", source: "typed", createdAt: now - 200_000 }),
		);
		const c = await Effect.runPromise(
			store.put({ text: "c", source: "typed", createdAt: now - 100_000 }),
		);
		expect((await Effect.runPromise(store.list())).map((r) => r.text)).toEqual([
			"c",
			"b",
			"a",
		]);

		// same path the palette uses: move the bottom item (a) up one slot →
		// lands between b and c → [c, a, b]
		let rows = await Effect.runPromise(store.list({ limit: 500 }));
		const idx = rows.findIndex((r) => r.id === a.id);
		const rank = computeMoveRank(rows, idx, "up");
		expect(rank).not.toBeNull();
		await Effect.runPromise(store.update(a.id, { rank: rank! }));

		rows = await Effect.runPromise(store.list());
		expect(rows.map((r) => r.text)).toEqual(["c", "a", "b"]);

		// a brand-new capture is unranked → its epoch-scale position sorts it
		// above everything, including manually moved items
		await Effect.runPromise(store.put({ text: "d", source: "typed" }));
		rows = await Effect.runPromise(store.list());
		expect(rows.map((r) => r.text)).toEqual(["d", "c", "a", "b"]);
		// moved item kept its interpolated rank (between b's and c's positions)
		const aRank = rows.find((r) => r.id === a.id)!.rank!;
		expect(aRank).toBeGreaterThan(effectiveRank(b));
		expect(aRank).toBeLessThan(effectiveRank(c));
	});

	test("move + copyOut roundtrip keeps rank and updates done flag", async () => {
		const { store, service } = setup();
		const other = await Effect.runPromise(
			store.put({ text: "other", source: "typed" }),
		);
		const todo = await Effect.runPromise(
			store.put({ text: "todo", source: "typed", kind: "todo" }),
		);
		const rows = await Effect.runPromise(store.list({ limit: 500 }));
		expect(rows.map((r) => r.id)).toEqual([todo.id, other.id]);
		const rank = computeMoveRank(rows, 0, "down");
		expect(rank).not.toBeNull();
		await Effect.runPromise(store.update(todo.id, { rank: rank! }));
		await Effect.runPromise(service.copyOut(todo.id));
		const after = await Effect.runPromise(store.get(todo.id));
		expect(after?.done).toBe(true);
		expect(after?.rank).toBe(rank!);
	});
});

describe("pagination bounds", () => {
	test("limit+1 probe detects exhaustion correctly", async () => {
		const { store } = setup();
		for (let i = 0; i < 7; i++) {
			await Effect.runPromise(store.put({ text: `item ${i}`, source: "typed" }));
		}
		// page size 5 → fetch 6, got 5 real + 1 probe means more exist
		const page1 = await Effect.runPromise(store.list({ limit: 6 }));
		expect(page1.length).toBe(6); // we asked cap+1

		const page2 = await Effect.runPromise(store.list({ limit: 50 }));
		expect(page2.length).toBe(7);
	});
});
