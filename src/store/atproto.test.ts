import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { makeAtprotoStore } from "./atproto";

/** Fake XRPC server: records keyed by `${collection}/${rkey}`. */
function fakeTransport() {
	const records = new Map<string, { rkey: string; value: Record<string, unknown> }>();
	let calls = 0;
	const transport = async (input: string | URL, init?: RequestInit): Promise<Response> => {
		calls++;
		const url = new URL(input.toString());
		const method = url.pathname.split("/").pop()!;
		const body = init?.body ? JSON.parse(init.body as string) : {};
		const json = (obj: unknown, status = 200) =>
			new Response(JSON.stringify(obj), { status });
		if (method === "com.atproto.space.putRecord") {
			const key = `${body.collection}/${body.rkey}`;
			records.set(key, { rkey: body.rkey, value: body.record });
			return json({ ok: true });
		}
		if (method === "com.atproto.space.deleteRecord") {
			records.delete(`${body.collection}/${body.rkey}`);
			return json({ ok: true });
		}
		if (method === "com.atproto.space.getRecord") {
			const rec = records.get(`${url.searchParams.get("collection")}/${url.searchParams.get("rkey")}`);
			return rec ? json({ ...rec }) : new Response("{}", { status: 200 });
		}
		if (method === "com.atproto.space.listRecords") {
			return json({ records: [...records.values()] });
		}
		return new Response("unknown", { status: 404 });
	};
	return {
		transport,
		get count() {
			return calls;
		},
		get all() {
			return [...records.values()];
		},
	};
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

function makeStore(transport: FetchLike) {
	return makeAtprotoStore({
		serviceUrl: "https://pds.test",
		did: "did:plc:test123",
		getToken: () => "fake-token",
		fetchImpl: transport,
	});
}

describe("atproto space adapter", () => {
	test("put writes a record via putRecord and returns the item", async () => {
		const t = fakeTransport();
		const store = makeStore(t.transport);
		const item = await Effect.runPromise(
			store.put({ text: "hello space", source: "typed" }),
		);
		expect(item.text).toBe("hello space");
		expect(t.all).toHaveLength(1);
		expect(t.all[0]!.value.text).toBe("hello space");
	});

	test("list maps records back to items with filters", async () => {
		const t = fakeTransport();
		const store = makeStore(t.transport);
		await Effect.runPromise(store.put({ text: "alpha note", source: "typed" }));
		await Effect.runPromise(store.put({ text: "beta todo", source: "typed", kind: "todo" }));

		const all = await Effect.runPromise(store.list());
		expect(all).toHaveLength(2);

		const todos = await Effect.runPromise(store.list({ kind: "todo" }));
		expect(todos.map((i) => i.text)).toEqual(["beta todo"]);

		const filtered = await Effect.runPromise(store.list({ query: "alpha" }));
		expect(filtered.map((i) => i.text)).toEqual(["alpha note"]);
	});

	test("get returns a single record", async () => {
		const t = fakeTransport();
		const store = makeStore(t.transport);
		const item = await Effect.runPromise(store.put({ text: "find me", source: "selection" }));
		const got = await Effect.runPromise(store.get(item.id));
		expect(got?.text).toBe("find me");
	});

	test("remove deletes the record", async () => {
		const t = fakeTransport();
		const store = makeStore(t.transport);
		const item = await Effect.runPromise(store.put({ text: "bye", source: "typed" }));
		await Effect.runPromise(store.remove(item.id));
		expect(await Effect.runPromise(store.list())).toHaveLength(0);
	});

	test("offline write queues and drains on next success", async () => {
		let failing = true;
		const base = fakeTransport();
		const flaky = async (input: string | URL, init?: RequestInit): Promise<Response> => {
			if (failing) throw new Error("offline");
			return base.transport(input, init);
		};
		const store = makeStore(flaky);

		const offlinePut = store.put({ text: "queued", source: "typed" }).pipe(
			Effect.catchAll(() => Effect.succeed(null)),
		);
		await Effect.runPromise(offlinePut);

		failing = false;
		// next successful operation drains the outbox
		await Effect.runPromise(store.put({ text: "online", source: "typed" }));
		const texts = base.all.map((r) => r.value.text as string).sort();
		expect(texts).toEqual(["online", "queued"]);
	});

	test("unauthenticated calls fail cleanly", async () => {
		const t = fakeTransport();
		const store = makeAtprotoStore({
			serviceUrl: "https://pds.test",
			did: "did:plc:x",
			getToken: () => undefined,
			fetchImpl: t.transport,
		});
		const result = await Effect.runPromise(
			store.list().pipe(Effect.either),
		);
		expect(result._tag).toBe("Left");
	});
});
