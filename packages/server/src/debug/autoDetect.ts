import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import type { DebugConfiguration, DebugSessionMode } from "@thinkrail/contracts";

export const AUTO_CONFIG_ID = "__auto__";
export const LEGACY_CURRENT_FILE_CONFIG_ID = "__current_file__";

const SKIP_SCAN_DIRS = new Set([
	".git",
	"node_modules",
	"vendor",
	"bin",
	"obj",
	"target",
	"dist",
	"build",
	".venv",
	"venv",
	"env",
	"__pycache__",
	".next",
	".turbo",
]);

export function resolveWorkspacePython(worktreeRoot?: string): string | null {
	if (worktreeRoot) {
		const candidates = [
			join(worktreeRoot, ".venv", "bin", "python"),
			join(worktreeRoot, "venv", "bin", "python"),
			join(worktreeRoot, "env", "bin", "python"),
			join(worktreeRoot, ".venv", "Scripts", "python.exe"),
			join(worktreeRoot, "venv", "Scripts", "python.exe"),
			join(worktreeRoot, "env", "Scripts", "python.exe"),
		];
		for (const candidate of candidates) {
			if (existsSync(candidate)) return candidate;
		}
	}
	return (
		Bun.which("python3", { PATH: process.env.PATH ?? "" }) ??
		Bun.which("python", { PATH: process.env.PATH ?? "" })
	);
}

export function findDotnetProjectFiles(worktreeRoot: string, maxDepth = 2): string[] {
	const results: string[] = [];
	const visit = (dir: string, depth: number) => {
		if (results.length >= 6 || depth > maxDepth) return;
		let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (results.length >= 6) break;
			if (entry.isFile()) {
				const ext = extname(entry.name).toLowerCase();
				if (ext === ".csproj" || ext === ".fsproj") {
					results.push(relative(worktreeRoot, join(dir, entry.name)).replaceAll("\\", "/"));
				}
			}
		}
		if (depth < maxDepth) {
			for (const entry of entries) {
				if (results.length >= 6) break;
				if (entry.isDirectory() && !SKIP_SCAN_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
					visit(join(dir, entry.name), depth + 1);
				}
			}
		}
	};
	visit(worktreeRoot, 0);
	return results;
}

const FRONTEND_FRAMEWORKS = new Set([
	"Next.js",
	"Nuxt",
	"Astro",
	"SvelteKit",
	"Remix",
	"Angular",
	"Vite",
	"React + Vite",
	"Vue + Vite",
	"React",
]);

const SUBPROJECT_SKIP_DIRS = new Set([
	...SKIP_SCAN_DIRS,
	"cmd",
	"docs",
	"doc",
	"e2e",
	"tests",
	"test",
	"__tests__",
	"scripts",
	"public",
	"static",
	"assets",
	"migrations",
	"fixtures",
	"examples",
]);

const MONOREPO_CONTAINER_DIRS = new Set(["apps", "services", "packages"]);

function slugify(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
}

function toPosixRel(root: string, absPath: string): string {
	const rel = relative(root, absPath).replaceAll("\\", "/");
	return rel || ".";
}

function readFileHead(filePath: string, maxBytes = 4096): string {
	if (!existsSync(filePath)) return "";
	let fd: number | null = null;
	try {
		fd = openSync(filePath, "r");
		const buf = Buffer.alloc(maxBytes);
		const bytesRead = readSync(fd, buf, 0, maxBytes, 0);
		return buf.subarray(0, bytesRead).toString("utf8");
	} catch {
		return "";
	} finally {
		if (fd !== null) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
}

function safeReadJson(filePath: string): Record<string, unknown> | null {
	if (!existsSync(filePath)) return null;
	try {
		const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

function walkAncestors(startDir: string, worktreeRoot: string): string[] {
	const rootResolved = resolve(worktreeRoot);
	let current = resolve(startDir);
	if (
		current !== rootResolved &&
		!current.startsWith(`${rootResolved}/`) &&
		!current.startsWith(`${rootResolved}\\`)
	) {
		return [rootResolved];
	}
	const dirs: string[] = [];
	while (true) {
		dirs.push(current);
		if (current === rootResolved) break;
		const parent = dirname(current);
		if (parent === current) break;
		current = parent;
	}
	return dirs;
}

function detectPackageManager(
	startDir: string,
	worktreeRoot: string,
): "bun" | "pnpm" | "yarn" | "npm" {
	for (const dir of walkAncestors(startDir, worktreeRoot)) {
		if (existsSync(join(dir, "bun.lock")) || existsSync(join(dir, "bun.lockb"))) return "bun";
		if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
		if (existsSync(join(dir, "yarn.lock"))) return "yarn";
	}
	return "npm";
}

function pmExecPrefix(pm: "bun" | "pnpm" | "yarn" | "npm"): string {
	switch (pm) {
		case "bun":
			return "bunx";
		case "pnpm":
			return "pnpm exec";
		case "yarn":
			return "yarn";
		default:
			return "npx";
	}
}

function pmRunScript(pm: "bun" | "pnpm" | "yarn" | "npm", script: string): string {
	return pm === "bun" ? `bun run ${script}` : `${pm} run ${script}`;
}

function combinedPackageDeps(pkg: Record<string, unknown>): Set<string> {
	const deps = new Set<string>();
	for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
		const obj = pkg[field];
		if (obj && typeof obj === "object" && !Array.isArray(obj)) {
			for (const key of Object.keys(obj as Record<string, unknown>)) {
				deps.add(key);
			}
		}
	}
	return deps;
}

function detectJsFrameworkName(pkg: Record<string, unknown>, dir: string): string | null {
	const deps = combinedPackageDeps(pkg);
	if (
		deps.has("next") ||
		existsSync(join(dir, "next.config.js")) ||
		existsSync(join(dir, "next.config.mjs")) ||
		existsSync(join(dir, "next.config.ts"))
	) {
		return "Next.js";
	}
	if (
		deps.has("nuxt") ||
		existsSync(join(dir, "nuxt.config.ts")) ||
		existsSync(join(dir, "nuxt.config.js"))
	) {
		return "Nuxt";
	}
	if (
		deps.has("astro") ||
		existsSync(join(dir, "astro.config.mjs")) ||
		existsSync(join(dir, "astro.config.ts"))
	) {
		return "Astro";
	}
	if (deps.has("@sveltejs/kit")) return "SvelteKit";
	if (
		deps.has("@remix-run/node") ||
		deps.has("@remix-run/react") ||
		deps.has("@react-router/dev")
	) {
		return "Remix";
	}
	if (deps.has("@angular/core") || existsSync(join(dir, "angular.json"))) return "Angular";
	if (deps.has("@nestjs/core")) return "NestJS";
	if (deps.has("electron")) return "Electron";
	if (
		deps.has("vite") ||
		existsSync(join(dir, "vite.config.ts")) ||
		existsSync(join(dir, "vite.config.js"))
	) {
		if (
			deps.has("react") ||
			deps.has("@vitejs/plugin-react") ||
			deps.has("@vitejs/plugin-react-swc")
		) {
			return "React + Vite";
		}
		if (deps.has("vue") || deps.has("@vitejs/plugin-vue")) {
			return "Vue + Vite";
		}
		return "Vite";
	}
	if (deps.has("react-scripts")) return "React";
	if (deps.has("elysia")) return "Elysia";
	if (deps.has("hono")) return "Hono";
	if (deps.has("fastify")) return "Fastify";
	if (deps.has("express")) return "Express";
	if (deps.has("react")) return "React";
	return null;
}

function classifyDotnetProject(projPath: string): {
	framework: string;
	isTest: boolean;
	projectName: string;
} {
	const projectName = basename(projPath, extname(projPath));
	const xml = readFileHead(projPath, 8192);
	const lower = xml.toLowerCase();
	if (
		lower.includes("microsoft.net.test.sdk") ||
		lower.includes('include="xunit"') ||
		lower.includes('include="nunit"') ||
		lower.includes('include="mstest')
	) {
		return { framework: ".NET Test", isTest: true, projectName };
	}
	if (lower.includes("microsoft.net.sdk.blazorwebassembly")) {
		return { framework: "Blazor", isTest: false, projectName };
	}
	if (lower.includes("microsoft.net.sdk.web")) {
		return { framework: "ASP.NET Core", isTest: false, projectName };
	}
	if (lower.includes("microsoft.net.sdk.worker")) {
		return { framework: ".NET Worker", isTest: false, projectName };
	}
	return { framework: ".NET Core", isTest: false, projectName };
}

function buildDotnetConfig(projAbsPath: string, worktreeRoot: string): DebugConfiguration {
	const { framework, isTest, projectName } = classifyDotnetProject(projAbsPath);
	const projRel = toPosixRel(worktreeRoot, projAbsPath);
	const dirRel = toPosixRel(worktreeRoot, dirname(projAbsPath));
	if (isTest) {
		return {
			id: `auto-dotnet-test-${slugify(projRel)}`,
			name: `${framework}: ${projectName}`,
			type: "dotnet",
			request: "launch",
			program: projRel,
			command: `dotnet test ${projRel}`,
			...(dirRel !== "." ? { cwd: dirRel } : {}),
			detected: true,
			framework,
			autoReason: "test",
		};
	}
	return {
		id: `auto-dotnet-${slugify(projRel)}`,
		name: `${framework}: ${projectName}`,
		type: "dotnet",
		request: "launch",
		program: projRel,
		...(dirRel !== "." ? { cwd: dirRel } : {}),
		detected: true,
		framework,
		autoReason: "framework",
	};
}

function findFastApiTarget(dir: string): string {
	const candidates = ["main.py", "app.py", "src/main.py", "app/main.py", "api/main.py"];
	for (const rel of candidates) {
		const abs = join(dir, rel);
		if (!existsSync(abs)) continue;
		const head = readFileHead(abs, 8192);
		const varMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*FastAPI\s*\(/m.exec(head);
		if (varMatch?.[1]) {
			const mod = rel.replace(/\.py$/, "").replaceAll("/", ".");
			return `${mod}:${varMatch[1]}`;
		}
	}
	return "main:app";
}

function findFlaskEntry(dir: string): string | null {
	for (const rel of ["app.py", "wsgi.py", "main.py", "src/app.py"]) {
		if (existsSync(join(dir, rel))) return rel;
	}
	return null;
}

function readPythonManifestText(dir: string): string {
	let text = "";
	for (const name of ["pyproject.toml", "requirements.txt", "Pipfile"]) {
		const p = join(dir, name);
		if (existsSync(p)) text += `\n${readFileHead(p, 8192).toLowerCase()}`;
	}
	return text;
}

function detectDirectoryProjectConfigs(
	dir: string,
	worktreeRoot: string,
	mode: DebugSessionMode = "run",
): DebugConfiguration[] {
	const results: DebugConfiguration[] = [];
	const dirRel = toPosixRel(worktreeRoot, dir);
	const cwdProp = dirRel !== "." ? { cwd: dirRel } : {};

	// 1. .NET Core (*.csproj / *.fsproj in this exact dir)
	try {
		const dotnetFiles = readdirSync(dir)
			.filter((name) => {
				const ext = extname(name).toLowerCase();
				return ext === ".csproj" || ext === ".fsproj";
			})
			.sort();
		for (const file of dotnetFiles) {
			results.push(buildDotnetConfig(join(dir, file), worktreeRoot));
		}
	} catch {}

	// 2. PHP Frameworks (Laravel, Symfony, CodeIgniter, Composer, built-in server)
	const composer = safeReadJson(join(dir, "composer.json"));
	const composerRequire =
		composer?.require && typeof composer.require === "object"
			? (composer.require as Record<string, unknown>)
			: {};
	const hasArtisan = existsSync(join(dir, "artisan"));
	const hasSymfonyConsole =
		existsSync(join(dir, "bin", "console")) &&
		Object.keys(composerRequire).some((k) => k.startsWith("symfony/"));
	const hasSpark = existsSync(join(dir, "spark"));
	const hasPublicIndex = existsSync(join(dir, "public", "index.php"));
	const hasRootIndex = existsSync(join(dir, "index.php"));
	const hasWpConfig = existsSync(join(dir, "wp-config.php")) || existsSync(join(dir, "wp-content"));

	if (hasArtisan) {
		results.push({
			id: `auto-php-laravel-${slugify(dirRel)}`,
			name: "Laravel: serve",
			type: "php",
			request: "launch",
			program: toPosixRel(worktreeRoot, join(dir, "artisan")),
			args: ["serve"],
			...cwdProp,
			detected: true,
			framework: "Laravel",
			autoReason: "framework",
		});
	} else if (hasSymfonyConsole) {
		const hasSymfonyCli = Boolean(Bun.which("symfony", { PATH: process.env.PATH ?? "" }));
		results.push({
			id: `auto-php-symfony-${slugify(dirRel)}`,
			name: "Symfony: server",
			type: "php",
			request: "launch",
			command: hasSymfonyCli ? "symfony server:start" : "php -S 127.0.0.1:8000 -t public",
			...cwdProp,
			detected: true,
			framework: "Symfony",
			autoReason: "framework",
		});
	} else if (hasSpark) {
		results.push({
			id: `auto-php-ci-${slugify(dirRel)}`,
			name: "CodeIgniter: serve",
			type: "php",
			request: "launch",
			program: toPosixRel(worktreeRoot, join(dir, "spark")),
			args: ["serve"],
			...cwdProp,
			detected: true,
			framework: "CodeIgniter",
			autoReason: "framework",
		});
	} else if (hasPublicIndex) {
		results.push({
			id: `auto-php-public-${slugify(dirRel)}`,
			name: hasWpConfig ? "WordPress: Dev Server" : "PHP: Dev Server (public/)",
			type: "php",
			request: "launch",
			command: "php -S 127.0.0.1:8000 -t public",
			...cwdProp,
			detected: true,
			framework: hasWpConfig ? "WordPress" : "PHP",
			autoReason: "framework",
		});
	} else if (hasRootIndex) {
		results.push({
			id: `auto-php-index-${slugify(dirRel)}`,
			name: hasWpConfig ? "WordPress: Dev Server" : "PHP: index.php",
			type: "php",
			request: "launch",
			...(hasWpConfig
				? { command: "php -S 127.0.0.1:8000" }
				: { program: toPosixRel(worktreeRoot, join(dir, "index.php")) }),
			...cwdProp,
			detected: true,
			framework: hasWpConfig ? "WordPress" : "PHP",
			autoReason: hasWpConfig ? "framework" : "entrypoint",
		});
	}

	if (composer?.scripts && typeof composer.scripts === "object") {
		const scripts = composer.scripts as Record<string, unknown>;
		for (const scriptName of ["dev", "start", "serve", "test"]) {
			if (scriptName in scripts) {
				results.push({
					id: `auto-composer-${slugify(dirRel)}-${slugify(scriptName)}`,
					name: `Composer: ${scriptName}`,
					type: "php",
					request: "launch",
					command: `composer run ${scriptName}`,
					...cwdProp,
					detected: true,
					framework: hasArtisan ? "Laravel" : hasSymfonyConsole ? "Symfony" : "PHP",
					autoReason: "script",
				});
			}
		}
	}

	// 3. JS / TS Frameworks & package.json
	const pkg = safeReadJson(join(dir, "package.json"));
	if (pkg) {
		const pm = detectPackageManager(dir, worktreeRoot);
		const framework = detectJsFrameworkName(pkg, dir);
		const scripts =
			pkg.scripts && typeof pkg.scripts === "object"
				? (pkg.scripts as Record<string, unknown>)
				: {};

		const isBackendJsFramework =
			framework === "Express" ||
			framework === "Fastify" ||
			framework === "Hono" ||
			framework === "Elysia" ||
			framework === "NestJS";

		const tsEntries = [
			"src/index.ts",
			"src/main.ts",
			"src/server.ts",
			"index.ts",
			"main.ts",
			"server.ts",
		];
		const foundTsEntry = tsEntries.find((entry) => existsSync(join(dir, entry)));
		const jsEntries = ["src/index.js", "src/server.js", "index.js", "server.js"];
		const foundJsEntry = jsEntries.find((entry) => existsSync(join(dir, entry)));

		// In debug mode, if a backend TS/JS entry exists and isn't a frontend bundler, prefer direct inspector launch.
		if (mode === "debug" && foundTsEntry && (!framework || isBackendJsFramework)) {
			results.push({
				id: `auto-ts-debug-${slugify(dirRel)}-${slugify(foundTsEntry)}`,
				name: framework ? `${framework}: ${foundTsEntry}` : `TypeScript: ${foundTsEntry}`,
				type: "typescript",
				request: "launch",
				program: toPosixRel(worktreeRoot, join(dir, foundTsEntry)),
				...cwdProp,
				detected: true,
				framework: framework ?? "TypeScript",
				autoReason: framework ? "framework" : "entrypoint",
			});
		}

		const scriptOrder = ["dev", "start:dev", "serve", "start", "test"];
		let addedPrimaryFramework = false;
		for (const scriptName of scriptOrder) {
			if (typeof scripts[scriptName] !== "string") continue;
			const label =
				framework && !addedPrimaryFramework
					? `${framework} (${scriptName})`
					: `${pm}: ${scriptName}`;
			const isDevFramework = Boolean(framework && !addedPrimaryFramework);
			addedPrimaryFramework = true;
			results.push({
				id: `auto-pkg-${slugify(dirRel)}-${slugify(scriptName)}`,
				name: label,
				type: "shell",
				request: "launch",
				command: pmRunScript(pm, scriptName),
				...cwdProp,
				...(mode === "debug" && isBackendJsFramework ? { env: { NODE_OPTIONS: "--inspect" } } : {}),
				detected: true,
				...(framework ? { framework } : {}),
				autoReason: isDevFramework ? "framework" : "script",
			});
		}

		if (foundTsEntry && mode !== "debug" && !FRONTEND_FRAMEWORKS.has(framework ?? "")) {
			results.push({
				id: `auto-ts-${slugify(dirRel)}-${slugify(foundTsEntry)}`,
				name: framework ? `${framework}: ${foundTsEntry}` : `TypeScript: ${foundTsEntry}`,
				type: "typescript",
				request: "launch",
				program: toPosixRel(worktreeRoot, join(dir, foundTsEntry)),
				...cwdProp,
				detected: true,
				framework: framework ?? "TypeScript",
				autoReason: "entrypoint",
			});
		} else if (!foundTsEntry && foundJsEntry && !FRONTEND_FRAMEWORKS.has(framework ?? "")) {
			results.push({
				id: `auto-node-${slugify(dirRel)}-${slugify(foundJsEntry)}`,
				name: framework ? `${framework}: ${foundJsEntry}` : `Node.js: ${foundJsEntry}`,
				type: "node",
				request: "launch",
				program: toPosixRel(worktreeRoot, join(dir, foundJsEntry)),
				...cwdProp,
				detected: true,
				framework: framework ?? "Node.js",
				autoReason: "entrypoint",
			});
		}
	}

	// 4. Python Frameworks (Django, FastAPI, Flask, Streamlit, pytest)
	const hasManagePy = existsSync(join(dir, "manage.py"));
	const pyManifest = readPythonManifestText(dir);
	const pyBin = resolveWorkspacePython(worktreeRoot) ?? "python3";
	if (hasManagePy) {
		results.push({
			id: `auto-python-django-${slugify(dirRel)}`,
			name: "Django: runserver",
			type: "python",
			request: "launch",
			program: toPosixRel(worktreeRoot, join(dir, "manage.py")),
			args: ["runserver", "--noreload"],
			...cwdProp,
			detected: true,
			framework: "Django",
			autoReason: "framework",
		});
	} else if (pyManifest.includes("fastapi")) {
		const target = findFastApiTarget(dir);
		results.push({
			id: `auto-python-fastapi-${slugify(dirRel)}`,
			name: `FastAPI: ${target}`,
			type: "python",
			request: "launch",
			command:
				mode === "debug"
					? `${pyBin} -m uvicorn ${target}`
					: `${pyBin} -m uvicorn ${target} --reload`,
			...cwdProp,
			detected: true,
			framework: "FastAPI",
			autoReason: "framework",
		});
	} else if (pyManifest.includes("flask")) {
		const entry = findFlaskEntry(dir);
		results.push({
			id: `auto-python-flask-${slugify(dirRel)}`,
			name: entry ? `Flask: ${entry}` : "Flask: run",
			type: "python",
			request: "launch",
			command: entry
				? `${pyBin} -m flask --app ${entry} run --no-reload`
				: `${pyBin} -m flask run --no-reload`,
			...cwdProp,
			detected: true,
			framework: "Flask",
			autoReason: "framework",
		});
	} else if (pyManifest.includes("streamlit")) {
		const entry = ["app.py", "main.py", "Home.py"].find((f) => existsSync(join(dir, f)));
		if (entry) {
			results.push({
				id: `auto-python-streamlit-${slugify(dirRel)}`,
				name: `Streamlit: ${entry}`,
				type: "python",
				request: "launch",
				command: `${pyBin} -m streamlit run ${entry}`,
				...cwdProp,
				detected: true,
				framework: "Streamlit",
				autoReason: "framework",
			});
		}
	}

	if (!hasManagePy) {
		for (const pyEntry of ["main.py", "app.py", "src/main.py", "src/app.py", "run.py"]) {
			if (existsSync(join(dir, pyEntry))) {
				results.push({
					id: `auto-python-${slugify(dirRel)}-${slugify(pyEntry)}`,
					name: `Python: ${pyEntry}`,
					type: "python",
					request: "launch",
					program: toPosixRel(worktreeRoot, join(dir, pyEntry)),
					...cwdProp,
					detected: true,
					framework: "Python",
					autoReason: "entrypoint",
				});
				break;
			}
		}
	}

	if (
		pyManifest.length > 0 &&
		(existsSync(join(dir, "tests")) || existsSync(join(dir, "pytest.ini")))
	) {
		results.push({
			id: `auto-python-pytest-${slugify(dirRel)}`,
			name: "pytest",
			type: "python",
			request: "launch",
			command: `${pyBin} -m pytest`,
			...cwdProp,
			detected: true,
			framework: "pytest",
			autoReason: "test",
		});
	}

	// 5. Go (go.mod)
	if (existsSync(join(dir, "go.mod"))) {
		if (existsSync(join(dir, "main.go"))) {
			results.push({
				id: `auto-go-main-${slugify(dirRel)}`,
				name: "Go: main.go",
				type: "go",
				request: "launch",
				program: ".",
				...cwdProp,
				detected: true,
				framework: "Go",
				autoReason: "entrypoint",
			});
		}
		const cmdDir = join(dir, "cmd");
		if (existsSync(cmdDir)) {
			try {
				let count = 0;
				for (const entry of readdirSync(cmdDir, { withFileTypes: true })) {
					if (count >= 3) break;
					if (entry.isDirectory() && existsSync(join(cmdDir, entry.name, "main.go"))) {
						results.push({
							id: `auto-go-cmd-${slugify(dirRel)}-${slugify(entry.name)}`,
							name: `Go: cmd/${entry.name}`,
							type: "go",
							request: "launch",
							program: `cmd/${entry.name}`,
							...cwdProp,
							detected: true,
							framework: "Go",
							autoReason: "entrypoint",
						});
						count++;
					}
				}
			} catch {}
		}
	}

	// 6. Rust (Cargo.toml)
	const cargoPath = join(dir, "Cargo.toml");
	if (existsSync(cargoPath)) {
		const cargoText = readFileHead(cargoPath, 4096);
		const nameMatch = /\[package\][\s\S]*?name\s*=\s*"([^"]+)"/.exec(cargoText);
		const crateName = nameMatch?.[1] ?? basename(dir);
		results.push({
			id: `auto-rust-${slugify(dirRel)}-${slugify(crateName)}`,
			name: `Rust: ${crateName}`,
			type: "rust",
			request: "launch",
			program: `target/debug/${crateName}`,
			...cwdProp,
			detected: true,
			framework: "Rust",
			autoReason: "framework",
		});
	}

	// 7. Java / Kotlin (Spring Boot, Quarkus, Gradle, Maven)
	const gradleFile = existsSync(join(dir, "build.gradle.kts"))
		? join(dir, "build.gradle.kts")
		: existsSync(join(dir, "build.gradle"))
			? join(dir, "build.gradle")
			: null;
	if (gradleFile) {
		const gradleText = readFileHead(gradleFile, 8192);
		const hasWrapper = existsSync(join(dir, "gradlew"));
		const bin = hasWrapper ? "./gradlew" : "gradle";
		const isSpring = gradleText.includes("org.springframework.boot");
		const isQuarkus = gradleText.includes("io.quarkus");
		const framework = isSpring ? "Spring Boot" : isQuarkus ? "Quarkus" : "Gradle";
		const task = isSpring ? "bootRun" : isQuarkus ? "quarkusDev" : "run";
		results.push({
			id: `auto-java-gradle-${slugify(dirRel)}`,
			name: `${framework}: ${task}`,
			type: "java",
			request: "launch",
			command: `${bin} ${task}`,
			...cwdProp,
			detected: true,
			framework,
			autoReason: "framework",
		});
	} else if (existsSync(join(dir, "pom.xml"))) {
		const pomText = readFileHead(join(dir, "pom.xml"), 8192);
		const hasWrapper = existsSync(join(dir, "mvnw"));
		const bin = hasWrapper ? "./mvnw" : "mvn";
		const isSpring = pomText.includes("spring-boot");
		const isQuarkus = pomText.includes("quarkus");
		const framework = isSpring ? "Spring Boot" : isQuarkus ? "Quarkus" : "Maven";
		const goal = isSpring ? "spring-boot:run" : isQuarkus ? "quarkus:dev" : "exec:java";
		results.push({
			id: `auto-java-maven-${slugify(dirRel)}`,
			name: `${framework}: ${goal}`,
			type: "java",
			request: "launch",
			command: `${bin} ${goal}`,
			...cwdProp,
			detected: true,
			framework,
			autoReason: "framework",
		});
	}

	// 8. Ruby (Rails / Gemfile)
	if (existsSync(join(dir, "bin", "rails"))) {
		results.push({
			id: `auto-ruby-rails-${slugify(dirRel)}`,
			name: "Rails: server",
			type: "ruby",
			request: "launch",
			command: "bundle exec rails server",
			...cwdProp,
			detected: true,
			framework: "Rails",
			autoReason: "framework",
		});
	} else if (existsSync(join(dir, "Gemfile"))) {
		for (const rbEntry of ["app.rb", "main.rb", "server.rb"]) {
			if (existsSync(join(dir, rbEntry))) {
				results.push({
					id: `auto-ruby-${slugify(dirRel)}-${slugify(rbEntry)}`,
					name: `Ruby: ${rbEntry}`,
					type: "ruby",
					request: "launch",
					program: toPosixRel(worktreeRoot, join(dir, rbEntry)),
					...cwdProp,
					detected: true,
					framework: "Ruby",
					autoReason: "entrypoint",
				});
				break;
			}
		}
	}

	return results;
}

function suffixDir(name: string, dirRel: string): string {
	if (dirRel === ".") return name;
	if (name.toLowerCase().includes(dirRel.toLowerCase())) return name;
	return `${name} · ${dirRel}`;
}

function discoverSubprojectDirs(worktreeRoot: string): string[] {
	const dirs: string[] = [];
	const seen = new Set<string>();
	const addIfProject = (absDir: string) => {
		if (dirs.length >= 12 || seen.has(absDir)) return;
		const hasMarker =
			existsSync(join(absDir, "package.json")) ||
			existsSync(join(absDir, "go.mod")) ||
			existsSync(join(absDir, "Cargo.toml")) ||
			existsSync(join(absDir, "composer.json")) ||
			existsSync(join(absDir, "artisan")) ||
			existsSync(join(absDir, "manage.py")) ||
			existsSync(join(absDir, "pyproject.toml")) ||
			existsSync(join(absDir, "requirements.txt")) ||
			existsSync(join(absDir, "pom.xml")) ||
			existsSync(join(absDir, "build.gradle")) ||
			existsSync(join(absDir, "build.gradle.kts")) ||
			existsSync(join(absDir, "Gemfile")) ||
			existsSync(join(absDir, "bin", "rails"));
		if (hasMarker) {
			seen.add(absDir);
			dirs.push(absDir);
		}
	};

	let topEntries: Array<{ name: string; isDirectory: () => boolean }>;
	try {
		topEntries = readdirSync(worktreeRoot, { withFileTypes: true });
	} catch {
		return dirs;
	}
	const sortedTop = [...topEntries].sort((a, b) => a.name.localeCompare(b.name));
	for (const entry of sortedTop) {
		if (dirs.length >= 12) break;
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
		const childDir = join(worktreeRoot, entry.name);
		if (MONOREPO_CONTAINER_DIRS.has(entry.name)) {
			try {
				const nested = readdirSync(childDir, { withFileTypes: true }).sort((a, b) =>
					a.name.localeCompare(b.name),
				);
				for (const sub of nested) {
					if (dirs.length >= 12) break;
					if (
						!sub.isDirectory() ||
						sub.name.startsWith(".") ||
						SUBPROJECT_SKIP_DIRS.has(sub.name)
					) {
						continue;
					}
					addIfProject(join(childDir, sub.name));
				}
			} catch {}
			continue;
		}
		if (SUBPROJECT_SKIP_DIRS.has(entry.name)) continue;
		addIfProject(childDir);
	}
	return dirs;
}

/** Configurations launched by `all: true`: compound members or primary runnable targets. */
export function allAutoTargetConfigs(
	detected: readonly DebugConfiguration[],
): DebugConfiguration[] {
	const compound = detected.find((c) => c.id === "auto-compound-all" && c.compounds?.length);
	if (compound?.compounds) {
		const members = compound.compounds
			.map((id) => detected.find((c) => c.id === id))
			.filter((c): c is DebugConfiguration => Boolean(c && !c.compounds));
		if (members.length > 0) return members;
	}
	const primaries = detected.filter(
		(c) =>
			!c.compounds &&
			c.request === "launch" &&
			(c.autoReason === "framework" || c.autoReason === "entrypoint"),
	);
	if (primaries.length > 0) return primaries;
	return detected.filter((c) => !c.compounds && c.request === "launch" && c.autoReason !== "test");
}

export function detectFrameworkWorkspaceConfigs(worktreeRoot: string): DebugConfiguration[] {
	if (!existsSync(worktreeRoot)) return [];
	const detected: DebugConfiguration[] = [];
	const seenIds = new Set<string>();
	const primaryPerKey = new Map<string, DebugConfiguration>();

	const push = (cfg: DebugConfiguration, groupKey?: string) => {
		if (seenIds.has(cfg.id)) return;
		seenIds.add(cfg.id);
		const finalCfg: DebugConfiguration = {
			...cfg,
			name: cfg.cwd ? suffixDir(cfg.name, cfg.cwd) : cfg.name,
			detected: true,
		};
		detected.push(finalCfg);
		if (
			groupKey &&
			!primaryPerKey.has(groupKey) &&
			finalCfg.request === "launch" &&
			finalCfg.autoReason !== "test"
		) {
			primaryPerKey.set(groupKey, finalCfg);
		}
	};

	// 1. Nested .NET projects (e.g. src/WebApi/WebApi.csproj)
	for (const projRel of findDotnetProjectFiles(worktreeRoot)) {
		const cfg = buildDotnetConfig(resolve(worktreeRoot, projRel), worktreeRoot);
		push(cfg, `dotnet:${cfg.cwd ?? "."}`);
	}

	// 2. Root directory frameworks & scripts
	for (const cfg of detectDirectoryProjectConfigs(worktreeRoot, worktreeRoot, "run")) {
		const isJsPkg = cfg.type === "shell" || cfg.type === "typescript" || cfg.type === "node";
		const key = `root:${isJsPkg ? "js" : cfg.type}`;
		push(cfg, key);
	}

	// 3. Subproject directories (full-stack repos: e.g. backend/ Go + frontend/ React, apps/*, services/*)
	for (const subDir of discoverSubprojectDirs(worktreeRoot)) {
		const dirRel = toPosixRel(worktreeRoot, subDir);
		const subConfigs = detectDirectoryProjectConfigs(subDir, worktreeRoot, "run");
		for (const cfg of subConfigs) {
			const isJsPkg = cfg.type === "shell" || cfg.type === "typescript" || cfg.type === "node";
			const key = `${dirRel}:${isJsPkg ? "js" : cfg.type}`;
			push(cfg, key);
		}
	}

	// 4. Always offer PHP Xdebug Listen (:9003) if workspace uses PHP
	let hasAnyPhp = detected.some((c) => c.type === "php");
	if (!hasAnyPhp) {
		try {
			hasAnyPhp = readdirSync(worktreeRoot).some((f) => f.toLowerCase().endsWith(".php"));
		} catch {}
	}
	if (hasAnyPhp) {
		push({
			id: "auto-php-xdebug-listen",
			name: "PHP: Xdebug Listen (:9003)",
			type: "php",
			request: "attach",
			host: "127.0.0.1",
			port: 9003,
			framework: "PHP Xdebug",
			autoReason: "framework",
		});
	}

	// 5. Synthesize a Zero-Config Compound "All: X + Y" target when 2+ primary services exist!
	const primaryServices = [...primaryPerKey.values()].slice(0, 4);
	if (primaryServices.length >= 2) {
		const labels = primaryServices.map((c) => c.framework ?? c.name);
		const shortLabels = labels.slice(0, 3).join(" + ");
		const compoundName =
			labels.length > 3 ? `All: ${shortLabels} +${labels.length - 3}` : `All: ${shortLabels}`;
		const first = primaryServices[0];
		if (first) {
			detected.unshift({
				id: "auto-compound-all",
				name: compoundName,
				type: first.type,
				request: "launch",
				compounds: primaryServices.map((c) => c.id),
				detected: true,
				framework: labels.join(" + "),
				autoReason: "framework",
			});
		}
	}

	return detected;
}

function findNearestPackageJson(
	startDir: string,
	worktreeRoot: string,
): { dir: string; pkg: Record<string, unknown> } | null {
	for (const dir of walkAncestors(startDir, worktreeRoot)) {
		const pkg = safeReadJson(join(dir, "package.json"));
		if (pkg) return { dir, pkg };
	}
	return null;
}

function resolveTestFileConfig(
	worktreeRoot: string,
	absFile: string,
	relFile: string,
	mode: DebugSessionMode,
): DebugConfiguration | null {
	const name = basename(relFile);
	const lowerName = name.toLowerCase();
	const ext = extname(lowerName);
	const fileDir = dirname(absFile);

	// 1. JS / TS tests (*.test.* / *.spec.*)
	if (
		(ext === ".ts" ||
			ext === ".tsx" ||
			ext === ".mts" ||
			ext === ".cts" ||
			ext === ".js" ||
			ext === ".jsx" ||
			ext === ".mjs" ||
			ext === ".cjs") &&
		(/\.(test|spec)\.[cm]?[jt]sx?$/i.test(lowerName) || relFile.includes("/__tests__/"))
	) {
		const nearest = findNearestPackageJson(fileDir, worktreeRoot);
		const pkgDir = nearest?.dir ?? worktreeRoot;
		const cwdRel = toPosixRel(worktreeRoot, pkgDir);
		const relFromPkg = toPosixRel(pkgDir, absFile);
		const pm = detectPackageManager(pkgDir, worktreeRoot);
		const deps = nearest ? combinedPackageDeps(nearest.pkg) : new Set<string>();
		const testScript =
			nearest?.pkg.scripts && typeof nearest.pkg.scripts === "object"
				? String((nearest.pkg.scripts as Record<string, unknown>).test ?? "")
				: "";

		if (
			deps.has("vitest") ||
			existsSync(join(pkgDir, "vitest.config.ts")) ||
			existsSync(join(pkgDir, "vitest.config.js"))
		) {
			return {
				id: AUTO_CONFIG_ID,
				name: `Vitest (${name})`,
				type: "typescript",
				request: "launch",
				command: `${pmExecPrefix(pm)} vitest run ${relFromPkg}`,
				...(cwdRel !== "." ? { cwd: cwdRel } : {}),
				detected: true,
				framework: "Vitest",
				autoReason: "test",
			};
		}
		if (
			deps.has("jest") ||
			existsSync(join(pkgDir, "jest.config.ts")) ||
			existsSync(join(pkgDir, "jest.config.js"))
		) {
			return {
				id: AUTO_CONFIG_ID,
				name: `Jest (${name})`,
				type: "node",
				request: "launch",
				command: `${pmExecPrefix(pm)} jest ${relFromPkg}`,
				...(cwdRel !== "." ? { cwd: cwdRel } : {}),
				detected: true,
				framework: "Jest",
				autoReason: "test",
			};
		}
		if (pm === "bun" || testScript.includes("bun test")) {
			return {
				id: AUTO_CONFIG_ID,
				name: `Bun Test (${name})`,
				type: "bun",
				request: "launch",
				program: relFile,
				...(mode === "run" ? { command: `bun test ${relFromPkg}` } : {}),
				...(cwdRel !== "." ? { cwd: cwdRel } : {}),
				detected: true,
				framework: "Bun Test",
				autoReason: "test",
			};
		}
		return {
			id: AUTO_CONFIG_ID,
			name: `Node Test (${name})`,
			type: "node",
			request: "launch",
			command: `node --test ${relFromPkg}`,
			...(cwdRel !== "." ? { cwd: cwdRel } : {}),
			detected: true,
			framework: "Node Test",
			autoReason: "test",
		};
	}

	// 2. Python tests (test_*.py / *_test.py)
	if (ext === ".py" && (lowerName.startsWith("test_") || lowerName.endsWith("_test.py"))) {
		const py = resolveWorkspacePython(worktreeRoot) ?? "python3";
		return {
			id: AUTO_CONFIG_ID,
			name: `pytest (${name})`,
			type: "python",
			request: "launch",
			program: relFile,
			...(mode === "run" ? { command: `${py} -m pytest ${relFile}` } : {}),
			detected: true,
			framework: "pytest",
			autoReason: "test",
		};
	}

	// 3. Go tests (*_test.go)
	if (ext === ".go" && lowerName.endsWith("_test.go")) {
		const pkgDirRel = toPosixRel(worktreeRoot, fileDir);
		return {
			id: AUTO_CONFIG_ID,
			name: `Go Test (${name})`,
			type: "go",
			request: "launch",
			program: pkgDirRel,
			...(mode === "run"
				? { command: `go test -v ${pkgDirRel === "." ? "." : `./${pkgDirRel}`}` }
				: {}),
			detected: true,
			framework: "Go Test",
			autoReason: "test",
		};
	}

	// 4. PHP tests (*Test.php)
	if (ext === ".php" && /test\.php$/i.test(lowerName)) {
		for (const dir of walkAncestors(fileDir, worktreeRoot)) {
			const cwdRel = toPosixRel(worktreeRoot, dir);
			const relFromDir = toPosixRel(dir, absFile);
			if (existsSync(join(dir, "vendor", "bin", "pest"))) {
				return {
					id: AUTO_CONFIG_ID,
					name: `Pest (${name})`,
					type: "php",
					request: "launch",
					command: `./vendor/bin/pest ${relFromDir}`,
					...(cwdRel !== "." ? { cwd: cwdRel } : {}),
					detected: true,
					framework: "Pest",
					autoReason: "test",
				};
			}
			if (existsSync(join(dir, "vendor", "bin", "phpunit"))) {
				return {
					id: AUTO_CONFIG_ID,
					name: `PHPUnit (${name})`,
					type: "php",
					request: "launch",
					command: `./vendor/bin/phpunit ${relFromDir}`,
					...(cwdRel !== "." ? { cwd: cwdRel } : {}),
					detected: true,
					framework: "PHPUnit",
					autoReason: "test",
				};
			}
		}
		return {
			id: AUTO_CONFIG_ID,
			name: `PHPUnit (${name})`,
			type: "php",
			request: "launch",
			command: `phpunit ${relFile}`,
			detected: true,
			framework: "PHPUnit",
			autoReason: "test",
		};
	}

	// 5. Ruby tests (*_spec.rb / *_test.rb)
	if (ext === ".rb" && (lowerName.endsWith("_spec.rb") || lowerName.endsWith("_test.rb"))) {
		const isRspec = lowerName.endsWith("_spec.rb");
		return {
			id: AUTO_CONFIG_ID,
			name: isRspec ? `RSpec (${name})` : `Minitest (${name})`,
			type: "ruby",
			request: "launch",
			command: isRspec ? `bundle exec rspec ${relFile}` : `bundle exec ruby -Itest ${relFile}`,
			detected: true,
			framework: isRspec ? "RSpec" : "Minitest",
			autoReason: "test",
		};
	}

	// 6. Java / Kotlin tests (*Test.java / *Test.kt)
	if ((ext === ".java" || ext === ".kt") && /tests?\.(java|kt)$/i.test(lowerName)) {
		const className = basename(name, ext);
		for (const dir of walkAncestors(fileDir, worktreeRoot)) {
			const cwdRel = toPosixRel(worktreeRoot, dir);
			if (existsSync(join(dir, "build.gradle")) || existsSync(join(dir, "build.gradle.kts"))) {
				const bin = existsSync(join(dir, "gradlew")) ? "./gradlew" : "gradle";
				return {
					id: AUTO_CONFIG_ID,
					name: `Gradle Test (${className})`,
					type: "java",
					request: "launch",
					command: `${bin} test --tests ${className}`,
					...(cwdRel !== "." ? { cwd: cwdRel } : {}),
					detected: true,
					framework: "JUnit",
					autoReason: "test",
				};
			}
			if (existsSync(join(dir, "pom.xml"))) {
				const bin = existsSync(join(dir, "mvnw")) ? "./mvnw" : "mvn";
				return {
					id: AUTO_CONFIG_ID,
					name: `Maven Test (${className})`,
					type: "java",
					request: "launch",
					command: `${bin} test -Dtest=${className}`,
					...(cwdRel !== "." ? { cwd: cwdRel } : {}),
					detected: true,
					framework: "JUnit",
					autoReason: "test",
				};
			}
		}
	}

	// 7. Rust tests (tests/*.rs)
	if (ext === ".rs" && (relFile.startsWith("tests/") || relFile.includes("/tests/"))) {
		const testTarget = basename(name, ".rs");
		return {
			id: AUTO_CONFIG_ID,
			name: `Cargo Test (${testTarget})`,
			type: "rust",
			request: "launch",
			command: `cargo test --test ${testTarget}`,
			detected: true,
			framework: "Cargo Test",
			autoReason: "test",
		};
	}

	return null;
}

function resolveStandaloneFileConfig(
	worktreeRoot: string,
	absFile: string,
	relFile: string,
	nearestFramework: DebugConfiguration | null,
): DebugConfiguration | null {
	const name = basename(relFile);
	const ext = extname(name).toLowerCase();
	const head = readFileHead(absFile, 4096);
	const hasShebang = head.startsWith("#!");

	if (ext === ".sh" || ext === ".bash" || ext === ".zsh") {
		return {
			id: AUTO_CONFIG_ID,
			name: `Shell: ${name}`,
			type: "shell",
			request: "launch",
			program: relFile,
			detected: true,
			framework: "Shell",
			autoReason: "entrypoint",
		};
	}

	if (ext === ".py") {
		if (head.includes("import streamlit") || head.includes("from streamlit")) {
			const py = resolveWorkspacePython(worktreeRoot) ?? "python3";
			return {
				id: AUTO_CONFIG_ID,
				name: `Streamlit: ${name}`,
				type: "python",
				request: "launch",
				command: `${py} -m streamlit run ${relFile}`,
				detected: true,
				framework: "Streamlit",
				autoReason: "framework",
			};
		}
		if (
			hasShebang ||
			/if\s+__name__\s*==\s*["']__main__["']/.test(head) ||
			!nearestFramework ||
			nearestFramework.type !== "python"
		) {
			return {
				id: AUTO_CONFIG_ID,
				name: `Python: ${name}`,
				type: "python",
				request: "launch",
				program: relFile,
				detected: true,
				framework: "Python",
				autoReason: "entrypoint",
			};
		}
		return null;
	}

	if (ext === ".go") {
		if (/^package\s+main\b/m.test(head) && /\bfunc\s+main\s*\(/.test(head)) {
			const pkgDir = toPosixRel(worktreeRoot, dirname(absFile));
			return {
				id: AUTO_CONFIG_ID,
				name: `Go: ${pkgDir === "." ? name : pkgDir}`,
				type: "go",
				request: "launch",
				program: pkgDir,
				detected: true,
				framework: "Go",
				autoReason: "entrypoint",
			};
		}
		return null;
	}

	if (ext === ".php" || ext === ".phtml") {
		const insideFrameworkApp =
			nearestFramework?.type === "php" &&
			(nearestFramework.framework === "Laravel" ||
				nearestFramework.framework === "Symfony" ||
				nearestFramework.framework === "CodeIgniter" ||
				nearestFramework.framework === "WordPress");
		const looksLikeClass = /^\s*(?:final\s+|abstract\s+)?class\s+/m.test(head);
		if (hasShebang || !insideFrameworkApp || (!looksLikeClass && !relFile.includes("/"))) {
			return {
				id: AUTO_CONFIG_ID,
				name: `PHP: ${name}`,
				type: "php",
				request: "launch",
				program: relFile,
				detected: true,
				framework: "PHP",
				autoReason: "entrypoint",
			};
		}
		return null;
	}

	if (ext === ".rs") {
		if (relFile.includes("examples/")) {
			const exampleName = basename(name, ".rs");
			return {
				id: AUTO_CONFIG_ID,
				name: `Rust Example: ${exampleName}`,
				type: "rust",
				request: "launch",
				command: `cargo run --example ${exampleName}`,
				detected: true,
				framework: "Rust",
				autoReason: "entrypoint",
			};
		}
		if (relFile.includes("src/bin/")) {
			const binName = basename(name, ".rs");
			return {
				id: AUTO_CONFIG_ID,
				name: `Rust Bin: ${binName}`,
				type: "rust",
				request: "launch",
				command: `cargo run --bin ${binName}`,
				detected: true,
				framework: "Rust",
				autoReason: "entrypoint",
			};
		}
		return null;
	}

	if (
		ext === ".ts" ||
		ext === ".tsx" ||
		ext === ".mts" ||
		ext === ".cts" ||
		ext === ".js" ||
		ext === ".jsx" ||
		ext === ".mjs" ||
		ext === ".cjs"
	) {
		const isTs = ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts";
		const isComponent = ext === ".tsx" || ext === ".jsx";
		const hasFrontendParent = Boolean(
			nearestFramework?.framework && FRONTEND_FRAMEWORKS.has(nearestFramework.framework),
		);
		if (hasShebang) {
			return {
				id: AUTO_CONFIG_ID,
				name: `${isTs ? "TypeScript" : "Node.js"}: ${name}`,
				type: isTs ? "typescript" : "node",
				request: "launch",
				program: relFile,
				detected: true,
				framework: isTs ? "TypeScript" : "Node.js",
				autoReason: "entrypoint",
			};
		}
		if (isComponent && hasFrontendParent) {
			return null;
		}
		const lower = name.toLowerCase();
		const isKnownEntry =
			lower === "index.ts" ||
			lower === "main.ts" ||
			lower === "server.ts" ||
			lower === "cli.ts" ||
			lower === "index.js" ||
			lower === "main.js" ||
			lower === "server.js" ||
			lower === "cli.js";
		if ((!hasFrontendParent && isKnownEntry) || !nearestFramework) {
			return {
				id: AUTO_CONFIG_ID,
				name: `${isTs ? "TypeScript" : "Node.js"}: ${name}`,
				type: isTs ? "typescript" : "node",
				request: "launch",
				program: relFile,
				detected: true,
				framework: isTs ? "TypeScript" : "Node.js",
				autoReason: "entrypoint",
			};
		}
		return null;
	}

	if ((ext === ".java" || ext === ".kt") && !nearestFramework) {
		if (/\bpublic\s+static\s+void\s+main\b/.test(head) || /\bfun\s+main\s*\(/.test(head)) {
			return {
				id: AUTO_CONFIG_ID,
				name: `Java: ${name}`,
				type: "java",
				request: "launch",
				program: relFile,
				detected: true,
				framework: ext === ".kt" ? "Kotlin" : "Java",
				autoReason: "entrypoint",
			};
		}
	}

	if (ext === ".rb") {
		if (hasShebang || nearestFramework?.framework !== "Rails") {
			return {
				id: AUTO_CONFIG_ID,
				name: `Ruby: ${name}`,
				type: "ruby",
				request: "launch",
				program: relFile,
				detected: true,
				framework: "Ruby",
				autoReason: "entrypoint",
			};
		}
	}

	return null;
}

export function resolveAutoDebugConfig(
	worktreeRoot: string,
	currentFile?: string,
	mode: DebugSessionMode = "run",
): DebugConfiguration | null {
	if (!existsSync(worktreeRoot)) return null;

	const normalizedFile = currentFile?.trim().replaceAll("\\", "/") || undefined;
	const absFile = normalizedFile
		? isAbsolute(normalizedFile)
			? normalizedFile
			: resolve(worktreeRoot, normalizedFile)
		: undefined;
	const relFile = absFile ? toPosixRel(worktreeRoot, absFile) : undefined;
	const fileExists = Boolean(absFile && existsSync(absFile));

	// 1. If the active file is a test file, run/debug that exact test with the project's test runner!
	if (absFile && relFile && fileExists) {
		const testConfig = resolveTestFileConfig(worktreeRoot, absFile, relFile, mode);
		if (testConfig) return testConfig;
	}

	// 2. Walk UP from the active file's directory to find the nearest subproject/framework (monorepo-aware!).
	let nearestProjectConfig: DebugConfiguration | null = null;
	if (absFile) {
		const startDir = dirname(absFile);
		for (const dir of walkAncestors(startDir, worktreeRoot)) {
			const dirConfigs = detectDirectoryProjectConfigs(dir, worktreeRoot, mode);
			if (dirConfigs[0]) {
				nearestProjectConfig = { ...dirConfigs[0], id: AUTO_CONFIG_ID };
				break;
			}
		}
	}

	// 3. Check if the active file is directly runnable on its own (standalone script, main.go, __main__, etc.).
	if (absFile && relFile && fileExists) {
		const standalone = resolveStandaloneFileConfig(
			worktreeRoot,
			absFile,
			relFile,
			nearestProjectConfig,
		);
		if (standalone) return standalone;
	}

	// 4. Use the nearest owning subproject/framework (e.g. Controller.cs -> ASP.NET Core, Button.tsx -> Vite/Next.js, UserController.php -> Laravel).
	if (nearestProjectConfig) {
		return nearestProjectConfig;
	}

	// 5. Fallback to the primary workspace-level detected project (works even with no file open!).
	const workspaceDetected = detectFrameworkWorkspaceConfigs(worktreeRoot);
	if (workspaceDetected[0]) {
		return { ...workspaceDetected[0], id: AUTO_CONFIG_ID };
	}

	return null;
}
