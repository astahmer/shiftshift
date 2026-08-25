/**
 * First-URL extraction for cmd+click-to-open in the overlay list.
 * Pure string logic so the trust boundary (webview → main) stays testable:
 * main re-validates the scheme before handing the URL to the OS.
 */

const URL_PATTERN = /https?:\/\/[^\s<>"`]+/i;

/**
 * First http(s) URL in `text`, or null. Trailing sentence punctuation is
 * trimmed; balanced brackets inside the URL (e.g. Wikipedia paths) survive.
 */
export function extractFirstUrl(text: string): string | null {
	const raw = text.match(URL_PATTERN)?.[0];
	if (!raw) return null;
	let url = raw.replace(/[.,;:!?'"…]+$/, "");
	// trim closing brackets that have no matching opener INSIDE the url
	const unbalanced = (open: string, close: string): boolean =>
		(url.split(open).length - 1) < (url.split(close).length - 1);
	while (url.endsWith(")") && unbalanced("(", ")")) url = url.slice(0, -1);
	while (url.endsWith("]") && unbalanced("[", "]")) url = url.slice(0, -1);
	while (url.endsWith("}") && unbalanced("{", "}")) url = url.slice(0, -1);
	return url.length > 0 ? url : null;
}

/** Strict gate for the main-process side: only web URLs reach the OS. */
export function isWebUrl(url: string): boolean {
	return /^https?:\/\/\S+$/i.test(url);
}

/** Display-safe split of `text` around its first URL, capped at `max` chars
 *  total (ellipsis included). Null url = plain clipped text. Pure display:
 *  callers render the parts as separate spans, the raw text is untouched. */
export interface RichUrlParts {
	before: string;
	url: string | null;
	after: string;
}

export function splitOnFirstUrl(text: string, max = 90): RichUrlParts {
	const oneLine = text.replace(/\s+/g, " ").trim();
	const url = extractFirstUrl(oneLine);
	if (!url || url.length >= max - 1) {
		return {
			before: oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine,
			url: null,
			after: "",
		};
	}
	const idx = oneLine.indexOf(url);
	const after = oneLine.slice(idx + url.length);
	// budget for before+after; keep the head of `before` (sentence start
	// carries the context) and the head of `after`
	const remain = max - 1 - url.length;
	const beforeCap = Math.min(idx, Math.ceil(remain * 0.6));
	const afterCap = Math.max(0, remain - beforeCap);
	const before =
		idx > beforeCap ? `…${oneLine.slice(idx - beforeCap + 1, idx)}` : oneLine.slice(0, idx);
	return {
		before,
		url,
		after:
			after.length > afterCap ? `${after.slice(0, Math.max(0, afterCap - 1))}…` : after,
	};
}

/** Hostname of `url` for the domain chip; www. stripped, raw url on parse
 *  failure (never empty — the chip must stay visible). */
export function hostnameOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "") || url;
	} catch {
		return url;
	}
}
