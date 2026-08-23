/**
 * Fractional ranking for manual reordering.
 *
 * Effective position = item.rank ?? createdAt/1000 — so untouched items live
 * on their natural chronological timeline and manually moved items get
 * interpolated between their neighbors. No global renumbering needed.
 */
import type { CaptureItem } from "./types";

export type Direction = "up" | "down";

export function effectiveRank(item: {
	rank?: number;
	createdAt: number;
}): number {
	return item.rank !== undefined && item.rank > 0
		? item.rank
		: item.createdAt / 1000;
}

/**
 * Compute the rank for `items[index]` when moved one slot `direction`.
 * Returns null at the edges or when a neighbor can't provide a bound.
 * `items` must be in current display order (best first).
 */
export function computeMoveRank(
	items: Array<Pick<CaptureItem, "id"> & { rank?: number; createdAt: number }>,
	index: number,
	direction: Direction,
): number | null {
	// Landing slot when moving `index` by one: between target and its next
	// neighbor toward the origin.
	const target = index + (direction === "up" ? -1 : 1);
	if (target < 0 || target >= items.length) return null;

	const eff = (i: number): number =>
		effectiveRank(items[i] ?? { rank: 0, createdAt: 0 });

	let above: number;
	let below: number;
	if (direction === "up") {
		above = target > 0 ? eff(target - 1) : Number.MAX_SAFE_INTEGER;
		below = eff(target);
	} else {
		above = eff(target);
		below =
			target + 1 < items.length
				? eff(target + 1)
				: Number.MIN_SAFE_INTEGER;
	}

	const hi = Math.max(above, below);
	const lo = Math.min(above, below);
	if (hi - lo < 1e-6) return null; // precision exhausted
	return (hi + lo) / 2;
}
