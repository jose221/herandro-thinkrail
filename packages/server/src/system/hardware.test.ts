import { expect, test } from "bun:test";
import { detectSystemHardware } from "./resources";

const GIB = 1024 * 1024 * 1024;

test("detectSystemHardware picks Metal on macOS, Direct3D on Windows, and opt-in DMA-BUF on Linux", () => {
	expect(
		detectSystemHardware({
			platform: "darwin",
			arch: "arm64",
			totalBytes: 32 * GIB,
			cpuCount: 12,
		}),
	).toEqual({
		platform: "darwin",
		arch: "arm64",
		gpuBackend: "metal",
		recommendedBrowserMode: "performance",
		recommendedMaxSandboxes: 6,
	});

	expect(
		detectSystemHardware({
			platform: "win32",
			arch: "x64",
			totalBytes: 16 * GIB,
			cpuCount: 8,
		}),
	).toEqual({
		platform: "win32",
		arch: "x64",
		gpuBackend: "direct3d",
		recommendedBrowserMode: "balanced",
		recommendedMaxSandboxes: 4,
	});

	expect(
		detectSystemHardware({
			platform: "linux",
			arch: "x64",
			totalBytes: 8 * GIB,
			cpuCount: 4,
			env: {},
		}),
	).toEqual({
		platform: "linux",
		arch: "x64",
		gpuBackend: "webkit-fallback",
		recommendedBrowserMode: "eco",
		recommendedMaxSandboxes: 2,
	});

	expect(
		detectSystemHardware({
			platform: "linux",
			arch: "x64",
			totalBytes: 64 * GIB,
			cpuCount: 16,
			env: { THINKRAIL_LINUX_ENABLE_GPU: "1" },
		}).gpuBackend,
	).toBe("webkit-dmabuf");
});
