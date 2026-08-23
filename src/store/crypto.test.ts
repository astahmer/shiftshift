import { describe, expect, test } from "bun:test";
import { decryptRecord, encryptRecord, isEnvelope } from "./crypto";

const PASS = "correct horse battery staple";

describe("record encryption", () => {
	test("roundtrip preserves the record", async () => {
		const record = { kind: "note", text: "secret stuff", createdAt: 123 };
		const env = await encryptRecord(record, PASS);
		expect(isEnvelope(env)).toBe(true);
		const out = await decryptRecord<typeof record>(env, PASS);
		expect(out).toEqual(record);
	});

	test("wrong passphrase fails to decrypt", async () => {
		const env = await encryptRecord({ a: 1 }, PASS);
		await expect(decryptRecord(env, "wrong")).rejects.toThrow();
	});

	test("envelopes are distinguishable from plaintext records", () => {
		expect(isEnvelope({ kind: "note" })).toBe(false);
		expect(isEnvelope({ es: 1, iv: "x", salt: "y", data: "z" })).toBe(true);
	});

	test("same record encrypts to different ciphertext (random iv/salt)", async () => {
		const a = await encryptRecord({ t: "x" }, PASS);
		const b = await encryptRecord({ t: "x" }, PASS);
		expect(a.data).not.toBe(b.data);
	});
});
