export default {
	scripts: {
		install: ["hutch", "install", "--frozen-lockfile"],
		// `hutch start` = dev mode + Info.plist patcher (Retina crispness).
		// Plain `hutch electrobun dev` skips the patch and looks blurry on Retina.
		start: `bun scripts/patch-macos-plist.ts --watch &
			hutch electrobun dev; kill %1 2>/dev/null`,
		dev: ["hutch", "electrobun", "dev", "--watch"],
		// array = exact argv (no shell chaining), so build uses a $ string
		build: `hutch electrobun build --env=stable && bun scripts/patch-macos-plist.ts`,
		"build:canary": ["hutch", "electrobun", "build", "--env=canary"],
	},
	electrobun: {
		version: "2.0.1",
	},
};
