import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { makeLocalStore } from "./local";

function tempStore() {
	const dir = mkdtempSync(join(tmpdir(), "shiftshift-test-"));
	return makeLocalStore(join(dir, "test.db"));
}

describe("tid", () => {
	test("newTID is strictly increasing", async () => {
		const { newTID } = await import("./tid");
		let prev = "";
		for (let i = 0; i < 1000; i++) {
			const tid = newTID();
			expect(tid > prev).toBe(true);
			prev = tid;
		}
	});

	test("encode/decode roundtrip", async () => {
		const { encodeTID, decodeTID } = await import("./tid");
		const u64 = 0x4000000000000000n | 123456789n;
		const tid = encodeTID(u64);
		expect(tid).toHaveLength(13);
		expect(decodeTID(tid)).toBe(u64);
	});
});

describe("local store", () => {
	test("put → list roundtrip with newest first", async () => {
		const store = tempStore();
		await Effect.runPromise(store.put({ text: "first", source: "typed" }));
		await Effect.runPromise(store.put({ text: "second", source: "selection" }));
		const rows = await Effect.runPromise(store.list());
		expect(rows.map((r) => r.text)).toEqual(["second", "first"]);
		expect(rows[1].kind).toBe("note");
	});

	test("remove deletes and notifies subscribers", async () => {
		const store = tempStore();
		const item = await Effect.runPromise(
			store.put({ text: "bye", source: "typed" }),
		);
		let notified = 0;
		const unsub = store.subscribe(() => notified++);
		await Effect.runPromise(store.remove(item.id));
		unsub();
		await Effect.runPromise(store.put({ text: "after unsub", source: "typed" }));
		const rows = await Effect.runPromise(store.list());
		expect(rows.map((r) => r.text)).toEqual(["after unsub"]);
		expect(notified).toBe(1); // remove (put happened after unsub)
	});

	test("list filters by query", async () => {
		const store = tempStore();
		await Effect.runPromise(store.put({ text: "hello world", source: "typed" }));
		await Effect.runPromise(store.put({ text: "goodbye", source: "typed" }));
		const rows = await Effect.runPromise(store.list({ query: "hello" }));
		expect(rows.map((r) => r.text)).toEqual(["hello world"]);
	});
});
