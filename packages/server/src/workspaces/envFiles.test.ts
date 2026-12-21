import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyLocalEnvFiles, isEnvFileName } from "./envFiles";

const dirs: string[] = [];

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("isEnvFileName", () => {
	test("matches local env variants and skips templates", () => {
		expect(isEnvFileName(".env")).toBe(true);
		expect(isEnvFileName(".env.local")).toBe(true);
		expect(isEnvFileName(".env.development.local")).toBe(true);
		expect(isEnvFileName(".env.staging")).toBe(true);
		expect(isEnvFileName(".env.example")).toBe(false);
		expect(isEnvFileName(".env.sample")).toBe(false);
		expect(isEnvFileName(".env.template")).toBe(false);
		expect(isEnvFileName(".env.local.example")).toBe(false);
		expect(isEnvFileName("env.txt")).toBe(false);
		expect(isEnvFileName(".env.")).toBe(false);
	});
});

describe("copyLocalEnvFiles", () => {
	test("dynamically copies root and nested sub-app env files with 0600 permissions", () => {
		const src = tempDir("tr-env-src-");
		const dst = tempDir("tr-env-dst-");
		const outside = tempDir("tr-env-outside-");

		mkdirSync(join(src, "whatsapp-api"), { recursive: true });
		mkdirSync(join(src, "android"), { recursive: true });
		mkdirSync(join(src, "node_modules", "pkg"), { recursive: true });
		mkdirSync(join(dst, "whatsapp-api"), { recursive: true });

		writeFileSync(join(src, ".env"), "ROOT=1\n");
		writeFileSync(join(src, ".env.example"), "ROOT=\n");
		writeFileSync(join(src, "whatsapp-api", ".env"), "API_PORT=3000\n");
		writeFileSync(join(src, "android", ".env.local"), "ANDROID=1\n");
		writeFileSync(join(src, "node_modules", "pkg", ".env"), "NO=1\n");
		writeFileSync(join(outside, "secret.env"), "OUTSIDE=1\n");
		symlinkSync(join(outside, "secret.env"), join(src, ".env.escape"));

		// Existing file in target must not be overwritten.
		writeFileSync(join(dst, ".env"), "EXISTING=1\n");

		const copied = copyLocalEnvFiles(src, dst);
		expect(copied).toEqual([join("android", ".env.local"), join("whatsapp-api", ".env")]);
		expect(readFileSync(join(dst, ".env"), "utf8")).toBe("EXISTING=1\n");
		expect(readFileSync(join(dst, "whatsapp-api", ".env"), "utf8")).toBe("API_PORT=3000\n");
		expect(readFileSync(join(dst, "android", ".env.local"), "utf8")).toBe("ANDROID=1\n");
		if (process.platform !== "win32") {
			expect(statSync(join(dst, "whatsapp-api", ".env")).mode & 0o777).toBe(0o600);
		}
	});
});
