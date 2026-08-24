/**
 * S3Adapter — Store implementation over any S3-compatible bucket
 * (AWS S3, Cloudflare R2, MinIO, Backblaze B2, …) using aws4fetch for
 * SigV4. One JSON object per capture, keyed `<prefix>/<id>.json`.
 *
 * This is the "sync to my own bucket" backend: dead simple, works with
 * storage you already pay for, and the object-per-record shape means LWW
 * merge by id (TID-style sortable keys) stays trivial.
 */
import { AwsClient } from "aws4fetch";
import { Effect } from "effect";
import { decryptRecord, encryptRecord, isEnvelope } from "./crypto";
import type {
	CaptureItem,
	CaptureKind,
	ListOptions,
	NewCapture,
	Store,
} from "./types";

export interface S3Config {
	endpoint: string; // e.g. https://<account>.r2.cloudflarestorage.com or https://s3.amazonaws.com
	bucket: string;
	region: string; // "auto" for R2
	accessKeyId: string;
	secretAccessKey: string;
	prefix?: string; // defaults to "shiftshift/"
	/** When set, record bodies are stored as AES-GCM envelopes. */
	encryptPassphrase?: string;
	fetchImpl?: typeof globalThis.fetch;
}

const NSID_DEFAULT = "shiftshift";

interface S3Record extends Omit<CaptureItem, "id"> {}

export class S3Error extends Error {}

export function makeS3Store(config: S3Config): Store {
	const prefix = config.prefix ?? `${NSID_DEFAULT}/`;
	// Production transport: aws4fetch signs every request (SigV4) so this
	// works against R2/MinIO/B2 as well as AWS. Tests inject a plain fetch.
	const signedClient = new AwsClient({
		accessKeyId: config.accessKeyId,
		secretAccessKey: config.secretAccessKey,
		region: config.region,
		service: "s3",
	});
	const doFetch: (input: string, init?: RequestInit) => Promise<Response> =
		config.fetchImpl ?? ((input, init) => signedClient.fetch(input, init));
	const base = config.endpoint.replace(/\/$/, "");

	function url(key: string): string {
		return `${base}/${config.bucket}/${prefix}${key}`;
	}

	async function maybeEncrypt(rec: S3Record): Promise<unknown> {
		return config.encryptPassphrase
			? encryptRecord(rec, config.encryptPassphrase)
			: rec;
	}

	async function maybeDecrypt(value: unknown): Promise<S3Record | null> {
		if (isEnvelope(value)) {
			if (!config.encryptPassphrase) return null; // can't decrypt → skip
			try {
				return await decryptRecord<S3Record>(value, config.encryptPassphrase);
			} catch {
				return null;
			}
		}
		return value as S3Record;
	}

	async function putObject(key: string, body: unknown): Promise<void> {
		const res = await doFetch(url(key), {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		if (!res.ok) throw new S3Error(`put ${key}: ${res.status}`);
	}

	async function getObject<T>(key: string): Promise<T | null> {
		const res = await doFetch(url(key), { method: "GET" });
		if (res.status === 404) return null;
		if (!res.ok) throw new S3Error(`get ${key}: ${res.status}`);
		return (await res.json()) as T;
	}

	return {
		put: (input: NewCapture) =>
			Effect.tryPromise({
				try: async () => {
					const id = `note-${Date.now().toString(36)}-${Math.random()
						.toString(36)
						.slice(2, 8)}`;
					const record: S3Record = {
						kind: input.kind ?? "note",
						text: input.text,
						source: input.source,
						app: input.app ?? null,
						createdAt: input.createdAt ?? Date.now(),
					};
					await putObject(`${id}.json`, await maybeEncrypt(record));
					return { id, ...record } satisfies CaptureItem;
				},
				catch: (cause) => new S3Error(String(cause)),
			}),
		get: (id) =>
			Effect.tryPromise({
				try: async () => {
					const raw = await getObject<unknown>(`${id}.json`);
					if (raw === null) return null;
					const rec = await maybeDecrypt(raw);
					return rec ? { id, ...rec } : null;
				},
				catch: (cause) => new S3Error(String(cause)),
			}),
		list: (options?: ListOptions) =>
			Effect.tryPromise({
				try: async () => {
					const u = new URL(url(""));
					u.searchParams.set("list-type", "2");
					u.searchParams.set("max-keys", "1000");
					const res = await doFetch(u.toString(), { method: "GET" });
					if (!res.ok) throw new S3Error(`list: ${res.status}`);
					const xml = await res.text();
					const ids = [...xml.matchAll(/<Key>[^<]*?([A-Za-z0-9-]+\.json)<\/Key>/g)].map(
						(m) => m[1]!.replace(/\.json$/, ""),
					);
					let items: CaptureItem[] = [];
					for (const id of ids) {
						const raw = await getObject<unknown>(`${id}.json`);
						if (raw === null) continue;
						const rec = await maybeDecrypt(raw);
						if (rec) items.push({ id, ...rec });
					}
					if (options?.kind) {
						items = items.filter((i) => i.kind === (options.kind as CaptureKind));
					}
					const q = options?.query?.trim().toLowerCase();
					if (q) items = items.filter((i) => i.text.toLowerCase().includes(q));
					items.sort((a, b) => b.createdAt - a.createdAt);
					return items.slice(0, options?.limit ?? 200);
				},
				catch: (cause) => new S3Error(String(cause)),
			}),
		total: (kind) =>
			Effect.tryPromise({
				try: async () => {
					const u = new URL(url(""));
					u.searchParams.set("list-type", "2");
					u.searchParams.set("max-keys", "1000");
					const res = await doFetch(u.toString(), { method: "GET" });
					if (!res.ok) throw new S3Error(`list: ${res.status}`);
					const xml = await res.text();
					const ids = [
						...xml.matchAll(/<Key>[^<]*?([A-Za-z0-9-]+\.json)<\/Key>/g),
					].map((m) => m[1]!.replace(/\.json$/, ""));
					if (!kind) return ids.length;
					let n = 0;
					for (const id of ids) {
						const raw = await getObject<unknown>(`${id}.json`);
						if (raw === null) continue;
						const rec = await maybeDecrypt(raw);
						if (rec && rec.kind === kind) n++;
					}
					return n;
				},
				catch: (cause) => new S3Error(String(cause)),
			}),
		update: (id, patch) =>
			Effect.tryPromise({
				try: async () => {
					const raw = await getObject<unknown>(`${id}.json`);
					if (raw === null) return null;
					const rec = (await maybeDecrypt(raw)) ?? ({} as S3Record);
					const merged: S3Record = {
						...rec,
						...(patch.kind !== undefined ? { kind: patch.kind } : {}),
						pinned: patch.pinned ?? rec.pinned ?? false,
						done: patch.done ?? rec.done ?? false,
						rank: patch.rank ?? rec.rank,
					};
					await putObject(`${id}.json`, merged);
					return { id, ...merged };
				},
				catch: (cause) => new S3Error(String(cause)),
			}),
		remove: (id) =>
			Effect.tryPromise({
				try: async () => {
					const res = await doFetch(url(`${id}.json`), { method: "DELETE" });
					if (!res.ok && res.status !== 404) {
						throw new S3Error(`delete ${id}: ${res.status}`);
					}
				},
				catch: (cause) => new S3Error(String(cause)),
			}),
		subscribe: () => {
			// polling sweep could reuse the atproto pattern; not needed yet
			return () => {};
		},
	};
}
