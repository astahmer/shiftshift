// Regression harness: after palette open→Escape, keystrokes MUST land in
// the previously focused app (TextEdit) with no click in between.
// Exercises the real hide() focus-handback path on the INSTALLED app.
import { $ } from "bun";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function te(): Promise<string> {
	const r = Bun.spawnSync(["osascript", "-e",
		'tell application "System Events" to tell (first application process whose name is "TextEdit") to get value of attribute "AXValue" of text area 1 of scroll area 1 of front window']);
	return r.stdout.toString().replace(/\n/g, "");
}

async function main() {
	await $`osascript -e 'tell application "TextEdit" to activate' -e 'tell application "TextEdit" to make new document' -e 'delay 0.5' -e 'tell application "TextEdit" to set text of front document to ""'`.quiet();
	await sleep(900);

	// baseline: keys reach TextEdit (retry — doc creation can lag)
	let ok = false;
	for (let i = 0; i < 3 && !ok; i++) {
		await $`osascript -e 'tell application "System Events" to keystroke "abc"'`.quiet();
		await sleep(400);
		ok = (await te()).toLowerCase().startsWith("abc");
	}
	if (!ok) {
		console.log("FAIL: baseline — TextEdit not receiving keys at all");
		process.exit(1);
	}

	// palette open → Escape
	await fetch("http://127.0.0.1:47474/test", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ action: "openInput" }),
	});
	await sleep(800);
	await $`osascript -e 'tell application "System Events" to key code 53'`.quiet();
	await sleep(600);

	// keys must land WITHOUT any click/remedy
	await $`osascript -e 'tell application "System Events" to keystroke "def"'`.quiet();
	await sleep(400);
	const finalText = await te();
	if (finalText.toLowerCase().startsWith("abcdef")) {
		console.log("PASS: keystrokes reach TextEdit after Escape ✓");
	} else {
		console.log(`FAIL: keystrokes lost after escape — doc=${JSON.stringify(finalText)}`);
		process.exit(1);
	}
}
main();
