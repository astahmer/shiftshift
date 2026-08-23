/**
 * Pure key-edit handler for the capture input: typing, Cmd+V paste-at-caret,
 * Enter submit. No UI/window dependencies — fully unit-testable.
 *
 * Key codes are macOS virtual key codes (Warren's native events carry those).
 * `readClipboard` is injected so tests can simulate the clipboard.
 */
import {
	applyEditKey,
	Mod,
} from "../../.hutch/devkit/api/sdks/main/ui/keymap";

export { Mod };

/** macOS virtual key code for 'v' (upstream Key map has no letter keys). */
export const PASTE_KEY = 0x09;

export interface KeyEventLike {
	keyCode: number;
	modifiers: number;
	isRepeat: boolean;
	chars?: string;
}

export interface EditHandlerDeps {
	value: () => string;
	onInput: (next: string) => void;
	onSubmit?: (value: string) => void;
	readClipboard: () => string | null;
}

export interface EditState {
	caret: number;
}

export function createEditHandler(deps: EditHandlerDeps) {
	let caret = deps.value().length;

	const insertAtCaret = (text: string): void => {
		const value = deps.value();
		const result = applyEditKey({ value, caret }, 0, 0, text);
		if (!result.handled) return;
		caret = result.caret;
		if (result.value !== value) deps.onInput(result.value);
	};

	return {
		/** Current caret (exposed for assertions/tests). */
		get caret(): number {
			return caret;
		},
		handleKey(e: KeyEventLike): boolean {
			const cmdV =
				(e.modifiers & Mod.Cmd) !== 0 &&
				!e.isRepeat &&
				(e.keyCode === PASTE_KEY || e.chars?.toLowerCase() === "v");
			if (cmdV) {
				const clip = deps.readClipboard();
				if (clip !== null && clip.length > 0) insertAtCaret(clip);
				return true;
			}
			const value = deps.value();
			const result = applyEditKey(
				{ value, caret },
				e.keyCode,
				e.modifiers,
				e.chars,
			);
			if (!result.handled) return false;
			if (result.submit) {
				deps.onSubmit?.(value);
				return true;
			}
			caret = result.caret;
			if (result.value !== value) deps.onInput(result.value);
			return true;
		},
	};
}
