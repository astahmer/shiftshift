export default {
	scripts: {
		install: ["hutch", "install", "--frozen-lockfile"],
		// `hutch start` = dev mode + plist/sign patch watcher (see scripts/start.ts;
		// cottontail's shell can't background with `&`). postWrap in
		// electrobun.config.ts also patches every rebuild automatically.
		start: ["bun", "scripts/start.ts"],
		dev: ["hutch", "electrobun", "dev", "--watch"],
		// array = exact argv (no shell chaining), so build uses a $ string
		build: `hutch electrobun build --env=stable && bun scripts/patch-macos-plist.ts`,
		"build:canary": ["hutch", "electrobun", "build", "--env=canary"],
	},
	electrobun: {
		version: "2.0.1",
	},
};
