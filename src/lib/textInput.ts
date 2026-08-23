/**
 * textInput fork with clipboard paste (Cmd+V).
 *
 * Upstream's `electrobun/main/ui` textInput has no paste handling — its pure
 * edit reducer can't reach the clipboard. Editing runs through our pure
 * `createEditHandler` (see editHandler.ts, which carries the tests); this file
 * only wires rendering. Drop when upstream ships native paste.
 */
import { cleanup, live, signal } from "electrobun/main/ui";
import { liveScope } from "../../.hutch/devkit/api/sdks/main/ui/reactive";
import { ui, getUiContext, type Reactive } from "electrobun/main/ui";
import { createEditHandler } from "./editHandler";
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

export function textInput(props: TextInputProps): number {
	const ctx = getUiContext();
	const size = props.size ?? 14;
	const color = props.color ?? "#e4e4f0";
	const placeholder = props.placeholderColor ?? "#616178";
	const caretColor = props.caretColor ?? "#e4e4f0";

	const [blinkOn, setBlinkOn] = signal(true);

	let id = 0;
	const focused = () => ctx.focusedId() === id;

	const handler = createEditHandler({
		value: props.value,
		onInput: props.onInput,
		onSubmit: props.onSubmit,
		readClipboard: () => Utils.clipboardReadText(),
	});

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

	id = ui.row(
		{
			focusable: true,
			onKeyDown: (e) => handler.handleKey(e),
			onTextInput: (text) => {
				handler.handleKey({ keyCode: 0, modifiers: 0, isRepeat: false, chars: text });
				return true;
			},
			onClick: () => ctx.setFocused(id),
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
			// Placeholder: empty text node has zero width, so this only occupies
			// space while the value is empty.
			ui.text(
				live(() =>
					props.value().length === 0 && props.placeholder ? props.placeholder : "",
				),
				{ size, color: placeholder },
			);
			// Reactive segments: must track props.value(), otherwise external
			// writes (paste) update state but not the display.
			ui.text(live(() => props.value().slice(0, handler.caret())), {
				size,
				color,
			});
			ui.box({
				width: Math.max(1.5, size / 9),
				height: size + 2,
				bg: live(() =>
					focused() && blinkOn() ? caretColor : "#00000000",
				),
			});
			ui.text(live(() => props.value().slice(handler.caret())), {
				size,
				color,
			});
		},
	);

	// Blink only while focused; an idle unfocused input never dirties the tree.
	liveScope(() => {
		if (!focused()) {
			setBlinkOn(true);
			return;
		}
		const timer = setInterval(() => setBlinkOn((v) => !v), 530);
		cleanup(() => clearInterval(timer));
	});

	if (props.autofocus) {
		ctx.setFocused(id);
	}

	return id;
}
