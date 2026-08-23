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
				cache = {
					at: Date.now(),
					app: {
						name: out.slice(0, commaIdx),
						bundleId: out.slice(commaIdx + 2),
					},
				};
			} else {
				cache = { at: Date.now(), app: null };
			}
		} catch {
			cache = { at: Date.now(), app: null };
		}
		return cache.app;
	});
}
