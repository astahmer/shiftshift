/**
 * shiftshift entrypoint.
 *
 * Wires: Store (SQLite) → CaptureService → overlay palette + double-Shift
 * detector + selection grabber. The atproto adapter will slot in behind the
 * same Store interface (see plans/shiftshift.md).
 */
import { Effect } from "effect";

const T0 = Date.now();
const mark = (label: string) =>
	console.log(`[boot] +${Date.now() - T0}ms ${label}`);
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeLocalStore, defaultDbPath } from "./store/local";
import { makeAtprotoStore } from "./store/atproto";
import { createAppPasswordSession } from "./store/atprotoAuth";
import { makeS3Store } from "./store/s3";
import type { Store } from "./store/types";
import { makeCaptureService } from "./capture/service";
import { startDoubleShift } from "./capture/doubleShift";
import {
	grabSelection,
	isAccessibilityGranted,
	openAccessibilitySettings,
} from "./capture/grabSelection";
import { Utils } from "electrobun/main";
import Electrobun from "electrobun/main";
// default export = Electrobun namespace object; events lives there too
const ebEvents = Electrobun.events;
import { ClipboardWatch } from "./capture/clipboardWatch";
import { getFrontApp } from "./capture/frontApp";
import { loadSettings, saveSettings } from "./settings";
import { exportAll, importAll } from "./markdown";
import {
	setOnCopyOut,
	setOnSettingsSaved,
	setOnOpenA11ySettings,
	setA11yProvider,
} from "./palette";
import {
	initPalette,
	openInput,
	openFlash,
	isOpen,
	hide,
	setStatus,
	getFrame,
	overlayRpc,
	fillInput,
} from "./palette";

mark("imports done");
const settings = loadSettings();

// --- single-instance guard ---------------------------------------------------
// A second instance would double-capture every clipboard event and fight
// over the SQLite file. Probe the health port first; bail politely.
const HEALTH_PORT_EARLY = Number(process.env.SHIFTSHIFT_HEALTH_PORT ?? 47474);
// Lockfile takeover: a stale instance (possibly an OLD build without the
// quit hook, possibly holding the health port) gets SIGTERMed by pid.
const lockPath = join(dirname(defaultDbPath()), "instance.lock");
try {
	const raw = readFileSync(lockPath, "utf8");
	const oldPid = Number.parseInt(raw.trim(), 10);
	if (
		Number.isFinite(oldPid) &&
		oldPid !== process.pid &&
		existsSync(`/proc/${oldPid}`.replace("/proc", "/proc"))
	) {
		const alive = Bun.spawnSync(["ps", "-p", String(oldPid)]).exitCode === 0;
		if (alive) {
			console.log(`[shiftshift] terminating stale instance pid ${oldPid}`);
			try {
				process.kill(oldPid, "SIGTERM");
			} catch {}
			// newer builds also expose /test quit — fire both mechanisms
			void fetch(
				`http://127.0.0.1:${HEALTH_PORT_EARLY}/test`,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ action: "quit" }),
				},
			).catch(() => {});
			for (let i = 0; i < 20; i++) {
				await new Promise((r) => setTimeout(r, 150));
				if (Bun.spawnSync(["ps", "-p", String(oldPid)]).exitCode !== 0) break;
			}
		}
	}
} catch {
	/* no lock yet */
}

async function buildStore(): Promise<Store> {
	if (settings.backend === "s3" && settings.s3) {
		console.log(`[shiftshift] using s3 backend: ${settings.s3.bucket}`);
		return makeS3Store({
			...settings.s3,
			encryptPassphrase: settings.encryptPassphrase,
		});
	}
	if (settings.backend === "atproto" && settings.atproto?.appPassword) {
		const a = settings.atproto;
		console.log(`[shiftshift] connecting to space at ${a.pdsUrl} as ${a.handle}`);
		const session = await createAppPasswordSession(
			a.pdsUrl,
			a.handle,
			a.appPassword ?? "",
		);
		return makeAtprotoStore({
			serviceUrl: a.pdsUrl,
			did: a.spaceDid ?? session.did,
			getToken: () => session.accessJwt,
			encryptPassphrase: settings.encryptPassphrase,
		});
	}
	return makeLocalStore(
		process.env.SHIFTSHIFT_DB_PATH ?? defaultDbPath(),
	);
}

mark("store building");
const store = await buildStore();
writeFileSync(lockPath, String(process.pid));
mark("store ready");
const service = makeCaptureService(store);

initPalette(service);

// Expiry sweep: purge old clipboard-kind items when configured
// (notes/todos/pinned are never touched).
const expiryDays = Number(process.env.SHIFTSHIFT_EXPIRY_DAYS ?? 0);
if (expiryDays > 0) {
	void Effect.runPromise(service.list({ kind: "clipboard", limit: 1000 }))
		.then(async (rows) => {
			const cutoff = Date.now() - expiryDays * 86_400_000;
			for (const row of rows) {
				if (row.createdAt < cutoff && !row.pinned) {
					await Effect.runPromise(service.remove(row.id));
				}
			}
		})
		.catch(() => {});
}

// shiftshift://capture?text=...&kind=todo — external capture hook
ebEvents.on("open-url", (event: unknown) => {
	const url = (event as { data: { url: string } }).data.url;
	const parsed = new URL(url.replace(/^shiftshift:\/\//, "https://"));
	if (!parsed.hostname.startsWith("capture")) return;
	const text = parsed.searchParams.get("text");
	if (!text || text.trim().length === 0) return;
	void Effect.runPromise(
		service.put({
			text: text.trim(),
			source: "paste",
			kind: parsed.searchParams.get("kind") === "todo" ? "todo" : "note",
		}),
	)
		.then(() => openFlash(`captured ✓${parsed.searchParams.get("kind") === "todo" ? " (todo)" : ""}`))
		.catch((e) => console.error("[shiftshift] url capture failed", e));
});

// Clipboard watch + suppression wiring (our own writes must not re-capture).
const watch = new ClipboardWatch({
	service,
	readClipboard: () => Utils.clipboardReadText(),
});
setOnCopyOut(() => watch.suppress());
setOnOpenA11ySettings(() => {
	console.log("[shiftshift] opening Accessibility settings pane");
	openAccessibilitySettings();
});
setA11yProvider(isAccessibilityGranted);

function statusLine(): string {
	return isAccessibilityGranted()
		? "local · sqlite"
		: "local · sqlite · ⚠︎ enable Accessibility for selection capture";
}
setStatus(statusLine());
	if (settings.clipboardWatch) {
	watch.start();
	console.log("[shiftshift] clipboard watch: on");
}
setOnSettingsSaved((next) => {
	if (next.clipboardWatch && !watch.isRunning()) {
		watch.start();
		console.log("[shiftshift] clipboard watch: on");
	} else if (!next.clipboardWatch && watch.isRunning()) {
		watch.stop();
		console.log("[shiftshift] clipboard watch: off");
	}
});
console.log(
	`[shiftshift] accessibility granted: ${isAccessibilityGranted()}`,
);

/**
 * Double-Shift behavior:
 *  - palette open → close it (toggle)
 *  - selection present in the frontmost app → capture instantly + flash
 *  - otherwise → open the input palette
 */
async function handleDoubleShift(): Promise<void> {
	if (isOpen()) {
		hide();
		return;
	}
	// Open INSTANTLY; the clipboard grab resolves in the background.
	// (Awaiting it here made every invocation feel ~500ms sluggish.)
	watch.suppress();
	const grabPromise = Effect.runPromise(grabSelection());
	openInput();

	const grab = await grabPromise;
	const app = await Effect.runPromise(getFrontApp());
	watch.suppress(2000); // covers the delayed clipboard restore
	const text = grab.text?.trim() ?? "";
	if (text.length > 0) {
		// empirical proof that event posting works — the AXIsProcessTrusted
		// flag is unreliable for our process, so success overrides it
		settings.a11yFunctional = true;
		saveSettings(settings);
		setStatus(settings.clipboardWatch ? "watching clipboard" : "ready");
	}
	if (text.length > 0 && settings.selectionMode !== "instant") {
		fillInput(text, app?.name ?? undefined);
		return;
	}
	if (text.length > 0) {
		await Effect.runPromise(
			service.put({
				text,
				source: "selection",
				kind: "note",
				app: app?.name ?? null,
			}),
		);
		hide();
		openFlash(`captured ✓${app ? ` — ${app.name}` : ""}`);
		return;
	}
	if (!grab.granted) {
		setStatus("⚠︎ System Settings → Privacy → Accessibility → enable shiftshift");
	}
}

const stopDoubleShift = startDoubleShift({
	onTrigger: () => {
		void handleDoubleShift();
	},
});

process.on("exit", () => stopDoubleShift());

// --- e2e/debug endpoint ------------------------------------------------------
// Local-only health probe so tests can verify the app booted, the FFI loaded,
// and the store works — without GUI automation.

const HEALTH_PORT = Number(process.env.SHIFTSHIFT_HEALTH_PORT ?? 47474);

try {
Bun.serve({
	port: HEALTH_PORT,
	hostname: "127.0.0.1",
	async fetch(req) {
		const url = new URL(req.url);
		// test hooks for the visual e2e harness (scripts/visual-e2e.ts)
		if (url.pathname === "/test" && req.method === "POST") {
			const body = (await req.json()) as {
				action: string;
				on?: boolean;
				dir?: string;
				text?: string;
				source?: string;
				message?: string;
			};
			switch (body.action) {
				case "openInput":
					openInput();
					return Response.json({ ok: true });
				case "openFlash":
					openFlash(body.message ?? "captured ✓");
					return Response.json({ ok: true });
				case "hide":
					hide();
					return Response.json({ ok: true });
				case "capture":
					await Effect.runPromise(
						service.put({
							text: body.text ?? "test capture",
							source: (body.source as "typed") ?? "typed",
							kind: "note",
						}),
					);
					return Response.json({ ok: true });
				case "exportMarkdown": {
					const dir = body.dir as string;
					const rows = await Effect.runPromise(
						service.list({ limit: 1000 }),
					);
					const count = await Effect.runPromise(exportAll(rows, dir));
					return Response.json({ ok: true, count, dir });
				}
				case "importMarkdown": {
					const dir2 = body.dir as string;
					const items = await Effect.runPromise(importAll(dir2));
					let added = 0;
					for (const item of items) {
						const exists = await Effect.runPromise(
							store.get(item.id),
						);
						if (!exists) {
							await Effect.runPromise(
								service.put({
									text: item.text,
									kind: item.kind,
									source: item.source,
									app: item.app,
								}),
							);
							added++;
						}
					}
					return Response.json({ ok: true, imported: added });
				}
				case "setQueueMode": {
					const res = await overlayRpc.request.setQueueMode({
						on: (body as { on?: boolean }).on === true,
					});
					return Response.json(res);
				}
				case "uiState": {
					const state = await overlayRpc.request.getUiState({});
					return Response.json(state);
				}
				case "grab": {
					const grab = await Effect.runPromise(grabSelection());
					return Response.json({ ok: true, ...grab });
				}
				case "openA11y": {
					openAccessibilitySettings();
					return Response.json({ ok: true });
				}
				case "quit":
					setTimeout(() => process.exit(0), 100);
					return Response.json({ ok: true, quitting: true });
				case "frame": {
					return Response.json({ ok: true, frame: getFrame() });
				}
				default:
					return Response.json({ ok: false, error: "unknown action" }, { status: 400 });
			}
		}
		if (url.pathname !== "/health") return new Response("not found", { status: 404 });
		let captures = -1;
		try {
			captures = (await Effect.runPromise(service.list({ limit: 1000 }))).length;
		} catch {}
		return Response.json({
			ok: true,
			version: "0.0.1",
			accessibilityGranted: isAccessibilityGranted(),
			doubleShiftActive: true,
			captures,
		});
	},
	error() {
		return new Response("error", { status: 500 });
	},
});
} catch (e) {
	console.log(
		`[shiftshift] health/test server unavailable (port ${HEALTH_PORT} in use by another instance)`,
	);
}

console.log(`[shiftshift] running — double-tap Shift to capture`);
mark("fully booted");
