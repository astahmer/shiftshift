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

	// redirect cottontail runtime scratch OUT of the bundle — it writes
	// .cottontail-tmp into Contents/MacOS at every launch, breaking the code
	// seal and silently killing Accessibility/TCC matching
	try {
		Bun.spawnSync([
			PLISTBUDGET,
			"-c",
			"Add :LSEnvironment dict",
			plist,
		]);
	} catch {}
	Bun.spawnSync([
		PLISTBUDGET,
		"-c",
		"Add :LSEnvironment:COTTONTAIL_TMP_DIR string /tmp/shiftshift-cottontail-scratch",
		plist,
	]);
	Bun.spawnSync([
		PLISTBUDGET,
		"-c",
		"Add :LSEnvironment:TMPDIR string /tmp/shiftshift-cottontail-scratch",
		plist,
	]);
	Bun.spawnSync(["mkdir", "-p", "/tmp/shiftshift-cottontail-scratch"]);

	// accessory app: no Dock icon, no cmd-tab entry. The palette is
	// summoned via double-shift / shift CLI; windows still work normally.
	Bun.spawnSync([
		PLISTBUDGET,
		"-c",
		"Add :LSUIElement bool true",
		plist,
	]);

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
	// Sign with an explicit designated requirement anchored to OUR certificate
	// (no identifier clause): the cottontail child process that makes the
	// FFI calls has its own identifier, and TCC must accept it under the same
	// grant recorded for the bundle.
	const id = codesignIdentity();

	// 1) deep-sign everything
	Bun.spawnSync(["codesign", "--force", "--deep", "--sign", id, appPath]);

	// 2) fix the nested runtime binary's identity: TCC evaluates
	// AXIsProcessTrusted against the CALLING process's own identifier, and
	// deep-sign leaves it as "cottontail" — which never matches grants
	// recorded for the bundle (dev.shiftshift.app). This one-line difference
	// made Accessibility silently non-functional forever.
	const macosDir = join(appPath, "Contents", "MacOS");
	for (const bin of readdirSync(macosDir)) {
		if (!bin.startsWith("cottontail")) continue;
		Bun.spawnSync([
			"codesign",
			"--force",
			"--sign",
			id,
			"--identifier",
			"dev.shiftshift.app",
			join(macosDir, bin),
		]);
	}

	// 3) reseal the outer bundle (nested re-sign invalidated CodeResources)
	// with a designated requirement WITHOUT an identifier clause, so both the
	// bundle and its runtime child satisfy the same grant.
	Bun.spawnSync([
		"codesign",
		"--force",
		"--sign",
		id,
		"--requirements",
		'=designated => certificate leaf = H"c205f2311a8d9c337988775387c0be3f2d7cb1d4"',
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

const explicitPath = process.argv[2];
if (explicitPath && explicitPath !== "--watch") {
	// e.g. install-app.sh re-patching the INSTALLED copy in place
	if (!existsSync(join(explicitPath, "Contents", "Info.plist"))) {
		console.error(`[patch-plist] not an .app bundle: ${explicitPath}`);
		process.exit(1);
	}
	patchApp(explicitPath);
	console.log(`[patch-plist] patched ${explicitPath}`);
} else if (process.argv.includes("--watch")) {
	console.log("[patch-plist] watching build/ …");
	scanOnce();
	setInterval(scanOnce, 1500);
} else {
	scanOnce();
}
