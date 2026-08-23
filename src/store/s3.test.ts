import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { makeS3Store } from "./s3";

/** Minimal S3 server: keyed object store + ListObjectsV2 XML. */
function fakeS3() {
	const objects = new Map<string, string>();
	const transport = (async (input: string | URL, init?: RequestInit) => {
		const u = new URL(input.toString());
		const key = decodeURIComponent(u.pathname).replace(/^\//, "");
		if (u.searchParams.get("list-type") === "2") {
			const xml = [...objects.keys()]
				.map((k) => `<Contents><Key>${k}</Key></Contents>`)
				.join("");
			return new Response(
				`<ListBucketResult>${xml}</ListBucketResult>`,
				{ status: 200 },
			);
		}
		const method = init?.method ?? "GET";
		if (method === "PUT") {
			objects.set(key, init?.body as string);
			return new Response("", { status: 200 });
		}
		if (method === "DELETE") {
			objects.delete(key);
			return new Response("", { status: 204 });
		}
		const body = objects.get(key);
		if (body === undefined) return new Response("", { status: 404 });
		return new Response(body, { status: 200 });
	}) as unknown as typeof globalThis.fetch;
	return transport;
}

function makeStore(t: typeof globalThis.fetch) {
	return makeS3Store({
		endpoint: "https://test.r2.cloudflarestorage.com",
		bucket: "bucket",
		region: "auto",
		accessKeyId: "k",
		secretAccessKey: "s",
		fetchImpl: t,
	});
}

describe("s3 adapter", () => {
	test("put → list → get roundtrip", async () => {
		const store = makeStore(fakeS3());
		const item = await Effect.runPromise(
			store.put({ text: "hello bucket", source: "typed" }),
		);
		expect(item.text).toBe("hello bucket");

		const rows = await Effect.runPromise(store.list());
		expect(rows.map((r) => r.text)).toEqual(["hello bucket"]);

		const got = await Effect.runPromise(store.get(item.id));
		expect(got?.text).toBe("hello bucket");
	});

	test("kind filter + remove", async () => {
		const store = makeStore(fakeS3());
		await Effect.runPromise(store.put({ text: "n", source: "typed" }));
		await Effect.runPromise(store.put({ text: "t", source: "typed", kind: "todo" }));
		const gone = await Effect.runPromise(
			store.put({ text: "gone", source: "typed" }),
		);
		await Effect.runPromise(store.remove(gone.id));

		const todos = await Effect.runPromise(store.list({ kind: "todo" }));
		expect(todos.map((i) => i.text)).toEqual(["t"]);
		const all = await Effect.runPromise(store.list());
		expect(all).toHaveLength(2);
	});
});
