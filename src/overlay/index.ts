/**
 * Overlay webview: real DOM input (native text editing, IME, paste, undo —
 * all provided by WebKit), talking to the main process over Electrobun RPC.
 */
import { Electroview } from "electrobun/view";

export interface CaptureItemDTO {
	id: string;
	text: string;
	source: string;
	createdAt: number;
}

type OverlayRPC = {
	bun: {
		requests: {
			saveCapture: { params: { text: string }; response: { ok: boolean } };
			listCaptures: {
				params: { query: string };
				response: { items: CaptureItemDTO[] };
			};
			deleteCapture: { params: { id: string }; response: { ok: boolean } };
			copyOut: { params: { id: string }; response: { ok: boolean } };
			hideOverlay: { params: {}; response: { ok: boolean } };
			resize: { params: { height: number }; response: { ok: boolean } };
		};
		messages: {
			setMode: {
				params: { mode: "input" | "flash"; flash?: string; status?: string };
				response: {};
			};
		};
	};
	webview: {
		requests: {};
		messages: {
			// each side declares the shared message channel from its own view
			setMode: {
				params: { mode: "input" | "flash"; flash?: string; status?: string };
				response: {};
			};
		};
	};
};

const rpc = Electroview.defineRPC<OverlayRPC>({
	maxRequestTime: 10000,
	handlers: {
		requests: {},
		messages: {
			setMode: ({ params }) => {
				if (params.status !== undefined) setStatus(params.status);
				if (params.mode === "flash") showFlash(params.flash ?? "");
				else showPalette();
			},
		},
	},
});

new Electroview({ rpc });

// --- elements ---------------------------------------------------------------

const flashEl = document.getElementById("flash")!;
const flashText = document.getElementById("flash-text")!;
const paletteEl = document.getElementById("palette")!;
const input = document.getElementById("capture-input") as HTMLInputElement;
const listEl = document.getElementById("list")!;
const statusEl = document.getElementById("status")!;
const countEl = document.getElementById("count")!;

// --- state ------------------------------------------------------------------

let items: CaptureItemDTO[] = [];
let selected = 0;
let navMode = false;
let query = "";
let listRequestId = 0;

const MAX_ROWS = 5;
// vertical gaps + padding from index.css (palette pad 10*2, border 1*2, gap 8*2)
const CHROME_FIXED = 22;
const GAP = 8;

function visibleRows(): CaptureItemDTO[] {
	const q = query.trim().toLowerCase();
	if (!q) return items.slice(0, 50);
	return items
		.filter((i) => i.text.toLowerCase().includes(q))
		.slice(0, 32);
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
	const { items: rows } = await rpc.request.listCaptures({ query: query.trim() });
	if (requestId !== listRequestId) return; // stale response
	items = rows;
	selected = Math.min(selected, Math.max(0, rows.length - 1));
	render();
	syncHeight();
}

function preview(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > 90 ? `${oneLine.slice(0, 87)}…` : oneLine;
}

function render(): void {
	const rows = visibleRows();
	countEl.textContent = `${rows.length} items`;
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
		row.className = `row${navMode && selected === index ? " selected" : ""}`;
		const text = document.createElement("div");
		text.className = "text";
		text.textContent = preview(item.text);
		const meta = document.createElement("div");
		meta.className = "meta";
		meta.textContent =
			item.source + (navMode && selected === index ? " · ⏎ copy · ⌘⌫ delete" : "");
		row.append(text, meta);
		row.addEventListener("click", () => {
			selected = index;
			navMode = true;
			render();
		});
		row.addEventListener("dblclick", () => void copyOut(item.id));
		listEl.appendChild(row);
	});
	// keep selection in view
	const sel = listEl.children[selected] as HTMLElement | undefined;
	sel?.scrollIntoView({ block: "nearest" });
}

function setStatus(status: string): void {
	statusEl.textContent = status;
}

function showPalette(): void {
	flashEl.classList.add("hidden");
	paletteEl.classList.remove("hidden");
	input.value = "";
	query = "";
	selected = 0;
	navMode = false;
	input.focus();
	void refresh();
}

function showFlash(message: string): void {
	paletteEl.classList.add("hidden");
	flashEl.classList.remove("hidden");
	flashText.textContent = message;
}

async function saveTyped(): Promise<void> {
	const text = input.value.trim();
	if (!text) return;
	await rpc.request.saveCapture({ text });
	await rpc.request.hideOverlay({});
}

async function copyOut(id: string): Promise<void> {
	await rpc.request.copyOut({ id });
	showFlash("copied ✓");
}

// --- events -----------------------------------------------------------------

input.addEventListener("input", () => {
	query = input.value;
	selected = 0;
	navMode = false;
	render();
	syncHeight();
	void refresh();
});

document.addEventListener("keydown", (e) => {
	if (e.key === "Escape") {
		e.preventDefault();
		void rpc.request.hideOverlay({});
		return;
	}
	if (e.key === "ArrowDown") {
		e.preventDefault();
		selected = Math.min(visibleRows().length - 1, selected + 1);
		navMode = true;
		render();
		return;
	}
	if (e.key === "ArrowUp") {
		e.preventDefault();
		selected = Math.max(0, selected - 1);
		if (selected <= 0) navMode = false;
		render();
		return;
	}
	if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") {
		e.preventDefault();
		if (!navMode) return;
		const item = visibleRows()[selected];
		if (item) void rpc.request.deleteCapture({ id: item.id }).then(refresh);
		return;
	}
	if (e.key === "Enter") {
		e.preventDefault();
		if (navMode) {
			const item = visibleRows()[selected];
			if (item) void copyOut(item.id);
		} else {
			void saveTyped();
		}
	}
});
