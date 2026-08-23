import type { ElectrobunConfig } from "electrobun";

export default {
	app: {
		name: "shiftshift",
		identifier: "dev.shiftshift.app",
		version: "0.0.1",
	},
	build: {
		mainProcess: "cottontail",
		cottontail: {
			entrypoint: "src/main.ts",
		},
		views: {
			overlay: {
				entrypoint: "src/overlay/index.ts",
			},
		},
		copy: {
			"src/overlay/index.html": "views/overlay/index.html",
			"src/overlay/index.css": "views/overlay/index.css",
		},
		scripts: {
			// Patch (Retina plist key) + sign with the stable identity on every
			// rebuild — without this, dev rebuilds come out ad-hoc signed and
			// macOS drops the Accessibility grant each time.
			postWrap: "bun scripts/patch-macos-plist.ts",
		},
		mac: {
			bundleCEF: false,
		},
		linux: {
			bundleCEF: false,
		},
		win: {
			bundleCEF: false,
		},
	},
} satisfies ElectrobunConfig;
