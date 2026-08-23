import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEFAULT_SETTINGS,
	loadSettings,
	saveSettings,
	settingsPath,
} from "./settings";

function tmpDir() {
	return mkdtempSync(join(tmpdir(), "shiftshift-settings-"));
}

describe("settings", () => {
	test("missing file yields defaults", () => {
		const s = loadSettings(join(tmpDir(), "settings.json"));
		expect(s).toEqual(DEFAULT_SETTINGS);
	});

	test("save → load roundtrip preserves overrides + defaults", () => {
		const dir = tmpDir();
		const path = settingsPath(dir);
		saveSettings(
			{ ...DEFAULT_SETTINGS, clipboardWatch: false, dedupeWindowMs: 5000 },
			path,
		);
		const s = loadSettings(path);
		expect(s.clipboardWatch).toBe(false);
		expect(s.dedupeWindowMs).toBe(5000);
		expect(s.backend).toBe("local");
	});

	test("corrupt file falls back to defaults", () => {
		const dir = tmpDir();
		const path = settingsPath(dir);
		require("node:fs").writeFileSync(path, "{ not json");
		const s = loadSettings(path);
		expect(s).toEqual(DEFAULT_SETTINGS);
	});
});
