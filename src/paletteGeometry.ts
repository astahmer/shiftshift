/**
 * Palette window geometry — pure math so tests can pin the sizing contract.
 * The window hugs its content: input + up-to-N visible rows + footer.
 */

export const FULL_W = 620;
export const ROW_H = 40;
export const ROW_GAP = 2;
export const MAX_VISIBLE_ROWS = 5;
export const FLASH_H = 64;

// Fixed chrome heights (px): container padding, input field, footer line.
export const PAD = 10;
const GAP = 8;
const INPUT_H = 56;
const FOOTER_H = 28;


/** Height of the scroll list for `rows` visible rows. */
export function listHeight(rows: number): number {
	return Math.max(0, rows) * (ROW_H + ROW_GAP);
}

/** Total overlay height for `rows` visible list rows. */
export function paletteHeight(rows: number): number {
	const visible = Math.min(Math.max(Math.floor(rows), 0), MAX_VISIBLE_ROWS);
	const list = visible > 0 ? listHeight(visible) - ROW_GAP : 0;
	return PAD * 2 + INPUT_H + GAP + list + GAP + FOOTER_H;
}
