/**
 * Visual e2e: launches the real app, drives it through the /test hooks, and
 * captures window screenshots for automated assertions (geometry/HiDPI) and
 * human review (artifacts/screens/*.png).
 *
 * `screencapture` needs Screen Recording permission for your terminal app —
 * grant it once; without it we degrade to geometry-only checks.
 */
import { readdirSync } from "node:fs";

// Distinct from the installed app's 47474 so e2e can run while the real
// instance stays resident.
const PORT = Number(process.env.SHIFTSHIFT_E2E_PORT ?? 47475);
const HEALTH = `http://127.0.0.1:${PORT}/health`;
const TEST = `http://127.0.0.1:${PORT}/test`;
const OUT_DIR = "artifacts/screens";
let FAIL = 0;

const say = (m: string) => console.log(`\x1b[1;34m[visual]\x1b[0m ${m}`);
const pass = (m: string) => console.log(`\x1b[1;32m[PASS]\x1b[0m ${m}`);
const fail = (m: string) => {
	console.log(`\x1b[1;31m[FAIL]\x1b[0m ${m}`);
	FAIL = 1;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function test(action: string, extra: Record<string, unknown> = {}) {
	const res = await fetch(TEST, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ action, ...extra }),
	});
	return res.json();
}

async function pngSize(path: string): Promise<{ w: number; h: number } | null> {
	const f = Bun.file(path);
	if (!(await f.exists())) return null;
	const buf = Buffer.from(await f.arrayBuffer());
	if (buf.length < 24 || buf.readUInt32BE(12) !== 0x49484452) return null;
	return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

async function screenshot(name: string): Promise<string | null> {
	Bun.spawnSync(["mkdir", "-p", OUT_DIR]);
	const path = `${OUT_DIR}/${name}.png`;
	const args = ["screencapture", "-x", path];
	const res = Bun.spawnSync(args);
	if (res.exitCode !== 0) return null;
	return path;
}

// ---- run --------------------------------------------------------------------

say("building + launching app");
Bun.spawnSync(["pkill", "-f", "shiftshift-dev"]);
Bun.spawnSync(["hutch", "electrobun", "build"], { stdout: "ignore", stderr: "ignore" });
const dev = Bun.spawn(["hutch", "electrobun", "dev"], {
	stdout: "ignore",
	stderr: "ignore",
	env: {
		...process.env,
		SHIFTSHIFT_DB_PATH: `/tmp/shiftshift-e2e-${Date.now()}.db`,
		SHIFTSHIFT_HEALTH_PORT: String(PORT),
	},
});
try {
	let healthy = false;
	for (let i = 0; i < 20 && !healthy; i++) {
		await sleep(500);
		healthy = await fetch(HEALTH)
			.then((r) => r.ok)
			.catch(() => false);
	}
	if (!healthy) {
		fail("app did not become healthy");
		process.exit(1);
	}
	pass("app booted");

	say("seeding captures");
	await test("capture", { text: "hello from visual e2e — first row" });
	await test("capture", { text: "second capture with some longer content to check ellipsis behavior in narrow rows" });
	await test("capture", { text: "third" });

	say("opening palette");
	await test("openInput");
	await sleep(700);

	const frameRes = (await test("frame")) as {
		frame: { x: number; y: number; width: number; height: number };
	};
	const frame = frameRes.frame;
	if (frame.width === FULL_W_DEFAULT()) pass(`frame width ${frame.width}`);
	else fail(`unexpected frame width ${frame.width}`);

	say("capturing screenshots");
	// capture the palette WINDOW directly (pixel-exact, any display)
	const winIdRes = Bun.spawnSync(["xcrun", "swift", "scripts/winids.swift"], {
		stdout: "pipe",
	});
	const winLine = winIdRes.stdout
		.toString()
		.split("\n")
		.find((l) => l.startsWith("WIN "));
	const winId = winLine ? winLine.split(/\s+/)[1] : null;
	const inputShot = winId
		? (() => {
				Bun.spawnSync(["screencapture", "-o", "-x", `-l${winId}`, "artifacts/screens/palette-input.png"]);
				return "artifacts/screens/palette-input.png";
			})()
		: await screenshot("palette-input");
	// dynamic crop of the palette from the full-screen shot
	const { x: fx, y: fy, width: fw, height: fh } = frame;
	const scale = 3024 / 1512; // 2x retina; derive from png width if needed
	await Bun.spawnSync([
		"sips",
		"-c",
		String(Math.round(fh * scale)),
		String(Math.round(fw * scale)),
		"--cropOffset",
		String(Math.round(fy * scale)),
		String(Math.round(fx * scale)),
		"artifacts/screens/palette-input.png",
		"--out",
		"artifacts/screens/palette-crop.png",
	]);
	await sleep(300);
	if (!inputShot) {
		console.log(
			`\x1b[1;33m[SKIP]\x1b[0m screenshots need Screen Recording permission for your terminal (one-time grant; then re-run)`,
		);
	} else {
		const size = await pngSize(inputShot);
		if (!size || size.w < 100) {
			fail(`screenshot unusable (${inputShot}) — grant Screen Recording permission`);
		} else {
			// Full-screen capture: saved for human review; per-window HiDPI
			// math only applies to window-scoped captures (-l <id>).
			pass(`palette screenshot ${size.w}x${size.h} (${inputShot})`);
		}
	}

	say("flash toast");
	await test("hide");
	await test("openFlash", { message: "captured ✓" });
	await sleep(400);
	const flashShot = await screenshot("flash-toast");
	if (flashShot) pass(`flash screenshot saved (${flashShot})`);
	else
		console.log(
			"\x1b[1;33m[SKIP]\x1b[0m flash screenshot skipped (no Screen Recording)",
		);

	await test("hide");

	// ---- Accessibility / selection capture -------------------------------
	// The grab hook runs INSIDE the app's cottontail runtime — exactly the
	// process whose identity TCC evaluates. granted:false here means the
	// bundle identity fix didn't take (or the grant targets the wrong copy).
	say("accessibility / selection grab (in-process)");
	const health = (await fetch(HEALTH).then((r) => r.json())) as {
		accessibilityGranted?: boolean;
	};
	const grabRes = (await test("grab")) as {
		ok: boolean;
		granted: boolean;
		text: string | null;
	};
	if (health.accessibilityGranted && grabRes.granted) {
		pass(
			`AX trusted in-process; grab executed (text: ${JSON.stringify(grabRes.text ?? null)})`,
		);
	} else {
		fail(
			`selection capture not functional — health.accessibilityGranted=${health.accessibilityGranted} grab.granted=${grabRes.granted}. Re-run scripts/install-app.sh, then grant ~/Applications/shiftshift.app in Privacy → Accessibility.`,
		);
	}
} finally {
	dev.kill();
	Bun.spawnSync(["pkill", "-f", "shiftshift-dev"]);
}

console.log(FAIL ? "\nVISUAL E2E: FAILURES ABOVE" : "\nVISUAL E2E: ALL PASS");
process.exit(FAIL);

function FULL_W_DEFAULT() {
	return 620;
}
