/**
 * Markdown export/import — the git-friendly backend complement: dump
 * captures to a folder as .md files (YAML-ish header + body), or re-import
 * them. One file per capture; filename = `<id>.md` so imports are idempotent.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import type { CaptureItem, CaptureKind, CaptureSource } from "./store/types";

export interface ExportMeta {
	id: string;
	kind: CaptureKind;
	source: CaptureSource;
	app: string | null;
	createdAt: number;
	pinned?: boolean;
	done?: boolean;
}

export function toMarkdown(item: CaptureItem): string {
	const meta = Object.entries({
		id: item.id,
		kind: item.kind,
		source: item.source,
		app: item.app ?? "",
		createdAt: String(item.createdAt),
		pinned: item.pinned ? "true" : "",
		done: item.done ? "true" : "",
	})
		.filter(([, v]) => v !== "")
		.map(([k, v]) => `${k}: ${v}`)
		.join("\n");
	return `---\n${meta}\n---\n\n${item.text}\n`;
}

export function fromMarkdown(raw: string): CaptureItem | null {
	const m = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/.exec(raw);
	if (!m) return null;
	const [, header, body] = m;
	const fields: Record<string, string> = {};
	for (const line of header!.split("\n")) {
		const idx = line.indexOf(": ");
		if (idx > 0) fields[line.slice(0, idx)] = line.slice(idx + 2);
	}
	if (!fields.id) return null;
	return {
		id: fields.id,
		kind: (fields.kind as CaptureKind) ?? "note",
		text: body!.replace(/\n$/, ""),
		source: (fields.source as CaptureSource) ?? "typed",
		app: fields.app || null,
		createdAt: Number(fields.createdAt ?? 0),
		pinned: fields.pinned === "true",
		done: fields.done === "true",
	};
}

/** Write every capture into `dir` as <id>.md. Returns count written. */
export function exportAll(
	items: CaptureItem[],
	dir: string,
): Effect.Effect<number, Error> {
	return Effect.try({
		try: () => {
			Bun.spawnSync(["mkdir", "-p", dir]);
			for (const item of items) {
				const existing = join(dir, `${item.id}.md`);
				let raw = "";
				try {
					raw = readFileSync(existing, "utf8");
				} catch {}
				// never overwrite edits made on the file side
				if (raw) continue;
				Bun.write(existing, toMarkdown(item));
			}
			return items.length;
		},
		catch: (cause) => new Error(`export failed: ${String(cause)}`),
	});
}

/** Read every *.md in `dir`; returns parsed captures (skips unparsable). */
export function importAll(
	dir: string,
): Effect.Effect<CaptureItem[], Error> {
	return Effect.try({
		try: () => {
			const out: CaptureItem[] = [];
			for (const f of readdirSync(dir)) {
				if (!f.endsWith(".md")) continue;
				const parsed = fromMarkdown(readFileSync(join(dir, f), "utf8"));
				if (parsed) out.push(parsed);
			}
			out.sort((a, b) => b.createdAt - a.createdAt);
			return out;
		},
		catch: (cause) => new Error(`import failed: ${String(cause)}`),
	});
}
