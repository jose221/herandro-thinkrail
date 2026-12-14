import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const candidates = [
	resolve(process.cwd(), "packages/shared/src/version.ts"),
	resolve(process.cwd(), "../../packages/shared/src/version.ts"),
	resolve(here, "../../../packages/shared/src/version.ts"),
	resolve(here, "../../../../../packages/shared/src/version.ts"),
];

export function getAppVersion(): string {
	const versionFile = candidates.find((p) => existsSync(p));
	if (!versionFile) {
		throw new Error(`Could not locate packages/shared/src/version.ts`);
	}
	const raw = readFileSync(versionFile, "utf8");
	const match = /export const version\s*=\s*"([^"]+)"/.exec(raw);
	if (!match?.[1]) {
		throw new Error(`Could not read version from ${versionFile}`);
	}
	return match[1];
}
