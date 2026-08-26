/**
 * Row-title glyph for a capture's kind. Pure so the overlay's leading-glyph
 * contract is unit-testable without a DOM.
 *
 * Precedence: pin > done-todo > kind > nothing (plain notes stay clean —
 * 📝 on every row read as noise in screenshots; the default IS note).
 */

/** Leading title glyph, always followed by a single space when non-empty. */
export function kindGlyph(opts: {
	pinned?: boolean;
	done?: boolean;
	kind?: string;
}): string {
	if (opts.pinned) return "📌 ";
	if (opts.kind === "todo") return opts.done ? "✓ " : "☐ ";
	if (opts.kind === "clipboard") return "⎘ ";
	return "";
}
