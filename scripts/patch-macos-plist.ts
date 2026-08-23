/**
 * Patch generated Electrobun .app bundles on macOS:
 *  - NSHighResolutionCapable=true — without it macOS runs the window at 1x
 *    and upscales on Retina (everything looks blurry).
 *  - Sign with a stable identity ('shiftshift-codesign', see
 *    make-codesign-cert.sh) so TCC grants (Accessibility) survive rebuilds.
 *
 * hutch regenerates Info.plist on every (re)build and exposes no config for
 * extra keys, so run this with --watch alongside `hutch electrobun dev`
 * (`hutch start` does both). Re-codesigns after patching.
 */
import { readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

const BUILD_DIR = join(import.meta.dir, "..", "build");
const PLISTBUDGET = "/usr/libexec/PlistBuddy";

function findApps(dir: string, depth = 0): string[] {
	if (depth > 4 || !existsSync(dir)) return [];
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name.endsWith(".app")) out.push(full);
			else out.push(...findApps(full, depth + 1));
		}
	}
	return out;
}

function codesignIdentity(): string {
	if (process.env.SHIFTSHIFT_SIGN_IDENTITY) {
		return process.env.SHIFTSHIFT_SIGN_IDENTITY;
	}
	const res = Bun.spawnSync([
		"security",
		"find-identity",
		"-v",
		"-p",
		"codesigning",
	]);
	const line = res.stdout
		.toString()
		.split("\n")
		.find((l) => l.includes('"shiftshift-codesign"'));
	return line ? "shiftshift-codesign" : "-"; // fall back to ad-hoc
}

function patchApp(appPath: string): boolean {
	const plist = join(appPath, "Contents", "Info.plist");
	if (!existsSync(plist)) return false;
	// Cottontail probes/creates a scratch dir inside Contents/MacOS at
	// runtime, which invalidates the code seal. Remove it before signing;
	// codesign rejects out-of-bundle symlinks, so we re-clean per build.
	const scratch = join(appPath, "Contents", "MacOS", ".cottontail-tmp");
	Bun.spawnSync(["rm", "-rf", scratch]);
	let changed = false;
	const has = (() => {
		try {
			const p = Bun.spawnSync([PLISTBUDGET, "-c", "Print :NSHighResolutionCapable", plist]);
			return p.exitCode === 0;
		} catch {
			return false;
		}
	})();
	if (!has) {
		const res = Bun.spawnSync(
			[PLISTBUDGET, "-c", "Add :NSHighResolutionCapable bool true", plist],
		);
		if (res.exitCode !== 0) {
			console.error(`[patch-plist] failed on ${plist}: ${res.stderr}`);
			return false;
		}
		changed = true;
		console.log(`[patch-plist] NSHighResolutionCapable=true → ${appPath}`);
	}

	// register the shiftshift:// URL scheme (external capture hook)
	const hasScheme = (() => {
		const p = Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Print :CFBundleURLTypes",
			plist,
		]);
		return p.exitCode === 0;
	})();
	if (!hasScheme) {
		Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Add :CFBundleURLTypes array",
			plist,
		]);
		Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Add :CFBundleURLTypes:0 dict",
			plist,
		]);
		Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Add :CFBundleURLTypes:0:CFBundleURLName string dev.shiftshift.app",
			plist,
		]);
		Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Add :CFBundleURLTypes:0:CFBundleURLSchemes array",
			plist,
		]);
		Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string shiftshift",
			plist,
		]);
		changed = true;
		console.log(`[patch-plist] shiftshift:// scheme registered → ${appPath}`);
	}
	Bun.spawnSync([
		"codesign",
		"--force",
		"--deep",
		"--sign",
		codesignIdentity(),
		appPath,
	]);
	return changed;
}

const mtimes = new Map<string, number>();

function scanOnce(): void {
	for (const app of findApps(BUILD_DIR)) {
		const plist = join(app, "Contents", "Info.plist");
		const mtime = existsSync(plist) ? statSync(plist).mtimeMs : 0;
		if (mtimes.get(app) === mtime) continue;
		mtimes.set(app, mtime);
		patchApp(app);
	}
}

if (process.argv.includes("--watch")) {
	console.log("[patch-plist] watching build/ …");
	scanOnce();
	setInterval(scanOnce, 1500);
} else {
	scanOnce();
}
