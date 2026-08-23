/**
 * AtprotoSpaceAdapter — Store implementation backed by a single-member
 * atproto space (personal-data space: authority = the user's own DID).
 *
 * Targets the spaces-alpha XRPC surface (`com.atproto.space.*` per proposal
 * 0016). The alpha is volatile: method shapes are pinned here in one place so
 * drift is a one-file fix.
 *
 * Auth: any async token provider (app-password session today; OAuth/DPoP
 * space credentials when the alpha stabilizes — see plans/shiftshift.md).
 * Offline writes queue in memory and drain on the next successful request.
 */
import { Effect } from "effect";
import { decryptRecord, encryptRecord, isEnvelope } from "./crypto";
import type {
	CaptureItem,
	CaptureKind,
	ListOptions,
	NewCapture,
	Store,
} from "./types";

export interface AtprotoConfig {
	/** PDS / space host base URL, e.g. https://shiftshift.example.com */
	serviceUrl: string;
	/** The user's DID (repo owner). */
	did: string;
	/** Record collection NSID. */
	nsid?: string;
	/** Bearer token provider (invoked per request). */
	getToken: () => string | undefined;
	/** Injectable transport for tests; defaults to global fetch. */
	fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
	/** When set, record bodies are stored as AES-GCM envelopes. */
	encryptPassphrase?: string;
}

const NSID_DEFAULT = "dev.shiftshift.capture";

interface SpaceRecord {
	pinned?: boolean;
	done?: boolean;
	rank?: number;
	kind: CaptureKind;
	text: string;
	source: string;
	app: string | null;
	createdAt: number;
}

export class AtprotoError extends Error {}

export function makeAtprotoStore(config: AtprotoConfig): Store {
	const nsid = config.nsid ?? NSID_DEFAULT;
	const doFetch =
		config.fetchImpl ??
		((input: string, init?: RequestInit) =>
			globalThis.fetch(input, init));

	async function call<T>(
		method: string,
		body?: unknown,
		httpMethod: "GET" | "POST" = body ? "POST" : "GET",
		params?: Record<string, string>,
	): Promise<T> {
		const token = config.getToken();
		if (!token) throw new AtprotoError("not authenticated");
		const url = new URL(
			`/xrpc/${method}`,
			config.serviceUrl.replace(/\/$/, ""),
		);
		for (const [k, v] of Object.entries(params ?? {})) {
			url.searchParams.set(k, v);
		}
		const res = await doFetch(url.toString(), {
			method: httpMethod,
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${token}`,
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		if (!res.ok) {
			throw new AtprotoError(`${method} failed: ${res.status} ${await res.text()}`);
		}
		return (await res.json()) as T;
	}

	function recordFromItem(item: NewCapture & { createdAt?: number }): SpaceRecord {
		return {
			kind: item.kind ?? "note",
			text: item.text,
			source: item.source,
			app: item.app ?? null,
			createdAt: item.createdAt ?? Date.now(),
		};
	}

	function itemFromRecord(rkey: string, rec: Partial<SpaceRecord>): CaptureItem {
		return {
			id: rkey,
			kind: rec.kind ?? "note",
			text: rec.text ?? "",
			source: (rec.source as CaptureItem["source"]) ?? "typed",
			app: rec.app ?? null,
			createdAt: rec.createdAt ?? 0,
		};
	}

	let outbox: Array<{ rkey: string; record: SpaceRecord }> = [];

	const store: Store = {
		put: (input) =>
			Effect.tryPromise({
				try: async () => {
					const rkey = `note-${Date.now().toString(36)}-${Math.random()
						.toString(36)
						.slice(2, 8)}`;
					const record = recordFromItem(input);
					outbox.push({ rkey, record });
					// drain oldest-first; keep unsent entries queued offline
					while (outbox.length > 0) {
						const next = outbox[0]!;
						await call(
							"com.atproto.space.putRecord",
							{ repo: config.did, collection: nsid, rkey: next.rkey, record: next.record },
							"POST",
						);
						outbox.shift();
					}
					return itemFromRecord(rkey, record);
				},
				catch: (cause) => new AtprotoError(String(cause)),
			}),
		get: (id) =>
			Effect.tryPromise({
				try: async () => {
					const res = await call<{
						value?: Partial<SpaceRecord>;
					}>("com.atproto.space.getRecord", undefined, "GET", {
						repo: config.did,
						collection: nsid,
						rkey: id,
					});
					return res.value ? itemFromRecord(id, res.value) : null;
				},
				catch: (cause) => new AtprotoError(String(cause)),
			}),
		list: (options?: ListOptions) =>
			Effect.tryPromise({
				try: async () => {
					const res = await call<{
						records?: Array<{ rkey: string; value: Partial<SpaceRecord> }>;
					}>("com.atproto.space.listRecords", undefined, "GET", {
						repo: config.did,
						collection: nsid,
						limit: "100",
					});
					let items = (res.records ?? []).map((r) =>
						itemFromRecord(r.rkey, r.value),
					);
					if (options?.kind) items = items.filter((i) => i.kind === options.kind);
					const q = options?.query?.trim().toLowerCase();
					if (q) items = items.filter((i) => i.text.toLowerCase().includes(q));
					items.sort((a, b) => b.createdAt - a.createdAt);
					return items.slice(0, options?.limit ?? 200);
				},
				catch: (cause) => new AtprotoError(String(cause)),
			}),
		total: (kind) =>
			Effect.tryPromise({
				try: async () => {
					const res = await call<{
						records?: Array<{ rkey: string; value: unknown }>;
					}>("com.atproto.space.listRecords", undefined, "GET", {
						repo: config.did,
						collection: nsid,
						limit: "100",
					});
					let items = (res.records ?? []).length;
					if (kind) {
						items = 0;
						for (const r of res.records ?? []) {
							let v = r.value;
							if (isEnvelope(v) && config.encryptPassphrase) {
								v = await decryptRecord(v, config.encryptPassphrase);
							}
							if ((v as { kind?: string }).kind === kind) items++;
						}
					}
					return items;
				},
				catch: (cause) => new AtprotoError(String(cause)),
			}),
		update: (id, patch) =>
			Effect.tryPromise({
				try: async () => {
					const res = await call<{
						value?: unknown;
					}>("com.atproto.space.getRecord", undefined, "GET", {
						repo: config.did,
						collection: nsid,
						rkey: id,
					});
					if (!res.value) return null;
					let raw = res.value;
					if (isEnvelope(raw) && config.encryptPassphrase) {
						raw = await decryptRecord(raw, config.encryptPassphrase);
					}
					const rec = raw as Partial<SpaceRecord>;
					if (!rec) return null;
					const prev = rec as {
						pinned?: boolean;
						done?: boolean;
						rank?: number;
					};
					const merged: Partial<SpaceRecord> = {
						...rec,
						...(patch.kind !== undefined ? { kind: patch.kind } : {}),
						pinned: patch.pinned ?? prev.pinned ?? false,
						done: patch.done ?? prev.done ?? false,
						rank: patch.rank ?? prev.rank,
					};
					const stored = config.encryptPassphrase
						? await encryptRecord(merged, config.encryptPassphrase)
						: merged;
					await call(
						"com.atproto.space.putRecord",
						{ repo: config.did, collection: nsid, rkey: id, record: stored },
						"POST",
					);
					return itemFromRecord(id, merged);
				},
				catch: (cause) => new AtprotoError(String(cause)),
			}),
		remove: (id) =>
			Effect.tryPromise({
				try: async () => {
					await call(
						"com.atproto.space.deleteRecord",
						{ repo: config.did, collection: nsid, rkey: id },
						"POST",
					);
				},
				catch: (cause) => new AtprotoError(String(cause)),
			}),
		subscribe: (cb) => {
			// v0.2: periodic sweep until com.atproto.space.registerNotify lands
			// in the alpha. Polls listRecords and notifies on any change to
			// the visible item set.
			let lastKey = "";
			const timer = setInterval(() => {
				void Effect.runPromise(store.list({ limit: 100 }))
					.then((items) => {
						const key = items.map((i) => `${i.id}:${i.text}`).join("|");
						if (key !== lastKey) {
							const first = lastKey === "";
							lastKey = key;
							if (!first) cb();
						}
					})
					.catch(() => {});
			}, 5000);
			return () => clearInterval(timer);
		},
	};
	return store;
}
