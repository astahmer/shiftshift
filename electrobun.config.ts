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
