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

const DOTNET_VERSION_CACHE_TTL_MS = 10 * 60_000;
const DOTNET_FETCH_TIMEOUT_MS = 4_000;
const MAX_NUGET_CATALOG_PROBES = 12;

interface DotnetVersionCacheEntry {
	at: number;
	version: string | null;
}

const dotnetVersionCache = new Map<string, DotnetVersionCacheEntry>();
const dotnetVersionInFlight = new Map<string, Promise<string | null>>();

function dotnetSearchDirs(): string[] {
	const dirs = [
		join(homedir(), ".dotnet", "tools"),
		join(homedir(), ".dotnet"),
		"/usr/local/share/dotnet",
	];
	if (process.platform === "win32" && process.env.ProgramFiles) {
		dirs.push(join(process.env.ProgramFiles, "dotnet"));
	}
	return dirs;
}

export function resolveLspBinary(bin: string): string | undefined {
	const direct = Bun.which(bin);
	if (direct) return direct;
	const extraDirs = [
		join(homedir(), ".bun", "bin"),
		join(homedir(), ".cargo", "bin"),
		join(homedir(), ".local", "bin"),
		...dotnetSearchDirs(),
		"/opt/homebrew/bin",
		"/usr/local/bin",
	];
	const candidates = process.platform === "win32" ? [bin, `${bin}.exe`, `${bin}.cmd`] : [bin];
	for (const dir of extraDirs) {
		for (const name of candidates) {
			const candidate = join(dir, name);
			if (existsSync(candidate)) return candidate;
		}
	}
	return undefined;
}

export function parseDotnetSdkMajors(output: string): number[] {
	const majors = new Set<number>();
	for (const rawLine of output.split(/\r?\n/)) {
		const match = /^(\d+)\.\d+\.\d+/.exec(rawLine.trim());
		if (match?.[1]) {
			const major = Number.parseInt(match[1], 10);
			if (Number.isFinite(major) && major > 0) majors.add(major);
		}
	}
	return [...majors].sort((a, b) => a - b);
}

async function detectInstalledDotnetSdkMajors(): Promise<number[]> {
	const dotnetBin = resolveLspBinary("dotnet");
	if (!dotnetBin) return [];
	try {
		const proc = Bun.spawn([dotnetBin, "--list-sdks"], {
			stdout: "pipe",
			stderr: "ignore",
			windowsHide: true,
		});
		const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
		if (code !== 0) return [];
		return parseDotnetSdkMajors(stdout);
	} catch {
		return [];
	}
}

export function extractDotnetToolTfmMajor(
	packageEntries: readonly { fullName?: string }[],
): number | null {
	let best: number | null = null;
	for (const entry of packageEntries) {
		const name = entry.fullName ?? "";
		const match = /^tools\/net(\d+)\.\d+\/.*DotnetToolSettings\.xml$/i.exec(name);
		if (!match?.[1]) continue;
		const major = Number.parseInt(match[1], 10);
		if (Number.isFinite(major) && (best === null || major > best)) best = major;
	}
	return best;
}

async function fetchJsonWithTimeout(url: string): Promise<unknown> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), DOTNET_FETCH_TIMEOUT_MS);
	try {
		const res = await fetch(url, { signal: controller.signal });
		if (!res.ok) return null;
		return await res.json();
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

interface NugetRegistrationLeaf {
	catalogEntry?: {
		"@id"?: string;
		version?: string;
		listed?: boolean;
	};
}

interface NugetRegistrationPage {
	"@id"?: string;
	items?: NugetRegistrationLeaf[];
}

export async function resolveCompatibleDotnetToolVersion(
	pkg: string,
	installedMajorsOverride?: readonly number[],
): Promise<string | null> {
	const majors = installedMajorsOverride ?? (await detectInstalledDotnetSdkMajors());
	const maxSdkMajor = majors.length > 0 ? Math.max(...majors) : null;
	if (maxSdkMajor === null) return null;

	const cacheKey = `${pkg.toLowerCase()}::${maxSdkMajor}`;
	const cached = dotnetVersionCache.get(cacheKey);
	if (cached && Date.now() - cached.at < DOTNET_VERSION_CACHE_TTL_MS) {
		return cached.version;
	}
	const inflight = dotnetVersionInFlight.get(cacheKey);
	if (inflight) return inflight;

	const work = (async (): Promise<string | null> => {
		const indexUrl = `https://api.nuget.org/v3/registration5-semver1/${pkg.toLowerCase()}/index.json`;
		const indexData = (await fetchJsonWithTimeout(indexUrl)) as {
			items?: NugetRegistrationPage[];
		} | null;
		const pages = indexData?.items;
		if (!Array.isArray(pages) || pages.length === 0) return null;

		let checked = 0;
		let isLatestStable = true;
		for (let p = pages.length - 1; p >= 0 && checked < MAX_NUGET_CATALOG_PROBES; p--) {
			const page = pages[p];
			if (!page) continue;
			let leaves = page.items;
			if ((!leaves || leaves.length === 0) && page["@id"]) {
				const fullPage = (await fetchJsonWithTimeout(page["@id"])) as {
					items?: NugetRegistrationLeaf[];
				} | null;
				leaves = fullPage?.items;
			}
			if (!Array.isArray(leaves)) continue;

			for (let i = leaves.length - 1; i >= 0 && checked < MAX_NUGET_CATALOG_PROBES; i--) {
				const ce = leaves[i]?.catalogEntry;
				const version = ce?.version;
				const catalogUrl = ce?.["@id"];
				if (!version || !catalogUrl || version.includes("-") || ce?.listed === false) continue;
				checked++;
				const catalog = (await fetchJsonWithTimeout(catalogUrl)) as {
					packageEntries?: { fullName?: string }[];
				} | null;
				if (!catalog?.packageEntries) continue;
				const tfmMajor = extractDotnetToolTfmMajor(catalog.packageEntries);
				if (tfmMajor === null) continue;
				if (tfmMajor <= maxSdkMajor) {
					const resolved = isLatestStable ? null : version;
					dotnetVersionCache.set(cacheKey, { at: Date.now(), version: resolved });
					return resolved;
				}
				isLatestStable = false;
			}
		}
		return null;
	})().finally(() => {
		dotnetVersionInFlight.delete(cacheKey);
	});

	dotnetVersionInFlight.set(cacheKey, work);
	return work;
}

function dotnetInstallArgs(pkg: string, version: string | null, noCache = false): string[] {
	const args = ["tool", "install", "--global", pkg];
	if (version) args.push("--version", version);
	if (noCache) args.push("--no-cache");
	return args;
}

function formatInstallCommand(entry: CatalogEntry, pinnedVersion: string | null = null): string {
	if (entry.installerKind === "dotnet" && entry.packages[0] && pinnedVersion) {
		return `dotnet tool install --global ${entry.packages[0]} --version ${pinnedVersion}`;
	}
	return entry.installCommand;
}

function toCatalogItem(
	entry: CatalogEntry,
	runningKeys: ReadonlySet<string>,
	pinnedVersion: string | null = null,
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
		installCommand: formatInstallCommand(entry, pinnedVersion),
		canInstall,
		canUninstall,
	};
}

export function listLspCatalog(runningKeys: ReadonlySet<string>): LspServerCatalogItem[] {
	return CATALOG.map((entry) => toCatalogItem(entry, runningKeys));
}

export async function listLspCatalogResolved(
	runningKeys: ReadonlySet<string>,
): Promise<LspServerCatalogItem[]> {
	const sdkMajors = await detectInstalledDotnetSdkMajors();
	return Promise.all(
		CATALOG.map(async (entry) => {
			if (
				entry.installerKind === "dotnet" &&
				entry.packages[0] &&
				!resolveLspBinary(entry.binary) &&
				sdkMajors.length > 0
			) {
				const pinned = await resolveCompatibleDotnetToolVersion(entry.packages[0], sdkMajors);
				return toCatalogItem(entry, runningKeys, pinned);
			}
			return toCatalogItem(entry, runningKeys);
		}),
	);
}

async function runInstallerCommand(cmd: string[]): Promise<{ ok: boolean; output: string }> {
	const dotnetPath = dotnetSearchDirs().join(process.platform === "win32" ? ";" : ":");
	const sep = process.platform === "win32" ? ";" : ":";
	const proc = Bun.spawn(cmd, {
		stdout: "pipe",
		stderr: "pipe",
		env: {
			...process.env,
			PATH: `${join(homedir(), ".bun", "bin")}${sep}${dotnetPath}${sep}/opt/homebrew/bin${sep}/usr/local/bin${sep}${process.env.PATH ?? ""}`,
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

	if (entry.installerKind === "dotnet" && entry.packages[0]) {
		const pkg = entry.packages[0];
		const dotnetBin = resolveLspBinary("dotnet") ?? "dotnet";
		const compatibleVersion = await resolveCompatibleDotnetToolVersion(pkg);
		let result = await runInstallerCommand([
			dotnetBin,
			...dotnetInstallArgs(pkg, compatibleVersion, false),
		]);
		if (!result.ok && result.output.includes("DotnetToolSettings.xml")) {
			result = await runInstallerCommand([
				dotnetBin,
				...dotnetInstallArgs(pkg, compatibleVersion, true),
			]);
		}
		return {
			...result,
			item: toCatalogItem(entry, runningKeys, compatibleVersion),
		};
	}

	const cmd =
		entry.installerKind === "bun"
			? [resolveLspBinary("bun") ?? "bun", "add", "-g", ...entry.packages]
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
