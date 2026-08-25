import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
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

	test("legacy schema (rank DEFAULT 0): repair + new puts stay unranked", () => {
		const dir = mkdtempSync(join(tmpdir(), "shiftshift-test-legacy-"));
		const dbPath = join(dir, "test.db");

		// Simulate a DB created by the old migration: `rank REAL` was later
		// re-added by an old build as `rank INTEGER DEFAULT 0`.
		const legacy = new Database(dbPath);
		legacy.exec(`
			CREATE TABLE captures (
				id TEXT PRIMARY KEY,
				kind TEXT NOT NULL,
				text TEXT NOT NULL,
				source TEXT NOT NULL,
				app TEXT,
				created_at INTEGER NOT NULL
			);
			ALTER TABLE captures ADD COLUMN pinned INTEGER DEFAULT 0;
			ALTER TABLE captures ADD COLUMN done INTEGER DEFAULT 0;
			ALTER TABLE captures ADD COLUMN rank INTEGER DEFAULT 0;
			INSERT INTO captures (id, kind, text, source, app, created_at)
			VALUES ('old-tid', 'note', 'old capture', 'typed', null, 1000000);
		`);
		legacy.close();

		const store = makeLocalStore(dbPath);

		// Boot repair: the only way rank could be 0 is the old DEFAULT, so it's
		// reset to "unranked".
		const raw = new Database(dbPath).query(
			"SELECT rank FROM captures WHERE id = 'old-tid'",
		);
		expect(raw.get()).toEqual({ rank: null });

		// New inserts must write rank explicitly as NULL — an omitted column
		// would inherit DEFAULT 0 and sort below every unranked item.
		Effect.runPromise(store.put({ text: "new capture", source: "typed" }));
		const rows = Array.from(
			new Database(dbPath).query("SELECT text, rank FROM captures") as Iterable<{
				text: string;
				rank: number | null;
			}>,
		);
		expect(rows.find((r) => r.text === "new capture")?.rank).toBeNull();
	});

	test("list filters by query", async () => {
		const store = tempStore();
		await Effect.runPromise(store.put({ text: "hello world", source: "typed" }));
		await Effect.runPromise(store.put({ text: "goodbye", source: "typed" }));
		const rows = await Effect.runPromise(store.list({ query: "hello" }));
		expect(rows.map((r) => r.text)).toEqual(["hello world"]);
	});
});
