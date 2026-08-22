/**
 * shiftshift overlay — Warren UI (Cottontail UI) window.
 *
 * Hidden until invoked. Shows either the input palette (type/paste + Enter
 * saves, recent captures listed below with fuzzy filter, ArrowDown then Enter
 * copies a row out) or a brief flash toast (instant capture confirmation).
 */
import { Effect } from "effect";
import {
	inert,
	live,
	memo,
	onKey,
	signal,
	ui,
	createUIWindow,
	Key,
	Mod,
} from "electrobun/main/ui";
import { textInput } from "./lib/textInput";
import type { CaptureServiceApi } from "./capture/service";
import type { CaptureItem } from "./store/types";
import { fuzzyScore } from "./lib/fuzzy";

const theme = {
	panel: "#16161eee",
	line: "#2a2a3e",
	row: "#00000000",
	rowSelected: "#262649",
	textPrimary: "#e4e4f0",
	textMuted: "#8c8ca8",
	textFaint: "#616178",
	accent: "#9d7cd8",
	good: "#9ece6a",
	bad: "#f7768e",
};

const FULL_W = 620;
const ROW_H = 40;
const ROW_GAP = 2;
const MAX_VISIBLE_ROWS = 5;
const FLASH_MS = 900;
// Height bookkeeping: fixed chrome + per-row sizing so the window hugs content.
const PAD = 10;
const GAP = 8;
const INPUT_H = 52;
const FOOTER_H = 24;
const FLASH_H = 64;

function listHeight(rows: number): number {
	return rows * (ROW_H + ROW_GAP);
}

function paletteHeight(rows: number): number {
	return (
		PAD * 2 +
		INPUT_H +
		GAP +
		listHeight(Math.min(Math.max(rows, 0), MAX_VISIBLE_ROWS)) +
		GAP +
		FOOTER_H
	);
}

// --- reactive state ---------------------------------------------------------

const [query, writeQuery] = signal("");
const [selected, setSelected] = signal(0);
const [navMode, setNavMode] = signal(false); // arrow-down entered the list
const [flash, setFlash] = signal("");
const [items, setItems] = signal<CaptureItem[]>([]);
const [statusText, setStatusText] = signal("local");
// "input" = capture palette; "flash" = transient confirmation toast
const [mode, setMode] = signal<"input" | "flash">("input");

let deps: CaptureServiceApi | null = null;
let visible = false;
let flashTimer: ReturnType<typeof setTimeout> | null = null;
let lastAppliedHeight = 0;

function applyHeight(h: number): void {
	if (h === lastAppliedHeight) return;
	lastAppliedHeight = h;
	uiWindow.window.setSize(FULL_W, h);
}

function syncPaletteSize(): void {
	if (!visible || inert(mode) !== "input") return;
	applyHeight(paletteHeight(inert(filteredItems).length));
}

function setQuery(value: string) {
	writeQuery(value);
	setSelected(0);
	setNavMode(false);
	syncPaletteSize();
}

function scheduleFlashHide() {
	if (flashTimer) clearTimeout(flashTimer);
	flashTimer = setTimeout(() => {
		setFlash("");
		if (visible && inert(mode) === "flash") hide();
	}, FLASH_MS);
}

function refresh() {
	if (!deps) return;
	void Effect.runPromise(deps.list({ query: query().trim(), limit: 100 }))
		.then((rows) => {
			setItems(rows);
			syncPaletteSize();
		})
		.catch((e) => console.error("[shiftshift] list failed", e));
}

export function initPalette(service: CaptureServiceApi): void {
	deps = service;
	service.subscribe(refresh);
	refresh();
}

async function saveTyped(): Promise<boolean> {
	const text = inert(query).trim();
	if (!text || !deps) return false;
	try {
		await Effect.runPromise(
			deps.put({ text, source: "typed", kind: "note" }),
		);
		return true;
	} catch (e) {
		console.error("[shiftshift] save failed", e);
		setFlash(e instanceof Error ? e.message : "save failed");
		scheduleFlashHide();
		return false;
	}
}

const filteredItems = memo<CaptureItem[]>(() => {
	const all = items();
	const q = query().trim().toLowerCase();
	if (!q) return all.slice(0, 50);
	return all
		.map((item) => ({ item, score: fuzzyScore(q, item.text) }))
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score)
		.slice(0, 32)
		.map((x) => x.item);
});

// Follow-scroll: keep the selected row inside the viewport.
const listScroll = memo(() => {
	const visibleRows = Math.min(filteredItems().length, MAX_VISIBLE_ROWS);
	const viewport = Math.max(0, visibleRows * (ROW_H + ROW_GAP) - ROW_GAP);
	return Math.max(0, (selected() + 1) * (ROW_H + ROW_GAP) - ROW_GAP - viewport);
});


// --- window management ------------------------------------------------------

const uiWindow = await createUIWindow(
	{
		title: "shiftshift",
		width: FULL_W,
		height: paletteHeight(0),
		titleBarStyle: "hidden",
		transparent: true,
		background: "#00000000",
		alwaysOnTop: true,
	},
	paletteRoot,
);

// Clicking anywhere outside the overlay dismisses it.
uiWindow.window.on("blur", () => {
	if (visible) hide();
});

// Start hidden; the shortcut reveals us.
lastAppliedHeight = paletteHeight(0);
uiWindow.window.hide();

export function isOpen(): boolean {
	return visible;
}

/** Open the input palette centered and focused. */
export function openInput(): void {
	setMode("input");
	setQuery("");
	visible = true;
	applyHeight(paletteHeight(inert(filteredItems).length));
	uiWindow.window.show();
	uiWindow.window.activate();
	refresh();
}

/** Brief confirmation toast (used for instant selection captures). */
export function openFlash(message: string): void {
	setMode("flash");
	visible = true;
	setFlash(message);
	scheduleFlashHide();
	applyHeight(FLASH_H);
	uiWindow.window.show();
}

export function hide(): void {
	visible = false;
	setQuery("");
	setFlash("");
	uiWindow.window.hide();
}

export function toggle(): void {
	if (visible) hide();
	else openInput();
}

// --- rendering --------------------------------------------------------------

function paletteRoot(): void {
	ui.dynamic({ grow: 1 }, () => {
		// Capture the signal first, then switch children under inert(): the
		// active branch must NOT be tracked by this dynamic scope, or every
		// signal read below (incl. textInput's value sync) re-runs the whole
		// subtree and cycles.
		const m = mode();
		inert(() => {
			if (m === "flash") FlashView();
			else InputView();
		});
	});

	onKey((e) => {
		if (e.keyCode === Key.Escape) {
			hide();
			return;
		}
		if ((e.modifiers & Mod.Cmd) !== 0 && e.keyCode === Key.Backspace) {
			if (inert(navMode)) {
				deleteSelected();
			}
			return;
		}
		if (e.keyCode === Key.Down) {
			setSelected((i) => Math.min(inert(filteredItems).length - 1, i + 1));
			setNavMode(true);
		} else if (e.keyCode === Key.Up) {
			setSelected((i) => Math.max(0, i - 1));
			if (inert(selected) <= 0) setNavMode(false);
		}
	});
}

function deleteSelected(): void {
	const current = inert(filteredItems);
	const item = current[inert(selected)];
	if (!deps || !item) return;
	void Effect.runPromise(deps.remove(item.id)).then(() => refresh());
}

function FlashView(): void {
	ui.row(
		{ grow: 1, justify: "center", align: "center" },
		() => {
			ui.row(
				{
					radius: 12,
					pad: 14,
					gap: 10,
					align: "center",
					bg: theme.panel,
					border: 1,
					borderColor: theme.line,
				},
				() => {
					ui.box({ width: 8, height: 8, radius: 4, bg: theme.good });
					ui.text(live(() => flash()), { size: 14, color: theme.textPrimary });
				},
			);
		},
	);
}

function InputView(): void {
	ui.column(
		{
			grow: 1,
			pad: 10,
			gap: 8,
			radius: 14,
			bg: theme.panel,
			border: 1,
			borderColor: theme.line,
		},
		() => {
			textInput({
				value: query,
				onInput: setQuery,
				onSubmit: submit,
				placeholder: "capture… (enter saves · ↓ browse · ⏎ copy)",
				autofocus: true,
				size: 17,
				pad: 12,
				bg: "#10101a",
				focusBorderColor: theme.accent,
			});
			ui.box(
				{
					dir: "column",
					height: live(() => listHeight(Math.min(filteredItems().length, MAX_VISIBLE_ROWS))),
					overflow: "scroll",
					scroll: live(() => listScroll()),
				},
				() => {
					ui.each(
						{ dir: "column", gap: ROW_GAP },
						filteredItems,
						(item) => item.id,
						ResultRow,
					);
				},
			);
			ui.row({ pad: 4, gap: 8, align: "center" }, () => {
				ui.text(live(() => statusText()), { size: 9, color: theme.textFaint });
				ui.spacer();
				ui.text(live(() => `${filteredItems().length} items`), {
					size: 9,
					color: theme.textFaint,
				});
			});
		},
	);
}

async function submit(): Promise<void> {
	if (!deps) return;
	if (inert(navMode)) {
		const item = inert(filteredItems)[inert(selected)];
		if (item) {
			await Effect.runPromise(deps.copyOut(item.id));
			openFlash("copied ✓");
			return;
		}
	}
	if (await saveTyped()) hide();
}

function ResultRow(entry: CaptureItem, index: () => number): void {
	ui.row(
		{
			height: ROW_H,
			pad: 8,
			gap: 10,
			radius: 8,
			align: "center",
			bg: live(() => (selected() === index() ? theme.rowSelected : theme.row)),
			onClick: () => {
				setSelected(index());
				setNavMode(true);
			},
		},
		() => {
			ui.column({ gap: 2, grow: 1 }, () => {
				ui.text(preview(entry.text), { size: 13, color: theme.textPrimary });
				ui.text(`${entry.source}`, { size: 9, color: theme.textFaint });
			});
			ui.dynamic({}, () => {
				if (selected() === index()) {
					ui.text(navMode() ? "enter copies · ⌘⌫ deletes" : "", {
						size: 9,
						color: theme.textMuted,
					});
				}
			});
		},
	);
}

function preview(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > 90 ? `${oneLine.slice(0, 87)}…` : oneLine;
}

export function setStatus(text: string): void {
	setStatusText(text);
}
