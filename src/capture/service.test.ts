import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { makeLocalStore } from "../store/local";
import { makeCaptureService } from "./service";

function tempService() {
	const dir = mkdtempSync(join(tmpdir(), "shiftshift-svc-"));
	const store = makeLocalStore(join(dir, "test.db"));
	let clipboard = "";
	const service = makeCaptureService(store,{
		writeClipboard: (t) => {
			clipboard = t;
		},
	});
	return { store, service, get clipboard() { return clipboard; } };
}

describe("capture service", () => {
	test("identical captures are both stored (UI marks dupes)", async () => {
		const { service } = tempService();
		await Effect.runPromise(service.put({ text: "same", source: "typed" }));
		await Effect.runPromise(service.put({ text: "same", source: "selection" }));
		const rows = await Effect.runPromise(service.list());
		expect(rows).toHaveLength(2);
	});

	test("copyOut writes the item text to the clipboard", async () => {
		const svc = tempService();
		const { store, service } = svc;
		const item = await Effect.runPromise(
			store.put({ text: "copy me", source: "typed" }),
		);
		const out = await Effect.runPromise(service.copyOut(item.id));
		expect(out.text).toBe("copy me");
		expect(svc.clipboard).toBe("copy me");
	});

	test("kind filter flows through list", async () => {
		const { store, service } = tempService();
		await Effect.runPromise(store.put({ text: "a note", source: "typed", kind: "note" }));
		await Effect.runPromise(store.put({ text: "a todo", source: "typed", kind: "todo" }));
		const notes = await Effect.runPromise(service.list({ kind: "note" }));
		const todos = await Effect.runPromise(service.list({ kind: "todo" }));
		expect(notes.map((r) => r.kind)).toEqual(["note"]);
		expect(todos.map((r) => r.kind)).toEqual(["todo"]);
	});
});
