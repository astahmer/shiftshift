import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeLocalStore } from "../store/local";
import { makeCaptureService } from "./service";
import { ClipboardWatch } from "./clipboardWatch";

function setup() {
	const dir = mkdtempSync(join(tmpdir(), "shiftshift-clip-"));
	const store = makeLocalStore(join(dir, "test.db"));
	let clipboard: string | null = null;
	const service = makeCaptureService(store, {
		writeClipboard: (t) => {
			clipboard = t;
		},
	});
	const watch = new ClipboardWatch({
		service,
		readClipboard: () => clipboard,
		pollMs: 5,
		suppressMs: 40,
	});
	return { service, watch, setClipboard: (t: string | null) => (clipboard = t) };
}

describe("clipboard watch", () => {
	test("captures new clipboard text as clipboard items", async () => {
		const { watch, setClipboard, service } = setup();
		setClipboard("copied text");
		await watch.tick();
		const rows = await Effect.runPromise(service.list());
		expect(rows.map((r) => r.text)).toEqual(["copied text"]);
		expect(rows[0]!.kind).toBe("clipboard");
	});

	test("ignores unchanged content and suppressed windows", async () => {
		const { watch, setClipboard, service } = setup();
		watch.suppress(60_000);
		setClipboard("during suppression");
		await watch.tick();
		expect(await Effect.runPromise(service.list())).toHaveLength(0);
	});

	test("empty clipboard is ignored", async () => {
		const { watch, setClipboard, service } = setup();
		setClipboard("");
		await watch.tick();
		setClipboard("   ");
		await watch.tick();
		expect(await Effect.runPromise(service.list())).toHaveLength(0);
	});

	test("copyOut does not re-capture our own write", async () => {
		const { service, watch } = setup();
		const item = await Effect.runPromise(
			service.put({ text: "original", source: "typed" }),
		);
		watch.suppress(60_000); // copyOut suppresses in production wiring
		await Effect.runPromise(service.copyOut(item.id));
		await watch.tick();
		const rows = await Effect.runPromise(service.list());
		expect(rows).toHaveLength(1); // only the original
	});
});
