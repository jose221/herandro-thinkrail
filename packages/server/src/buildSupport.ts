import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	builtinServerExtensions,
	resolveExtensionSkillRoots,
	STAGED_HOST_SKILLS_ROUTE,
	stagedExtensionSkillRoute,
} from "./extensions";
import { TREE_SITTER_WASM_FILES } from "./lsp/treeSitterDiagnostics";

export type DesktopRuntimeTarget =
	| "darwin-arm64"
	| "darwin-x64"
	| "linux-arm64"
	| "linux-x64"
	| "win32-x64";

export interface BundledExtensionSource {
	readonly specifier: string;
	readonly entry: string;
}

export interface StagedSkillRoot {
	readonly source: string;
	readonly route: string;
}

export interface BuildRuntimeSources {
	readonly extensions: readonly BundledExtensionSource[];
	readonly skillRoots: readonly StagedSkillRoot[];
	readonly ptyLibraries: Readonly<Record<DesktopRuntimeTarget, string>>;
	readonly trashHelpers: {
		readonly macos: string;
		readonly windows: string;
	};
	readonly treeSitterCoreWasm: string;
	readonly treeSitterGrammars: readonly string[];
}

const require = createRequire(import.meta.url);

function requiredPath(path: string): string {
	if (!existsSync(path)) throw new Error(`required runtime source is missing: ${path}`);
	return path;
}

export function resolveBuildRuntimeSources(): BuildRuntimeSources {
	const extensions = [
		"pi-spec-graph/index.ts",
		"pi-thinkrail-workflow/index.ts",
		"pi-todos/index.ts",
	].map((specifier) => ({ specifier, entry: require.resolve(specifier) }));
	const skillRoots: StagedSkillRoot[] = [
		...extensions.map((pkg) => requiredPath(join(dirname(pkg.entry), "skills"))),
		requiredPath(fileURLToPath(new URL("../skills", import.meta.url))),
	].map((source) => ({ source, route: STAGED_HOST_SKILLS_ROUTE }));
	for (const entry of builtinServerExtensions) {
		const route = stagedExtensionSkillRoute(entry.extension.name);
		for (const source of resolveExtensionSkillRoots(entry)) {
			skillRoots.push({ source: requiredPath(source), route });
		}
	}
	const ptyRelease = join(
		dirname(require.resolve("bun-pty")),
		"..",
		"rust-pty",
		"target",
		"release",
	);
	const trashLib = join(dirname(require.resolve("trash")), "lib");
	const treeSitterCoreWasm = requiredPath(require.resolve("web-tree-sitter/tree-sitter.wasm"));
	const treeSitterOutDir = join(dirname(require.resolve("tree-sitter-wasms/package.json")), "out");
	const treeSitterGrammars = TREE_SITTER_WASM_FILES.map((file) =>
		requiredPath(join(treeSitterOutDir, file)),
	);
	return {
		extensions,
		skillRoots,
		ptyLibraries: {
			"darwin-arm64": requiredPath(join(ptyRelease, "librust_pty_arm64.dylib")),
			"darwin-x64": requiredPath(join(ptyRelease, "librust_pty.dylib")),
			"linux-arm64": requiredPath(join(ptyRelease, "librust_pty_arm64.so")),
			"linux-x64": requiredPath(join(ptyRelease, "librust_pty.so")),
			"win32-x64": requiredPath(join(ptyRelease, "rust_pty.dll")),
		},
		trashHelpers: {
			macos: requiredPath(join(trashLib, "macos-trash")),
			windows: requiredPath(join(trashLib, "windows-trash.exe")),
		},
		treeSitterCoreWasm,
		treeSitterGrammars,
	};
}
