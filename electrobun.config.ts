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
		// bundleWGPU stays on: Warren UI renders through the GPU surface
		mac: {
			bundleCEF: false,
			bundleWGPU: true,
		},
		linux: {
			bundleCEF: false,
			bundleWGPU: true,
		},
		win: {
			bundleCEF: false,
			bundleWGPU: true,
		},
	},
} satisfies ElectrobunConfig;
