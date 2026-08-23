/**
 * Payload encryption for remote adapters (atproto / s3).
 *
 * Records are stored as opaque envelopes: `{ es: 1, iv, salt, data }` where
 * `data` is AES-256-GCM ciphertext (base64) of the JSON record. The key is
 * derived from a passphrase with PBKDF2-SHA256 (100k iterations). Envelopes
 * are self-describing so plaintext records written before encryption was
 * enabled still decrypt/read fine.
 */
const ITERATIONS = 100_000;

function b64(bytes: ArrayBuffer): string {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function unb64(s: string): Uint8Array {
	return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

// deriveBits → importKey (cottontail's subtle.deriveKey usability flags
// are unreliable; raw bits work everywhere)
async function deriveKey(
	passphrase: string,
	salt: Uint8Array,
): Promise<CryptoKey> {
	const material = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(passphrase),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: "PBKDF2", salt: salt as BufferSource, iterations: ITERATIONS, hash: "SHA-256" },
		material,
		256,
	);
	return crypto.subtle.importKey("raw", bits, { name: "AES-GCM" }, false, [
		"encrypt",
		"decrypt",
	]);
}

export interface Envelope {
	es: 1;
	iv: string;
	salt: string;
	data: string;
}

export function isEnvelope(value: unknown): value is Envelope {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as { es?: number }).es === 1
	);
}

export async function encryptRecord(
	record: unknown,
	passphrase: string,
): Promise<Envelope> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const key = await deriveKey(passphrase, salt);
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv: iv as BufferSource },
		key,
		new TextEncoder().encode(JSON.stringify(record)),
	);
	return { es: 1, iv: b64(iv.buffer as ArrayBuffer), salt: b64(salt.buffer as ArrayBuffer), data: b64(data) };
}

export async function decryptRecord<T>(
	envelope: Envelope,
	passphrase: string,
): Promise<T> {
	const key = await deriveKey(passphrase, unb64(envelope.salt));
	const plain = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: unb64(envelope.iv) as BufferSource },
		key,
		unb64(envelope.data) as BufferSource,
	);
	return JSON.parse(new TextDecoder().decode(plain)) as T;
}
