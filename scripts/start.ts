/**
 * `hutch start` orchestrator: runs the plist/sign patcher watcher alongside
 * dev mode. Written as a process spawner because Bun.$ (cottontail shell)
 * doesn't support backgrounding with `&`.
 */
const patcher = Bun.spawn(["bun", "scripts/patch-macos-plist.ts", "--watch"], {
	stdout: "inherit",
	stderr: "inherit",
});

const dev = Bun.spawn(["hutch", "electrobun", "dev"], {
	stdio: ["inherit", "inherit", "inherit"],
});

dev.exited.then((code) => {
	patcher.kill();
	process.exit(code ?? 0);
});

process.on("SIGINT", () => {
	dev.kill();
	patcher.kill();
	process.exit(0);
});
