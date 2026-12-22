import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LspServerCatalogItem } from "@thinkrail/contracts";

interface CatalogEntry {
	id: string;
	name: string;
	description: string;
	languages: string[];
	extensions: string[];
	binary: string;
	serverKey: string;
	installerKind: "bun" | "brew" | "dotnet" | "manual";
	packages: readonly string[];
	installCommand: string;
}

const CATALOG: readonly CatalogEntry[] = [
	{
		id: "typescript",
		name: "TypeScript & JavaScript",
		description: "Type checking, imports, and IntelliSense for TS, TSX, JS, JSX, and Node.js.",
		languages: ["TypeScript", "JavaScript", "Node.js", "React"],
		extensions: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"],
		binary: "typescript-language-server",
		serverKey: "ts",
		installerKind: "bun",
		packages: ["typescript", "typescript-language-server"],
		installCommand: "bun add -g typescript typescript-language-server",
	},
	{
		id: "angular",
		name: "Angular Language Service",
		description: "Template diagnostics, component bindings, and directive completion for Angular.",
		languages: ["Angular", "HTML"],
		extensions: [".ts", ".html"],
		binary: "ngserver",
		serverKey: "html",
		installerKind: "bun",
		packages: ["@angular/language-server"],
		installCommand: "bun add -g @angular/language-server",
	},
	{
		id: "vue",
		name: "Vue (Volar)",
		description: "Single-file component (.vue) diagnostics, template types, and completions.",
		languages: ["Vue"],
		extensions: [".vue"],
		binary: "vue-language-server",
		serverKey: "vue",
		installerKind: "bun",
		packages: ["@vue/language-server"],
		installCommand: "bun add -g @vue/language-server",
	},
	{
		id: "svelte",
		name: "Svelte Language Server",
		description: "Compiler diagnostics, script/style intelligence, and completions for .svelte.",
		languages: ["Svelte"],
		extensions: [".svelte"],
		binary: "svelteserver",
		serverKey: "svelte",
		installerKind: "bun",
		packages: ["svelte-language-server"],
		installCommand: "bun add -g svelte-language-server",
	},
	{
		id: "astro",
		name: "Astro Language Server",
		description: "Frontmatter, JSX-like template diagnostics, and completions for .astro files.",
		languages: ["Astro"],
		extensions: [".astro"],
		binary: "astro-ls",
		serverKey: "astro",
		installerKind: "bun",
		packages: ["@astrojs/language-server"],
		installCommand: "bun add -g @astrojs/language-server",
	},
	{
		id: "web",
		name: "HTML, CSS, SCSS & JSON",
		description: "VS Code extracted language servers for HTML, CSS, SCSS, Less, and JSON.",
		languages: ["HTML", "CSS", "SCSS", "Less", "JSON"],
		extensions: [".html", ".css", ".scss", ".less", ".json"],
		binary: "vscode-html-language-server",
		serverKey: "html",
		installerKind: "bun",
		packages: ["vscode-langservers-extracted"],
		installCommand: "bun add -g vscode-langservers-extracted",
	},
	{
		id: "python",
		name: "Python (Pyright)",
		description:
			"Static type checking, imports, and completions for Python, FastAPI, Django & Conda.",
		languages: ["Python", "FastAPI", "Django", "Flask", "Conda"],
		extensions: [".py"],
		binary: "pyright-langserver",
		serverKey: "python",
		installerKind: "bun",
		packages: ["pyright"],
		installCommand: "bun add -g pyright",
	},
	{
		id: "php",
		name: "PHP & Laravel (Intelephense)",
		description: "Full PHP & Laravel/Blade symbol resolution, diagnostics, and completions.",
		languages: ["PHP", "Laravel", "Blade"],
		extensions: [".php", ".blade.php"],
		binary: "intelephense",
		serverKey: "php",
		installerKind: "bun",
		packages: ["intelephense"],
		installCommand: "bun add -g intelephense",
	},
	{
		id: "kotlin",
		name: "Kotlin Language Server",
		description: "Gradle/JVM diagnostics, smart completions, and navigation for Kotlin.",
		languages: ["Kotlin", "Gradle"],
		extensions: [".kt", ".kts", ".gradle"],
		binary: "kotlin-language-server",
		serverKey: "kotlin",
		installerKind: "brew",
		packages: ["kotlin-language-server"],
		installCommand: "brew install kotlin-language-server",
	},
	{
		id: "java",
		name: "Java & Spring Boot (JDT.LS)",
		description: "Eclipse JDT Language Server for Java, Maven, Gradle, and Spring Boot.",
		languages: ["Java", "Spring Boot"],
		extensions: [".java"],
		binary: "jdtls",
		serverKey: "java",
		installerKind: "brew",
		packages: ["jdtls"],
		installCommand: "brew install jdtls",
	},
	{
		id: "go",
		name: "Go (gopls)",
		description: "Official Go language server for Go modules, Gin, Fiber, Echo & Goravel.",
		languages: ["Go", "Goravel"],
		extensions: [".go"],
		binary: "gopls",
		serverKey: "go",
		installerKind: "brew",
		packages: ["gopls"],
		installCommand: "brew install gopls",
	},
	{
		id: "rust",
		name: "Rust (rust-analyzer)",
		description: "Cargo workspace diagnostics, macro expansion, and completions for Rust & Loco.",
		languages: ["Rust", "Loco", "Axum"],
		extensions: [".rs"],
		binary: "rust-analyzer",
		serverKey: "rust",
		installerKind: "brew",
		packages: ["rust-analyzer"],
		installCommand: "brew install rust-analyzer",
	},
	{
		id: "csharp",
		name: "C# / .NET (csharp-ls)",
		description:
			"Roslyn-powered diagnostics, imports, and completions for C#, .NET, ASP.NET, and Razor.",
		languages: ["C#", ".NET", "ASP.NET", "Razor"],
		extensions: [".cs", ".razor", ".cshtml", ".csproj"],
		binary: "csharp-ls",
		serverKey: "csharp",
		installerKind: "dotnet",
		packages: ["csharp-ls"],
		installCommand: "dotnet tool install --global csharp-ls",
	},
	{
		id: "clangd",
		name: "C / C++ (clangd)",
		description: "LLVM clangd language server for C, C++, and header files.",
		languages: ["C", "C++"],
		extensions: [".c", ".cpp", ".cc", ".h", ".hpp"],
		binary: "clangd",
		serverKey: "clangd",
		installerKind: "manual",
		packages: [],
		installCommand: "xcode-select --install",
	},
	{
		id: "yaml",
		name: "YAML Language Server",
		description: "Schema validation and syntax diagnostics for YAML & Docker Compose files.",
		languages: ["YAML"],
		extensions: [".yaml", ".yml"],
		binary: "yaml-language-server",
		serverKey: "yaml",
		installerKind: "bun",
		packages: ["yaml-language-server"],
		installCommand: "bun add -g yaml-language-server",
	},
	{
		id: "toml",
		name: "TOML (Taplo)",
		description: "Validation and schema support for Cargo.toml, pyproject.toml, and config files.",
		languages: ["TOML"],
		extensions: [".toml"],
		binary: "taplo",
		serverKey: "toml",
		installerKind: "brew",
		packages: ["taplo"],
		installCommand: "brew install taplo",
	},
];

export function resolveLspBinary(bin: string): string | undefined {
	const direct = Bun.which(bin);
	if (direct) return direct;
	const extraDirs = [
		join(homedir(), ".bun", "bin"),
		join(homedir(), ".cargo", "bin"),
		join(homedir(), ".local", "bin"),
		join(homedir(), ".dotnet", "tools"),
		"/opt/homebrew/bin",
		"/usr/local/bin",
	];
	for (const dir of extraDirs) {
		const candidate = join(dir, bin);
		if (existsSync(candidate)) return candidate;
	}
	return undefined;
}

function toCatalogItem(
	entry: CatalogEntry,
	runningKeys: ReadonlySet<string>,
): LspServerCatalogItem {
	const resolvedPath = resolveLspBinary(entry.binary);
	const installed = resolvedPath !== undefined;
	const hasBrew = process.platform === "darwin" && resolveLspBinary("brew") !== undefined;
	const hasDotnet = resolveLspBinary("dotnet") !== undefined;
	const canInstall =
		entry.installerKind === "bun" ||
		(entry.installerKind === "brew" && hasBrew) ||
		(entry.installerKind === "dotnet" && hasDotnet);
	const canUninstall =
		installed &&
		(entry.installerKind === "bun" ||
			(entry.installerKind === "brew" && hasBrew) ||
			(entry.installerKind === "dotnet" && hasDotnet));
	return {
		id: entry.id,
		name: entry.name,
		description: entry.description,
		languages: [...entry.languages],
		extensions: [...entry.extensions],
		binary: entry.binary,
		installed,
		...(resolvedPath ? { resolvedPath } : {}),
		running: runningKeys.has(entry.serverKey),
		installerKind: entry.installerKind,
		installCommand: entry.installCommand,
		canInstall,
		canUninstall,
	};
}

export function listLspCatalog(runningKeys: ReadonlySet<string>): LspServerCatalogItem[] {
	return CATALOG.map((entry) => toCatalogItem(entry, runningKeys));
}

async function runInstallerCommand(cmd: string[]): Promise<{ ok: boolean; output: string }> {
	const proc = Bun.spawn(cmd, {
		stdout: "pipe",
		stderr: "pipe",
		env: {
			...process.env,
			PATH: `${join(homedir(), ".bun", "bin")}:${join(homedir(), ".dotnet", "tools")}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}`,
		},
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	const output = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
	return { ok: code === 0, output };
}

export async function installLspServer(
	id: string,
	runningKeys: ReadonlySet<string>,
): Promise<{ ok: boolean; output: string; item: LspServerCatalogItem }> {
	const entry = CATALOG.find((c) => c.id === id);
	if (!entry) throw new Error(`Unknown LSP catalog entry: ${id}`);

	if (entry.installerKind === "manual") {
		return {
			ok: false,
			output: `Manual installation required: ${entry.installCommand}`,
			item: toCatalogItem(entry, runningKeys),
		};
	}

	const cmd =
		entry.installerKind === "bun"
			? [resolveLspBinary("bun") ?? "bun", "add", "-g", ...entry.packages]
			: entry.installerKind === "dotnet"
				? [resolveLspBinary("dotnet") ?? "dotnet", "tool", "install", "--global", ...entry.packages]
				: [resolveLspBinary("brew") ?? "brew", "install", ...entry.packages];

	const result = await runInstallerCommand(cmd);
	return {
		...result,
		item: toCatalogItem(entry, runningKeys),
	};
}

export async function uninstallLspServer(
	id: string,
	runningKeys: ReadonlySet<string>,
): Promise<{ ok: boolean; output: string; item: LspServerCatalogItem }> {
	const entry = CATALOG.find((c) => c.id === id);
	if (!entry) throw new Error(`Unknown LSP catalog entry: ${id}`);

	if (entry.installerKind === "manual") {
		return {
			ok: false,
			output: "System-managed binary cannot be uninstalled from ThinkRail.",
			item: toCatalogItem(entry, runningKeys),
		};
	}

	const cmd =
		entry.installerKind === "bun"
			? [resolveLspBinary("bun") ?? "bun", "remove", "-g", ...entry.packages]
			: entry.installerKind === "dotnet"
				? [
						resolveLspBinary("dotnet") ?? "dotnet",
						"tool",
						"uninstall",
						"--global",
						...entry.packages,
					]
				: [resolveLspBinary("brew") ?? "brew", "uninstall", ...entry.packages];

	const result = await runInstallerCommand(cmd);
	return {
		...result,
		item: toCatalogItem(entry, runningKeys),
	};
}
