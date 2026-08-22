/**
 * textInput fork with clipboard paste (Cmd+V / Ctrl+V).
 *
 * Upstream's `electrobun/main/ui` textInput has no paste handling — its pure
 * edit reducer can't reach the clipboard. This copy adds it at the key-event
 * layer. Everything else mirrors upstream; drop this file when upstream ships
 * native paste.
 */
import { cleanup, inert, live, signal } from "electrobun/main/ui";
import {
	applyEditKey,
	Mod,
	ui,
	getUiContext,
	type KeyEventInfo,
	type Reactive,
} from "electrobun/main/ui";
import { Utils } from "electrobun/main";

export interface TextInputProps {
	value: () => string;
	onInput: (next: string) => void;
	/** Enter. */
	onSubmit?: (value: string) => void;
	placeholder?: string;
	autofocus?: boolean;
	size?: number;
	grow?: Reactive<number>;
	width?: Reactive<number>;
	pad?: Reactive<number>;
	radius?: Reactive<number>;
	bg?: Reactive<string | number>;
	color?: string;
	placeholderColor?: string;
	caretColor?: string;
	border?: Reactive<number>;
	borderColor?: Reactive<string | number>;
	focusBorderColor?: Reactive<string | number>;
}

// macOS virtual key code for 'v' (upstream Key map has no letter keys)
const PASTE_KEY = 0x09;

export function textInput(props: TextInputProps): number {
	const ctx = getUiContext();
	const size = props.size ?? 14;
	const color = props.color ?? "#e4e4f0";
	const placeholder = props.placeholderColor ?? "#616178";
	const caretColor = props.caretColor ?? "#e4e4f0";

	const [caret, setCaret] = signal(inert(props.value).length);
	const [blinkOn, setBlinkOn] = signal(true);

	let id = 0;
	const focused = () => ctx.focusedId() === id;

	const unwrap = (
		v: Reactive<string | number> | undefined,
		dflt: string,
	): string | number => {
		if (v === undefined) return dflt;
		return typeof v === "object" && v !== null && "__warrenLive" in v
			? v.fn()
			: (v as string | number);
	};
	const borderColor = (): string | number =>
		focused()
			? unwrap(props.focusBorderColor, "#9d7cd8")
			: unwrap(props.borderColor, "#2a2a3e");

	function insertAtCaret(text: string): void {
		const value = inert(props.value);
		const result = applyEditKey({ value, caret: inert(caret) }, 0, 0, text);
		if (!result.handled) return;
		setCaret(result.caret);
		setBlinkOn(true);
		if (result.value !== value) props.onInput(result.value);
	}

	const handleKey = (e: KeyEventInfo): boolean => {
		if (
			e.keyCode === PASTE_KEY &&
			(e.modifiers & Mod.Cmd) !== 0 &&
			!e.isRepeat
		) {
			const clip = Utils.clipboardReadText();
			if (clip !== null && clip.length > 0) insertAtCaret(clip);
			return true;
		}
		const value = inert(props.value);
		// applyEditKey clamps the caret itself; String.slice clamps in render.
		const result = applyEditKey(
			{ value, caret: inert(caret) },
			e.keyCode,
			e.modifiers,
			e.chars,
		);
		if (!result.handled) return false;
		if (result.submit) {
			props.onSubmit?.(value);
			return true;
		}
		setCaret(result.caret);
		setBlinkOn(true);
		if (result.value !== value) props.onInput(result.value);
		return true;
	};
	const handleText = (text: string): boolean => {
		insertAtCaret(text);
		return true;
	};

	id = ui.row(
		{
			focusable: true,
			onKeyDown: handleKey,
			onTextInput: handleText,
			onClick: () => setCaret(inert(props.value).length),
			grow: props.grow,
			width: props.width,
			pad: props.pad ?? 10,
			radius: props.radius ?? 8,
			bg: props.bg ?? "#101018",
			border: props.border ?? 1,
			borderColor: live(borderColor),
			align: "center",
		},
		() => {
			const value = inert(props.value);
			const before = value.slice(0, inert(caret));
			const after = value.slice(inert(caret));
			if (value.length === 0 && props.placeholder && !focused()) {
				ui.text(props.placeholder, { size, color: placeholder });
				return;
			}
			ui.text(before || "", { size, color });
			ui.dynamic({}, () => {
				if (focused() && blinkOn()) {
					ui.box({
						width: Math.max(1, Math.round(size * 0.55)),
						height: Math.round(size * 1.35),
						radius: 1,
						bg: caretColor,
					});
				}
			});
			ui.text(after || "", { size, color });
			if (value.length === 0 && props.placeholder && focused()) {
				ui.text(props.placeholder, { size, color: placeholder });
			}
		},
	);

	// Caret blink: only while focused so idle inputs stay invalidation-free.
	const blinkTimer = setInterval(() => {
		if (focused()) setBlinkOn((b) => !b);
	}, 530);
	cleanup(() => clearInterval(blinkTimer));

	return id;
}
