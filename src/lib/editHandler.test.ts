import { describe, expect, test } from "bun:test";
import { createEditHandler, Mod, PASTE_KEY } from "./editHandler";

function mount(initial = "", clipboard: string | null = null) {
	let value = initial;
	let submitted: string | null = null;
	const handler = createEditHandler({
		value: () => value,
		onInput: (next) => {
			value = next;
		},
		onSubmit: (v) => {
			submitted = v;
		},
		readClipboard: () => clipboard,
	});
	return {
		handler,
		get value() {
			return value;
		},
		get submitted() {
			return submitted;
		},
	};
}

const key = (keyCode: number, modifiers = 0, chars?: string) => ({
	keyCode,
	modifiers,
	isRepeat: false,
	chars,
});

// macOS virtual key codes
const K = { h: 4, i: 34, b: 11, m: 46, v: 0x09 };

describe("edit handler", () => {
	test("typing appends and updates caret", () => {
		const s = mount();
		s.handler.handleKey(key(K.h));
		s.handler.handleKey(key(K.i));
		expect(s.value).toBe("hi");
		expect(s.handler.caret()).toBe(2);
	});

	test("paste inserts clipboard content at caret", () => {
		const s = mount("", "pasted text");
		s.handler.handleKey(key(K.v, Mod.Cmd));
		expect(s.value).toBe("pasted text");
	});

	test("paste inserts mid-string", () => {
		const s = mount("ab", "[X]");
		s.handler.handleKey(key(123)); // Left arrow → caret between a|b
		s.handler.handleKey(key(PASTE_KEY, Mod.Cmd));
		expect(s.value).toBe("a[X]b");
		expect(s.handler.caret()).toBe(4);
	});

	test("paste also recognized via chars field (non-mac keycodes)", () => {
		const s = mount("", "zz");
		s.handler.handleKey(key(0x56, Mod.Cmd, "v")); // Windows-style VK_V
		expect(s.value).toBe("zz");
	});

	test("empty clipboard paste is a no-op", () => {
		const s = mount("keep", null);
		s.handler.handleKey(key(K.v, Mod.Cmd));
		expect(s.value).toBe("keep");
	});

	test("plain v still types; repeat cmd+v ignored", () => {
		const s = mount();
		s.handler.handleKey(key(K.v, 0, "v"));
		expect(s.value).toBe("v");
		s.handler.handleKey(key(K.v, Mod.Cmd, "v"));
		expect(s.value).toBe("v"); // isRepeat dropped
	});

	test("unhandled keys pass through for list navigation", () => {
		const s = mount();
		expect(s.handler.handleKey(key(125))).toBe(false); // Down arrow
	});

	test("enter submits current value", () => {
		const s = mount();
		s.handler.handleKey(key(K.b));
		s.handler.handleKey(key(K.m));
		s.handler.handleKey(key(36)); // Return
		expect(s.submitted).toBe("bm");
	});
});
