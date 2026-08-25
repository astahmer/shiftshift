/**
 * Persisted settings (~/.local/share/shiftshift/settings.json).
 * Plain synchronous module — values are tiny and read at boot.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_THEME, normalizeTheme, type ThemeId } from "./themes";

export interface AtprotoSettings {
	pdsUrl: string;
	handle: string;
	/** Dev-only legacy auth until OAuth lands. Never logged. */
	appPassword?: string;
	spaceDid?: string;
}

export interface Settings {
	/** Auto-capture anything copied to the system clipboard. */
	clipboardWatch: boolean;
	/**
	 * Selection capture behavior:
	 *  - "confirm" (default): grabbed text lands in the input; Enter saves.
	 *  - "instant": saved immediately with a toast.
	 */
	selectionMode: "confirm" | "instant";
	/** UI theme (see src/themes.ts). Legacy "dark"/"light" values are
	 *  normalized to real theme ids on load. */
	theme: ThemeId;
	/** Copy-out leaves the overlay open for queue processing (Cmd+L). */
	stayOpenOnCopy: boolean;
	/** Simulate Cmd+V into the previous app after copy-out. */
	autoPasteBack: boolean;
	/** Encrypt remote (atproto/s3) record bodies with this passphrase. */
	encryptPassphrase?: string;
	/** Set once a selection grab has provably worked (hides setup hints). */
	a11yFunctional?: boolean;
	backend: "local" | "atproto" | "s3";
	/** Reusable text templates, shown by /tpl and copied on selection. */
	snippets?: Array<{ name: string; text: string }>;
	atproto?: AtprotoSettings;
	s3?: {
		endpoint: string;
		bucket: string;
		region: string;
		accessKeyId: string;
		secretAccessKey: string;
		prefix?: string;
	};
}

export const DEFAULT_SETTINGS: Settings = {
	clipboardWatch: true,
	selectionMode: "confirm",
	theme: DEFAULT_THEME,
	stayOpenOnCopy: false,
	autoPasteBack: false,
	backend: "local",
};

export function settingsPath(base?: string): string {
	return join(base ?? join(homedir(), ".local", "share", "shiftshift"), "settings.json");
}

export function loadSettings(path = settingsPath()): Settings {
	if (!existsSync(path)) return { ...DEFAULT_SETTINGS, theme: DEFAULT_THEME };
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Settings>;
		return { ...DEFAULT_SETTINGS, ...parsed, theme: normalizeTheme(parsed.theme) };
	} catch (e) {
		console.error("[shiftshift] failed to read settings, using defaults:", e);
		return { ...DEFAULT_SETTINGS };
	}
}

export function saveSettings(settings: Settings, path = settingsPath()): void {
	const dir = join(path, "..");
	mkdirSync(dir, { recursive: true });
	writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
}
