/**
 * Frontmost application detection (macOS) — gives selection captures their
 * source ("Safari", "Code", …). Uses System Events via osascript, which
 * requires the same Accessibility permission as the Cmd+C grab itself.
 *
 * Result is cached briefly; the frontmost app rarely changes faster than a
 * second and osascript spawn latency (~100-200ms) makes caching worthwhile.
 */
import { Effect } from "effect";

export interface FrontApp {
	name: string;
	bundleId: string;
}

let cache: { at: number; app: FrontApp | null } = { at: 0, app: null };
const CACHE_MS = 1000;

/**
 * Synchronous frontmost bundle-id probe via LaunchServices (`lsappinfo`,
 * ~80ms total). Immune to the intermittent System Events garbage answers
 * that plague getFrontApp(). Used to record the focus donor at palette
 * open time, where blocking briefly is acceptable.
 */
export function getFrontBundleIdSync(): string | null {
	try {
		const asn = Bun.spawnSync(["lsappinfo", "front"])
			.stdout.toString()
			.trim();
		if (!asn.startsWith("ASN:")) return null;
		const res = Bun.spawnSync([
			"lsappinfo",
			"info",
			"-only",
			"bundleid",
			asn,
		]);
		const m = res.stdout
			.toString()
			.match(/"CFBundleIdentifier"="([^"]+)"/);
		return m?.[1] ?? null;
	} catch {
		return null;
	}
}

export function getFrontApp(): Effect.Effect<FrontApp | null, never> {
	return Effect.promise(async () => {
		if (Date.now() - cache.at < CACHE_MS) return cache.app;
		try {
			const res = Bun.spawnSync(
				[
					"osascript",
					"-e",
					'tell application "System Events" to get {name, bundle identifier} of first application process whose frontmost is true',
				],
				{ timeout: 2000 },
			);
			const out = res.stdout.toString().trim();
			// osascript list format: `Safari, com.apple.Safari`
			const commaIdx = out.indexOf(", ");
			if (res.exitCode === 0 && commaIdx > 0) {
				const app = {
					name: out.slice(0, commaIdx),
					bundleId: out.slice(commaIdx + 2),
				};
				cache = { at: Date.now(), app };
			} else {
				// Do NOT cache failures: System Events intermittently answers
				// with garbage (e.g. "loginwindow") — poisoning the cache made
				// callers see null long after the transient blip passed.
				cache = { at: 0, app: null };
			}
		} catch {
			cache = { at: 0, app: null };
		}
		return cache.app;
	});
}
