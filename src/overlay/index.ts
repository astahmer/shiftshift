/**
 * Overlay webview: real DOM input (native text editing, IME, paste, undo —
 * all provided by WebKit), talking to the main process over Electrobun RPC.
 */
import { Electroview } from "electrobun/view";

// Fail loudly if the HTML is missing elements the script requires — a silent
// blank overlay is exactly the failure mode we cannot debug otherwise.
const REQUIRED_IDS = [
	"a11y-warning",
	"atproto-fields",
	"capture-input",
	"count",
	"flash",
	"flash-text",
	"list",
	"palette",
	"s3-fields",
	"set-backend",
	"set-cancel",
	"set-clipboard",
	"set-encrypt",
	"set-handle",
	"set-passphrase",
	"set-password",
	"set-pasteback",
	"set-pds",
	"set-s3-bucket",
	"set-s3-endpoint",
	"set-s3-key",
	"set-s3-region",
	"set-s3-secret",
	"set-save",
	"set-selection",
	"set-stayopen",
	"set-theme",
	"settings",
	"settings-btn",
	"source-hint",
	"status",
] as const;
const missing = REQUIRED_IDS.filter(
	(id): id is (typeof REQUIRED_IDS)[number] =>
		document.getElementById(id) === null,
);
if (missing.length > 0) {
	showFatal(`missing DOM ids: ${missing.join(", ")}`);
}

// Surface overlay crashes VISIBLY (transparent window would otherwise hide them)
console.log("[overlay] script booted");

function showFatal(message: string): void {
	try {
		document.body.innerHTML =
			`<pre style="color:#f7768e;background:#000;padding:16px;font:12px monospace;white-space:pre-wrap">overlay error: ${message}</pre>`;
	} catch {}
}
window.addEventListener("error", (e) => showFatal(String(e.error ?? e.message)));
window.addEventListener("unhandledrejection", (e) =>
	showFatal(String((e as PromiseRejectionEvent).reason)),
);
import { INITIAL_NAV, moveDown, moveUp, type NavState } from "./nav";
import { fuzzyScore } from "../lib/fuzzy";
import { kindGlyph } from "../lib/kind";
import { expandTemplate } from "../lib/templateVars";
import {
	extractFirstUrl,
	hostnameOf,
	splitOnFirstUrl,
} from "../lib/url";
import {
	DEFAULT_THEME,
	THEMES,
	normalizeTheme,
	siblingTheme,
	type ThemeId,
} from "../themes";

export interface CaptureItemDTO {
	id: string;
	text: string;
	kind?: string;
	done?: boolean;
	source: string;
	app: string | null;
	createdAt: number;
	pinned?: boolean;
}

interface SettingsDTO {
	clipboardWatch: boolean;
	theme: ThemeId;
	selectionMode: "confirm" | "instant";
	stayOpenOnCopy: boolean;
	autoPasteBack: boolean;
	encryptPassphrase?: string;
	backend: "local" | "atproto" | "s3";
	snippets?: Array<{ name: string; text: string }>;
	atproto?: {
		pdsUrl: string;
		handle: string;
		appPassword?: string;
		spaceDid?: string;
	};
	s3?: {
		endpoint: string;
		bucket: string;
		region: string;
		accessKeyId: string;
		secretAccessKey: string;
	};
}

type OverlayRPC = {
	bun: {
		requests: {
			readClipboard: { params: {}; response: { text: string } };
			writeClipboard: { params: { text: string }; response: { ok: boolean } };
			saveCapture: {
				params: { text: string; kind?: string };
				response: { ok: boolean };
			};
			listCaptures: {
				params: { query: string; kind?: string; limit?: number };
				response: {
					items: CaptureItemDTO[];
					exhausted: boolean;
					total: number;
				};
			};
			getSettings: { params: {}; response: { settings: SettingsDTO } };
			saveSettings: {
				params: { settings: SettingsDTO };
				response: { ok: boolean };
			};
			deleteCapture: { params: { id: string }; response: { ok: boolean } };
			updateCapture: {
				params: { id: string; patch: { kind?: string; pinned?: boolean } };
				response: { ok: boolean };
			};
			moveCapture: {
				params: { id: string; direction: "up" | "down" };
				response: { ok: boolean; moved: boolean };
			};
			copyOut: {
				params: { id: string; pasteBack?: boolean };
				response: { ok: boolean };
			};
			hideOverlay: { params: {}; response: { ok: boolean } };
			openA11ySettings: { params: {}; response: { ok: boolean } };
			resize: { params: { height: number }; response: { ok: boolean } };
			openExternal: { params: { url: string }; response: { ok: boolean } };
		};
		messages: {
			setMode: {
				params: { mode: "input" | "flash"; flash?: string; status?: string };
				response: {};
			};
		};
	};
	webview: {
		requests: {
			setQueueMode: { params: { on: boolean }; response: { ok: boolean } };
			getUiState: {
				params: {};
				response: { queueMode: boolean; rows: number; input: string };
			};
		};
		messages: {
			// each side declares the shared message channel from its own view
			setMode: {
				params: {
					mode: "input" | "flash";
					flash?: string;
					status?: string;
					a11y?: boolean;
					text?: string;
					app?: string;
				};
				response: {};
			};
		};
	};
};

let suggestionIdx = -1;
let activeSuggestions: Array<{ cmd: string; desc: string; run?: () => void }> = [];

// Theme commands are presented as a TOGGLE: typing /light suggests /dark
// (and vice versa) — suggesting what you already typed is useless. Each
// applies the light/dark sibling of the CURRENT theme (same family when the
// theme has one). Full theme picking lives under /theme <id>.
const THEME_TOGGLE: Record<string, string> = {
	"/light": "/dark",
	"/dark": "/light",
};

function currentTheme(): ThemeId {
	return normalizeTheme(document.documentElement.dataset.theme);
}

const THEME_COMMANDS = THEMES.map((t) => ({
	cmd: `/theme ${t.id}`,
	desc: `${t.label} · ${t.mode}`,
}));

/** Theme currently persisted in settings (vs. what the DOM is showing —
 *  arrow/hover navigation over /theme suggestions PREVIEWS without saving). */
let persistedTheme: ThemeId = DEFAULT_THEME;

const THEME_CMD_PREFIX = "/theme ";

function themeIdFromCommand(cmd: string): ThemeId | null {
	return cmd.startsWith(THEME_CMD_PREFIX)
		? normalizeTheme(cmd.slice(THEME_CMD_PREFIX.length))
		: null;
}

let previewingTheme = false;

function previewTheme(id: ThemeId): void {
	previewingTheme = true;
	applyThemeInstant(id);
}

/** Undo a live preview: back to the persisted theme (no settings write). */
function clearThemePreview(): void {
	if (!previewingTheme) return;
	previewingTheme = false;
	applyThemeInstant(persistedTheme);
}

function suggestionsFor(q: string): Array<{
	cmd: string;
	desc: string;
	run?: () => void;
}> {
	const query = q.toLowerCase().trim();
	const toggle = THEME_TOGGLE[query];
	if (toggle) return allCommands().filter((c) => c.cmd === toggle);
	return allCommands().filter((c) => c.cmd.startsWith(query));
}

const rpc = Electroview.defineRPC<OverlayRPC>({
	maxRequestTime: 10000,
	handlers: {
		requests: {
			setQueueMode: ({ on }: { on: boolean }) => {
				queueMode = on;
				render();
				return { ok: true };
			},
			getUiState: () => ({
				queueMode,
				rows: visibleRows().length,
				input: input.value,
			}),
		},
		messages: {
			setMode: ({ params }) => {
				if (params.status !== undefined) setStatus(params.status);
				if (params.a11y !== undefined) setA11y(params.a11y);
				if (params.mode === "flash") showFlash(params.flash ?? "");
				else showPalette(params.text ?? "", params.app);
			},
		},
	},
});

new Electroview({ rpc });

// Apply the persisted theme immediately — the webview loads once per app
// boot, long before the first openSettings() call.
void rpc.request
	.getSettings({})
	.then(({ settings }) => {
		persistedTheme = normalizeTheme(settings.theme);
		applyThemeInstant(persistedTheme);
	})
	.catch(() => {});

// --- elements ---------------------------------------------------------------

const flashEl = document.getElementById("flash")!;
const flashText = document.getElementById("flash-text")!;
const paletteEl = document.getElementById("palette")!;
const input = document.getElementById("capture-input") as HTMLInputElement;
const listEl = document.getElementById("list")!;
const statusEl = document.getElementById("status")!;
const sourceHintEl = document.getElementById("source-hint")!;
const countEl = document.getElementById("count")!;
const a11yEl = document.getElementById("a11y-warning")!;
const gearBtn = document.getElementById("settings-btn")!;
const settingsEl = document.getElementById("settings")!;
const setClipboard = document.getElementById("set-clipboard") as HTMLInputElement;
const setBackend = document.getElementById("set-backend") as HTMLSelectElement;
const setTheme = document.getElementById("set-theme") as HTMLSelectElement;
const setSelection = document.getElementById("set-selection") as HTMLSelectElement;
const atprotoFields = document.getElementById("atproto-fields")!;
const s3Fields = document.getElementById("s3-fields")!;
const setS3Endpoint = document.getElementById("set-s3-endpoint") as HTMLInputElement;
const setS3Bucket = document.getElementById("set-s3-bucket") as HTMLInputElement;
const setS3Region = document.getElementById("set-s3-region") as HTMLInputElement;
const setS3Key = document.getElementById("set-s3-key") as HTMLInputElement;
const setS3Secret = document.getElementById("set-s3-secret") as HTMLInputElement;
const setPds = document.getElementById("set-pds") as HTMLInputElement;
const setHandle = document.getElementById("set-handle") as HTMLInputElement;
const setPassword = document.getElementById("set-password") as HTMLInputElement;
const setStayOpen = document.getElementById("set-stayopen") as HTMLInputElement;
const setPasteBack = document.getElementById("set-pasteback") as HTMLInputElement;
const setEncrypt = document.getElementById("set-encrypt") as HTMLInputElement;
const setPassphrase = document.getElementById("set-passphrase") as HTMLInputElement;

// --- state ------------------------------------------------------------------

const PAGE_SIZE = 50;
let loaded = PAGE_SIZE; // how many the store has been asked for
let allLoaded = false;
let items: CaptureItemDTO[] = [];
let totalCount = 0;
let nav: NavState = { ...INITIAL_NAV };
let query = "";
let kindFilter: "" | "note" | "todo" = "";
let listRequestId = 0;
// Queue mode: the overlay stays open while you work through items
// (Copper's "check them off as you go"). Toggle with Cmd+L.
let queueMode = false;

const MAX_ROWS = 5;
// vertical gaps + padding from index.css (palette pad 10*2, border 1*2, gap 8*2)
const CHROME_FIXED = 22;
const GAP = 8;

function visibleRows(): CaptureItemDTO[] {
	const q = query.trim();
	if (!q) return items.slice(0, 50);
	return items
		.map((item) => ({ item, score: fuzzyScore(q, item.text) }))
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, 32)
		.map((x) => x.item);
}

/** Measure the actual rendered list height for up to MAX_ROWS rows. */
function measureListHeight(): number {
	const kids = Array.from(listEl.children) as HTMLElement[];
	if (kids.length === 0) return 0;
	const cap = Math.min(kids.length, MAX_ROWS);
	let h = 0;
	for (let i = 0; i < cap; i++) h += kids[i]!.offsetHeight + (i > 0 ? 2 : 0);
	return h;
}

/** Ask main to size the window to the palette's natural content height. */
function syncHeight(): void {
	const footerH =
		document.querySelector<HTMLElement>(".footer")?.offsetHeight ?? 24;
	const h =
		CHROME_FIXED +
		input.offsetHeight +
		GAP +
		measureListHeight() +
		GAP +
		footerH;
	void rpc.request.resize({ height: Math.ceil(h) });
}

async function refresh(): Promise<void> {
	const requestId = ++listRequestId;
	const res = await rpc.request.listCaptures({
		query: query.trim(),
		limit: loaded,
		...(kindFilter ? { kind: kindFilter } : {}),
	});
	if (requestId !== listRequestId) return; // stale response
	allLoaded = res.exhausted;
	totalCount = res.total;
	items = res.items;
	nav = {
		...nav,
		selected: Math.min(nav.selected, Math.max(0, items.length - 1)),
	};
	render();
	syncHeight();
}

/** Load more pages as the user scrolls toward the bottom of the list. */
async function loadMore(): Promise<void> {
	if (allLoaded || query.trim()) return; // filtered views stay on one page
	loaded += PAGE_SIZE;
	await refresh();
}

/** Rich row title: plain-text spans around an accent-styled URL + domain
 *  chip. Everything goes through textContent/createElement — captured text
 *  must never touch innerHTML (XSS posture, see dom-contract.test.ts). */
function appendRichTitle(el: HTMLElement, item: CaptureItemDTO): void {
	el.append(kindGlyph(item));
	const parts = splitOnFirstUrl(item.text);
	if (!parts.url) {
		el.append(parts.before);
		return;
	}
	if (parts.before) el.append(parts.before);
	const chip = document.createElement("span");
	chip.className = "chip";
	chip.textContent = hostnameOf(parts.url);
	const link = document.createElement("span");
	link.className = "url";
	link.textContent = parts.url;
	el.append(chip, link);
	if (parts.after) el.append(parts.after);
}

function ago(ts: number): string {
	const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h`;
	return `${Math.floor(h / 24)}d`;
}

const FILTER_LABELS: Record<string, string> = {
	"": "",
	note: "notes",
	todo: "todos",
};

/** text → earliest capture time; later same-text rows are duplicates. */
function firstSeenByText(): Map<string, number> {
	const map = new Map<string, number>();
	for (const item of [...items].reverse()) {
		if (!map.has(item.text)) map.set(item.text, item.createdAt);
	}
	return map;
}


function render(): void {
	const rows = [...visibleRows()].sort(
		(a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false),
	);
	const firstSeen = firstSeenByText();
	countEl.textContent =
		(queueMode ? "[queue] " : "") +
		(kindFilter ? `[${FILTER_LABELS[kindFilter]}] ` : "") +
		(query.trim() || rows.length < totalCount
			? `${rows.length} of ${totalCount}`
			: `${rows.length} items`);
	listEl.innerHTML = "";
	if (rows.length === 0 && !query) {
		const empty = document.createElement("div");
		empty.className = "empty";
		empty.textContent = "No captures yet — type and press enter";
		listEl.appendChild(empty);
		return;
	}
	rows.forEach((item, index) => {
		const row = document.createElement("div");
		const rowUrl = extractFirstUrl(item.text);
		row.className = `row${rowUrl ? " has-link" : ""}${
			nav.navMode && nav.selected === index ? " selected" : ""
		}`;
		const text = document.createElement("div");
		text.className = "text";
		appendRichTitle(text, item);
		if (item.done) {
			text.style.opacity = "0.55";
			text.style.textDecoration = "line-through";
		}
		const meta = document.createElement("div");
		meta.className = "meta";
		const origin = item.app ? ` · ${item.app}` : "";
		const dupOf = firstSeen.get(item.text);
		const dup =
			dupOf !== undefined && dupOf !== item.createdAt
				? ` · dup from ${ago(dupOf)} ago`
				: "";
		meta.textContent =
			`${item.source}${origin} · ${ago(item.createdAt)}${dup}` +
			(nav.navMode && nav.selected === index
				? rowUrl
					? " · ⏎ copy · ⌘ open ↗ · ⌘⌫ delete"
					: " · ⏎ copy · ⌘⌫ delete"
				: "");
		row.append(text, meta);
		row.addEventListener("click", (ev) => {
			// cmd+click (ctrl+click) on a row with a URL opens the browser
			// instead of selecting the row for copy-out
			if (ev.metaKey || ev.ctrlKey) {
				const url = extractFirstUrl(item.text);
				if (url) {
					void rpc.request.openExternal({ url });
					return;
				}
			}
			nav = { selected: index, navMode: true };
			render();
		});
		const actions = document.createElement("div");
		actions.className = "row-actions";
		for (const [label, title, fn] of [
			["⌘Y", "pin", () => togglePin(item)],
			["⌘⏎", "todo/note", () => toggleKind(item)],
			["copy", "copy", () => void copyOut(item.id)],
		] as const) {
			const btn = document.createElement("button");
			btn.className = "row-btn";
			btn.title = title;
			btn.textContent = label;
			btn.addEventListener("click", (ev) => {
				ev.stopPropagation();
				fn();
			});
			actions.appendChild(btn);
		}
		row.appendChild(actions);
		row.addEventListener("dblclick", () => void copyOut(item.id));
		listEl.appendChild(row);
	});
	// keep selection in view
	const sel = listEl.children[nav.selected] as HTMLElement | undefined;
	sel?.scrollIntoView({ block: "nearest" });
}

function setA11y(granted: boolean): void {
	a11yEl.classList.toggle("hidden", granted);
}

function setStatus(status: string): void {
	statusEl.textContent = status;
}

function showPalette(initialText = "", sourceApp?: string): void {
	settingsEl.classList.add("hidden");
	flashEl.classList.add("hidden");
	paletteEl.classList.remove("hidden");
	input.value = initialText;
	query = initialText;
	setSourceHint(sourceApp ? `from ${sourceApp} — ⏎ to save` : "");
	nav = { ...INITIAL_NAV };
	input.focus();
	render();
	syncHeight();
	void refresh();
}

function setSelectionAtEnd(el: HTMLInputElement): void {
	el.setSelectionRange(el.value.length, el.value.length);
}

function applyThemeInstant(theme: ThemeId): void {
	document.documentElement.dataset.theme = theme;
}

function setSourceHint(text: string): void {
	sourceHintEl.textContent = text;
	sourceHintEl.classList.toggle("hidden", !text);
}

a11yEl.addEventListener("click", () => {
	rpc.request
		.openA11ySettings({})
		.then(() => console.log("[overlay] openA11ySettings rpc ok"))
		.catch((e) => console.error("[overlay] openA11ySettings failed", e));
});
gearBtn.addEventListener("click", () => {
	void openSettings();
});

// --- command suggestions ----------------------------------------------------

async function applyTheme(theme: ThemeId): Promise<void> {
	persistedTheme = theme;
	previewingTheme = false;
	applyThemeInstant(theme);
	const { settings } = await rpc.request.getSettings({});
	await rpc.request.saveSettings({
		settings: { ...settings, theme },
	});
	setTheme.value = theme;
}

const COMMANDS: Array<{ cmd: string; desc: string; run: () => void }> = [
	{
		cmd: "/light",
		desc: "switch to light theme",
		run: () => void applyTheme(siblingTheme(currentTheme(), "light")),
	},
	{
		cmd: "/dark",
		desc: "switch to dark theme",
		run: () => void applyTheme(siblingTheme(currentTheme(), "dark")),
	},
	...THEME_COMMANDS.map((t) => ({
		...t,
		run: () => void applyTheme(normalizeTheme(t.cmd.slice("/theme ".length))),
	})),
	{
		cmd: "/todo ",
		desc: "save the rest as a todo",
		run: () => void saveTyped(),
	},
	{ cmd: "/tpl", desc: "snippet templates", run: () => showTemplates() },
	{ cmd: "/settings", desc: "open settings", run: () => void openSettings() },
	{
		cmd: "/help",
		desc: "list commands",
		run: () => renderCommands(COMMANDS, HELP_EXTRA),
	},
];

function allCommands(): Array<{ cmd: string; desc: string; run?: () => void }> {
	return COMMANDS;
}

const HELP_EXTRA = [
	"queue mode (⌘L): overlay stays open;",
	"copy items one by one into your AI tool",
	"— todos get checked off as you copy them.",
];

let templates: Array<{ name: string; text: string }> = [];

async function showTemplates(): Promise<void> {
	const { settings } = await rpc.request.getSettings({});
	templates = settings.snippets ?? [];
	renderCommands(
		templates.map((t) => ({
			cmd: t.name,
			desc: t.text.replace(/\s+/g, " ").slice(0, 60),
			run: () => void copySnippet(t.text),
		})),
	);
}

async function copySnippet(text: string): Promise<void> {
	const { text: clipboard } = await rpc.request.readClipboard({});
	const expanded = expandTemplate(text, { clipboard });
	await rpc.request.writeClipboard({ text: expanded });
	showFlash("copied ✓");
}

function renderCommands(
	commands: Array<{ cmd: string; desc: string; run?: () => void }>,
	extra: string[] = [],
): void {
	listEl.innerHTML = "";
	activeSuggestions = commands;
	if (suggestionIdx >= commands.length) suggestionIdx = commands.length - 1;
	for (const line of extra) {
		const d = document.createElement("div");
		d.className = "empty";
		d.textContent = line;
		listEl.appendChild(d);
	}
	commands.forEach((c, index) => {
		const row = document.createElement("div");
		row.className = `row${index === suggestionIdx ? " selected" : ""}`;
		const t = document.createElement("div");
		t.className = "text";
		t.textContent = c.cmd.trim();
		const meta = document.createElement("div");
		meta.className = "meta";
		meta.textContent = c.desc;
		row.append(t, meta);
		row.addEventListener("click", () => c.run?.());
		// live theme preview on hover — preview only, never saves
		row.addEventListener("mouseenter", () => {
			const id = themeIdFromCommand(c.cmd);
			if (id) previewTheme(id);
		});
		listEl.appendChild(row);
	});
	// live theme preview on arrow-key highlight
	const sel = suggestionIdx >= 0 ? commands[suggestionIdx] : undefined;
	const previewId = sel ? themeIdFromCommand(sel.cmd) : null;
	if (previewId) {
		previewTheme(previewId);
	} else if (previewingTheme && !commands.some((c) => themeIdFromCommand(c.cmd))) {
		clearThemePreview();
	}
	countEl.textContent = `${commands.length} commands`;
}

function suggestionNav(delta: 1 | -1): void {
	suggestionIdx = Math.max(
		0,
		Math.min(activeSuggestions.length - 1, suggestionIdx + delta),
	);
	renderCommands(activeSuggestions);
}

function runSelectedSuggestion(): boolean {
	const typed = query.trim();
	const selected =
		suggestionIdx >= 0 ? activeSuggestions[suggestionIdx] : undefined;
	// No explicit arrow selection: the exact typed command wins, then an
	// unambiguous single hit; several hits need an arrow selection
	const c =
		selected ??
		COMMANDS.find((s) => s.cmd.trim() === typed) ??
		(activeSuggestions.length === 1 ? activeSuggestions[0] : undefined);
	if (!c) return false;
	if (selected) {
		input.value = c.cmd.trim();
		query = input.value;
	}
	if (THEME_TOGGLE[query.trim()]) {
		// theme flip: apply the chosen theme, then point the input at the
		// opposite so the NEXT Enter toggles back
		input.value = THEME_TOGGLE[query.trim()]!;
		query = input.value;
		renderCommands(suggestionsFor(query));
		syncHeight();
	}
	if (themeIdFromCommand(c.cmd)) {
		// running a /theme command applies + persists via applyTheme
		previewingTheme = false;
	} else {
		// any other command: undo whatever the preview was showing
		clearThemePreview();
	}
	c.run?.();
	return true;
}

// --- settings panel ---------------------------------------------------------

async function openSettings(): Promise<void> {
	const { settings } = await rpc.request.getSettings({});
	const theme = normalizeTheme(settings.theme);
	persistedTheme = theme;
	applyThemeInstant(theme);
	setTheme.value = theme;
	setSelection.value = settings.selectionMode;
	setClipboard.checked = settings.clipboardWatch;
	setBackend.value = settings.backend;
	setPds.value = settings.atproto?.pdsUrl ?? "";
	setHandle.value = settings.atproto?.handle ?? "";
	setPassword.value = settings.atproto?.appPassword ?? "";
	setStayOpen.checked = settings.stayOpenOnCopy;
	setPasteBack.checked = settings.autoPasteBack;
	setEncrypt.checked = !!settings.encryptPassphrase;
	setPassphrase.value = settings.encryptPassphrase ?? "";
	setPassphrase.classList.toggle("hidden", !setEncrypt.checked);
	queueMode = setStayOpen.checked;
	render();
	atprotoFields.classList.toggle("hidden", settings.backend !== "atproto");
	setS3Endpoint.value = settings.s3?.endpoint ?? "";
	setS3Bucket.value = settings.s3?.bucket ?? "";
	setS3Region.value = settings.s3?.region ?? "auto";
	setS3Key.value = settings.s3?.accessKeyId ?? "";
	setS3Secret.value = settings.s3?.secretAccessKey ?? "";
	updateBackendFields(settings.backend);
	paletteEl.classList.add("hidden");
	flashEl.classList.add("hidden");
	settingsEl.classList.remove("hidden");
	// size to the actual panel content once visible (grouped sections made
	// the old fixed 460 clip); floor at the previous height, cap at 600 like
	// the palette
	const measured = Math.round(settingsEl.scrollHeight) + 12;
	void rpc.request.resize({ height: Math.min(600, Math.max(460, measured)) });
}

function updateBackendFields(backend: string): void {
	atprotoFields.classList.toggle("hidden", backend !== "atproto");
	s3Fields.classList.toggle("hidden", backend !== "s3");
}

setBackend.addEventListener("change", () => {
	updateBackendFields(setBackend.value);
});

document.getElementById("set-save")!.addEventListener("click", async () => {
	const prevBackend = (await rpc.request.getSettings({})).settings.backend;
	const backend = setBackend.value as SettingsDTO["backend"];
	await rpc.request.saveSettings({
		settings: {
			theme: normalizeTheme(setTheme.value),
			selectionMode: setSelection.value as "confirm" | "instant",
			clipboardWatch: setClipboard.checked,
			stayOpenOnCopy: setStayOpen.checked,
			autoPasteBack: setPasteBack.checked,
			encryptPassphrase: setEncrypt.checked
				? setPassphrase.value || undefined
				: undefined,
			backend,
			atproto:
				backend === "atproto"
					? {
							pdsUrl: setPds.value.trim(),
							handle: setHandle.value.trim(),
							appPassword: setPassword.value || undefined,
						}
					: undefined,
			s3:
				backend === "s3"
					? {
							endpoint: setS3Endpoint.value.trim(),
							bucket: setS3Bucket.value.trim(),
							region: setS3Region.value.trim() || "auto",
							accessKeyId: setS3Key.value.trim(),
							secretAccessKey: setS3Secret.value,
						}
					: undefined,
		},
	});
	if (prevBackend !== backend) {
		setStatus("backend changed — restart shiftshift to apply");
	}
	showPalette();
});

document.getElementById("set-cancel")!.addEventListener("click", () => showPalette());

/** Tab cycles the kind filter: all → notes → todos → all. */
function cycleKindFilter(): void {
	kindFilter = kindFilter === "" ? "note" : kindFilter === "note" ? "todo" : "";
	render();
	syncHeight();
	void refresh();
}

function showFlash(message: string): void {
	paletteEl.classList.add("hidden");
	flashEl.classList.remove("hidden");
	flashText.textContent = message;
	setTimeout(() => {
		if (queueMode) {
			flashEl.classList.add("hidden");
			paletteEl.classList.remove("hidden");
			input.focus();
			void refresh();
		} else {
			void rpc.request.hideOverlay({});
		}
	}, 900);
}

async function saveTyped(): Promise<void> {
	const text = input.value.trim();
	if (!text) return;
	if (text === "/settings") {
		input.value = "";
		query = "";
		await openSettings();
		return;
	}
	if (text === "/help") {
		renderCommands(COMMANDS);
		return;
	}
	await rpc.request.saveCapture({ text });
	if (queueMode) {
		input.value = "";
		query = "";
		nav = { ...INITIAL_NAV };
		input.focus();
		render();
		syncHeight();
	} else {
		await rpc.request.hideOverlay({});
	}
}

let autoPasteBack = false;

function togglePin(item: CaptureItemDTO): void {
	void rpc.request
		.updateCapture({ id: item.id, patch: { pinned: !item.pinned } })
		.then(refresh);
}

function toggleKind(item: CaptureItemDTO): void {
	if (!item.kind) return;
	void rpc.request
		.updateCapture({
			id: item.id,
			patch: { kind: item.kind === "todo" ? "note" : "todo" },
		})
		.then(refresh);
}

async function copyOut(id: string): Promise<void> {
	await rpc.request.copyOut({ id, pasteBack: autoPasteBack });
	if (!autoPasteBack) showFlash("copied ✓");
	else hideOverlayLocal(); // paste-back needs the overlay gone; main pastes
}

function hideOverlayLocal(): void {
	paletteEl.classList.add("hidden");
	flashEl.classList.add("hidden");
}

// --- events -----------------------------------------------------------------

/**
 * Edit-key fallback: WKWebView routes Cmd+C/V/X/A through NSResponder
 * selectors that need a menu; even with the menu wired, some builds don't
 * reach the webview. Handle explicitly so clipboard editing always works.
 */
async function handleEditKey(key: string, focused: boolean): Promise<void> {
	if (key === "a" && focused) {
		input.select();
		return;
	}
	if (key === "c" || key === "x") {
		const sel = input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0);
		if (!sel) return;
		await rpc.request.writeClipboard({ text: sel });
		if (key === "x" && focused) {
			const start = input.selectionStart ?? 0;
			input.setRangeText("", start, input.selectionEnd ?? 0, "end");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		}
		return;
	}
	if (key === "v" && focused) {
		const { text } = await rpc.request.readClipboard({});
		if (!text) return;
		const start = input.selectionStart ?? input.value.length;
		const end = input.selectionEnd ?? start;
		input.setRangeText(text, start, end, "end");
		input.dispatchEvent(new Event("input", { bubbles: true }));
	}
}

input.addEventListener("input", () => {
	query = input.value;
	nav = { ...INITIAL_NAV };
	suggestionIdx = -1; // fresh typing clears any arrow selection
	if (query.startsWith("/")) {
		renderCommands(suggestionsFor(query));
		syncHeight();
		return; // don't let the captures refresh wipe command suggestions
	}
	clearThemePreview();
	render();
	syncHeight();
	void refresh();
});

listEl.addEventListener("mouseleave", clearThemePreview);

listEl.addEventListener("scroll", () => {
	const nearBottom =
		listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 40;
	if (nearBottom && !allLoaded) void loadMore();
});

document.addEventListener("keydown", (e) => {
	const mod = e.metaKey || e.ctrlKey;
	if (mod && ["c", "x", "v", "a"].includes(e.key.toLowerCase())) {
		void handleEditKey(e.key.toLowerCase(), document.activeElement === input);
	}
	if (e.key === "Escape") {
		e.preventDefault();
		clearThemePreview();
		void rpc.request.hideOverlay({});
		return;
	}
	if (query.startsWith("/") && activeSuggestions.length > 0) {
		if (e.key === "ArrowDown") {
			e.preventDefault();
			suggestionNav(1);
			return;
		}
		if (e.key === "ArrowUp") {
			e.preventDefault();
			suggestionNav(-1);
			return;
		}
		if (e.key === "Enter") {
			e.preventDefault();
			if (runSelectedSuggestion()) return;
			// ambiguous (no selection, several hits) — do nothing rather than
			// guess or save the raw "/..." text
			return;
		}
	}
	if (e.key === "ArrowDown") {
		e.preventDefault();
		nav = moveDown(nav, visibleRows().length);
		render();
		return;
	}
	if (e.key === "ArrowUp") {
		e.preventDefault();
		nav = moveUp(nav);
		render();
		return;
	}
	if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "l") {
		e.preventDefault();
		queueMode = !queueMode;
		render();
		syncHeight();
		return;
	}
	if (e.key === "Tab") {
		e.preventDefault();
		if (query.startsWith("/")) {
			// complete the first displayed suggestion (theme queries show the
			// opposite theme, so Tab flips /light → /dark too)
			const match = suggestionsFor(query)[0];
			if (match) {
				input.value = match.cmd.trim();
				query = input.value;
				setSelectionAtEnd(input);
				render();
			}
			return;
		}
		cycleKindFilter();
		return;
	}
	if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") {
		e.preventDefault();
		if (!nav.navMode) return;
		const item = visibleRows()[nav.selected];
		if (item) void rpc.request.deleteCapture({ id: item.id }).then(refresh);
		return;
	}
	// Alt+Up/Down moves the selected row up/down in the list order
	if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
		e.preventDefault();
		if (!nav.navMode) return;
		const item = visibleRows()[nav.selected];
		if (!item) return;
		void rpc.request
			.moveCapture({
				id: item.id,
				direction: e.key === "ArrowUp" ? "up" : "down",
			})
			.then(refresh);
		return;
	}
	// Cmd+Enter in the INPUT: quick-save and keep working (no close).
	// Cmd+Enter on a selected ROW: toggle note↔todo.
	if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
		e.preventDefault();
		if (document.activeElement === input) {
			const text = input.value.trim();
			if (!text || text.startsWith("/")) return;
			const isTodo = text.startsWith("/todo ");
			const clean = isTodo ? text.slice("/todo ".length).trim() : text;
			void rpc.request
				.saveCapture({ text: clean, kind: isTodo ? "todo" : "note" })
				.then(() => {
					input.value = "";
					query = "";
					nav = { ...INITIAL_NAV };
					render();
					syncHeight();
					void refresh();
				});
		} else if (nav.navMode) {
			const item = visibleRows()[nav.selected];
			if (item) {
				void rpc.request
					.updateCapture({
						id: item.id,
						patch: { kind: item.kind === "todo" ? "note" : "todo" },
					})
					.then(refresh);
			}
		}
		return;
	}
	if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
		e.preventDefault();
		if (!nav.navMode) return;
		const item = visibleRows()[nav.selected];
		if (item) {
			void rpc.request
				.updateCapture({ id: item.id, patch: { pinned: !item.pinned } })
				.then(refresh);
		}
		return;
	}
	if (e.key === "Enter") {
		e.preventDefault();
		if (nav.navMode) {
			const item = visibleRows()[nav.selected];
			if (item) void copyOut(item.id);
		} else {
			void saveTyped();
		}
	}
});
