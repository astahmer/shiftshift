/**
 * Atproto-compatible TID (timestamp identifier) generation.
 *
 * Layout (per atproto repo spec): 64-bit unsigned int
 *   - bit 63: always 0
 *   - bits 62..12: microseconds since unix epoch (52 bits, enough until 2133)
 *   - bits 11..0: clock identifier (randomized per process)
 *
 * String encoding: 13 chars of base32-sortable ("234567abcdefghijklmnopqrstuvwxyz"),
 * most-significant group first — lexicographic order equals chronological order,
 * which is exactly what we want for record keys and LWW conflict resolution.
 */

const B32_SORTABLE = "234567abcdefghijklmnopqrstuvwxyz";

let lastMicros = 0n;
let seq = 0;

/** Random 12-bit clock id, regenerated per process. */
const CLOCK_ID_NUM = Math.floor(Math.random() * 4096);

export function encodeTID(u64: bigint): string {
	let rest = u64;
	let out = "";
	for (let i = 0; i < 13; i++) {
		out = B32_SORTABLE[Number(rest & 0x1fn)] + out;
		rest >>= 5n;
	}
	return out;
}

export function decodeTID(tid: string): bigint {
	let u64 = 0n;
	for (const ch of tid) {
		const idx = B32_SORTABLE.indexOf(ch);
		if (idx < 0) throw new Error(`invalid TID character: ${ch}`);
		u64 = (u64 << 5n) | BigInt(idx);
	}
	return u64;
}

/**
 * Generate a fresh, monotonically increasing TID string.
 * Guarantees strictly increasing values even for rapid successive calls
 * (bumps micros and increments the low bits if needed).
 */
export function newTID(nowMicros: number = Date.now() * 1000): string {
	const now = BigInt(Math.floor(nowMicros));
	// Monotonic guarantee: never emit the same or lower 64-bit value twice.
	// We keep a single increasing sequence number over (micros, low-bits).
	if (now > lastMicros) {
		lastMicros = now;
		seq = 0;
	}
	// Advance through the 12 low bits; overflow bumps the microsecond.
	let low = CLOCK_ID_NUM + seq;
	let micros = lastMicros;
	while (low >= 4096) {
		low -= 4096;
		micros += 1n;
	}
	seq += 1;
	lastMicros = micros;
	return encodeTID((micros << 12n) | BigInt(low));
}

/** Extract the unix-epoch microseconds a TID encodes. */
export function tidToMillis(tid: string): number {
	const micros = decodeTID(tid) >> 12n;
	return Number(micros / 1000n);
}
