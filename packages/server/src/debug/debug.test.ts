import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DebugConfiguration, DebugEvent } from "@thinkrail/contracts";
import { DapDebugDriver } from "./dapClient";
import {
	AUTO_CONFIG_ID,
	closeAllDebugSessions,
	createDebugConfig,
	DapMessageParser,
	DbgpMessageParser,
	DEBUG_CONFIG_REL_PATH,
	deleteDebugConfig,
	detectWorkspaceDebugConfigs,
	encodeDapMessage,
	listDebugState,
	parseDbgpProperties,
	parseDbgpStackFrames,
	resolveAutoDebugConfig,
	resolveCurrentFileConfig,
	resolveWorkspaceAutoDebug,
	resolveWorkspacePython,
	runWorkspaceTarget,
	runWorkspaceTargets,
	saveDebugConfigs,
	setDebugBreakpoints,
	setDebugEnvironmentResolver,
	setDebugPrepareResolver,
	setDebugPublisher,
	setRunSpawnResolver,
	stopDebugSession,
	updateDebugConfig,
} from "./index";

let dataDir = "";
let worktree = "";
let savedDataDir: string | undefined;

beforeEach(() => {
	savedDataDir = process.env.THINKRAIL_DATA_DIR;
	dataDir = mkdtempSync(join(tmpdir(), "thinkrail-debug-data-"));
	worktree = mkdtempSync(join(tmpdir(), "thinkrail-debug-ws-"));
	process.env.THINKRAIL_DATA_DIR = dataDir;
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([
			{ id: "w1", projectId: "p1", name: "w1", worktreePath: worktree, createdAt: 1 },
		]),
	);
});

afterEach(async () => {
	setDebugPublisher(null);
	setRunSpawnResolver(null);
	setDebugEnvironmentResolver(null);
	setDebugPrepareResolver(null);
	await closeAllDebugSessions();
	if (savedDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
	else process.env.THINKRAIL_DATA_DIR = savedDataDir;
	rmSync(dataDir, { recursive: true, force: true });
	rmSync(worktree, { recursive: true, force: true });
});

describe("DAP framing", () => {
	test("encodes and parses chunked Content-Length DAP messages", () => {
		const parser = new DapMessageParser();
		const msg1 = encodeDapMessage({ seq: 1, type: "event", event: "initialized" });
		const msg2 = encodeDapMessage({
			seq: 2,
			type: "response",
			request_seq: 1,
			success: true,
			body: { ok: true },
		});
		const combined = Buffer.concat([msg1, msg2]);
		const firstHalf = combined.subarray(0, 18);
		const secondHalf = combined.subarray(18);
		expect(parser.feed(firstHalf)).toEqual([]);
		const parsed = parser.feed(secondHalf);
		expect(parsed).toHaveLength(2);
		expect(parsed[0]?.event).toBe("initialized");
		expect(parsed[1]?.success).toBe(true);
	});
});

test("a sandboxed DAP adapter runs through the environment spawn", async () => {
	const requests: Array<{ command?: string }> = [];
	let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
	const stdout = new ReadableStream<Uint8Array>({
		start(next) {
			controller = next;
		},
	});
	const stderr = new ReadableStream<Uint8Array>({
		start(next) {
			next.close();
		},
	});
	const spawned: string[][] = [];
	let seq = 0;
	const spawn = async (cmd: string[]) => {
		spawned.push(cmd);
		return {
			write(data: Uint8Array | string) {
				const text = typeof data === "string" ? data : new TextDecoder().decode(data);
				const body = text.slice(text.indexOf("\r\n\r\n") + 4);
				const request = JSON.parse(body) as { seq: number; type: string; command?: string };
				requests.push(request);
				if (request.type !== "request") return;
				controller?.enqueue(
					encodeDapMessage({
						seq: ++seq,
						type: "response",
						request_seq: request.seq,
						success: true,
						command: request.command,
						body: {},
					}),
				);
			},
			end() {},
			stdout,
			stderr,
			exited: new Promise<number>(() => {}),
			kill() {},
		};
	};
	const callbacks = {
		onRunning() {},
		onPaused() {},
		onOutput() {},
		onBreakpointsUpdated() {},
		onTerminated() {},
	};
	const driver = new DapDebugDriver(
		worktree,
		{ id: "sandboxed", name: "sandboxed", type: "go", request: "launch" },
		callbacks as never,
		() => ({ cmd: ["fake-adapter"], launchArgs: {} }),
		{
			container: "tr-sandbox-1",
			ingressPort: 49152,
			spawn,
			inspectorUrl: (url) => url,
		},
	);
	await driver.start([]);
	expect(spawned).toEqual([["fake-adapter"]]);
	expect(requests.map((request) => request.command)).toEqual([
		"initialize",
		"launch",
		"configurationDone",
	]);
	await driver.stop();
});

describe("DBGp framing & XML parsing (PHP Xdebug)", () => {
	test("parses length-prefixed NUL-terminated DBGp frames across chunks", () => {
		const parser = new DbgpMessageParser();
		const xml1 = '<?xml version="1.0"?><init fileuri="file:///app/index.php"/>';
		const xml2 = '<response command="run" status="break" transaction_id="1"/>';
		const frame1 = Buffer.from(`${Buffer.byteLength(xml1)}\0${xml1}\0`, "utf8");
		const frame2 = Buffer.from(`${Buffer.byteLength(xml2)}\0${xml2}\0`, "utf8");
		const combined = Buffer.concat([frame1, frame2]);
		expect(parser.feed(combined.subarray(0, 12))).toEqual([]);
		const parsed = parser.feed(combined.subarray(12));
		expect(parsed).toEqual([xml1, xml2]);
	});

	test("maps DBGp stack frames and base64-encoded properties", () => {
		const stackXml = `<response command="stack_get" transaction_id="2"><stack level="0" type="file" filename="file://${worktree}/src/index.php" lineno="42" where="App\\Controller::run"/></response>`;
		const frames = parseDbgpStackFrames(stackXml, worktree);
		expect(frames).toHaveLength(1);
		expect(frames[0]?.name).toBe("App\\Controller::run");
		expect(frames[0]?.path).toBe("src/index.php");
		expect(frames[0]?.line).toBe(42);

		const b64 = Buffer.from("hello php", "utf8").toString("base64");
		const propXml = `<response command="context_get"><property name="$msg" fullname="$msg" type="string" encoding="base64"><![CDATA[${b64}]]></property><property name="$items" fullname="$items" type="array" children="1" numchildren="3"></property></response>`;
		let nextRef = 10;
		const vars = parseDbgpProperties(propXml, () => nextRef++);
		expect(vars).toHaveLength(2);
		expect(vars[0]).toMatchObject({ name: "$msg", value: '"hello php"', type: "string" });
		expect(vars[1]).toMatchObject({ name: "$items", value: "array (3)", variablesReference: 10 });
	});
});

describe("debug configurations and breakpoints", () => {
	test("resolves Current File adapter by extension", () => {
		expect(resolveCurrentFileConfig("cmd/main.go").type).toBe("go");
		expect(resolveCurrentFileConfig("app/train.py").type).toBe("python");
		expect(resolveCurrentFileConfig("src/main.rs").type).toBe("rust");
		expect(resolveCurrentFileConfig("scripts/build.sh").type).toBe("shell");
		expect(resolveCurrentFileConfig("src/index.ts").type).toBe("typescript");
		expect(resolveCurrentFileConfig("src/Program.cs").type).toBe("dotnet");
		expect(resolveCurrentFileConfig("src/Api/Api.csproj").type).toBe("dotnet");
		expect(resolveCurrentFileConfig("public/index.php").type).toBe("php");
		expect(resolveCurrentFileConfig("src/Main.java").type).toBe("java");
		expect(resolveCurrentFileConfig("app/server.rb").type).toBe("ruby");
	});

	test("dynamically auto-detects .NET Core, PHP, TypeScript, Python, Go, and Rust targets", () => {
		// .NET Core
		mkdirSync(join(worktree, "src", "WebApi"), { recursive: true });
		writeFileSync(join(worktree, "src", "WebApi", "WebApi.csproj"), "<Project />");
		// PHP Laravel + Composer
		writeFileSync(join(worktree, "artisan"), "#!/usr/bin/env php\n");
		writeFileSync(
			join(worktree, "composer.json"),
			JSON.stringify({ scripts: { dev: "php artisan serve" } }),
		);
		// TypeScript + Bun package.json
		writeFileSync(join(worktree, "bun.lock"), "");
		writeFileSync(
			join(worktree, "package.json"),
			JSON.stringify({ scripts: { dev: "bun run src/index.ts" } }),
		);
		writeFileSync(join(worktree, "src", "index.ts"), "console.log('hi');\n");
		// Python + workspace .venv
		mkdirSync(join(worktree, ".venv", "bin"), { recursive: true });
		writeFileSync(join(worktree, ".venv", "bin", "python"), "#!/bin/sh\n");
		writeFileSync(join(worktree, "manage.py"), "print('django')\n");
		// Go + Rust
		writeFileSync(join(worktree, "go.mod"), "module example.com/app\n");
		mkdirSync(join(worktree, "cmd", "api"), { recursive: true });
		writeFileSync(join(worktree, "cmd", "api", "main.go"), "package main\n");
		writeFileSync(join(worktree, "Cargo.toml"), '[package]\nname = "demo-crate"\n');

		expect(resolveWorkspacePython(worktree)).toBe(join(worktree, ".venv", "bin", "python"));

		const detected = detectWorkspaceDebugConfigs(worktree);
		expect(detected.every((cfg) => cfg.detected === true)).toBe(true);
		expect(
			detected.some((cfg) => cfg.type === "dotnet" && cfg.program === "src/WebApi/WebApi.csproj"),
		).toBe(true);
		expect(detected.some((cfg) => cfg.type === "php" && cfg.program === "artisan")).toBe(true);
		expect(
			detected.some((cfg) => cfg.type === "php" && cfg.request === "attach" && cfg.port === 9003),
		).toBe(true);
		expect(
			detected.some((cfg) => cfg.type === "typescript" && cfg.program === "src/index.ts"),
		).toBe(true);
		expect(detected.some((cfg) => cfg.command === "bun run dev")).toBe(true);
		expect(detected.some((cfg) => cfg.type === "python" && cfg.program === "manage.py")).toBe(true);
		expect(detected.some((cfg) => cfg.type === "go" && cfg.program === "cmd/api")).toBe(true);
		expect(
			detected.some((cfg) => cfg.type === "rust" && cfg.program === "target/debug/demo-crate"),
		).toBe(true);
	});

	test("zero-config Auto resolves frameworks, tests, standalone scripts, and monorepo subprojects", () => {
		// 1. Frontend Next.js + Vitest subproject
		mkdirSync(join(worktree, "frontend", "src", "components"), { recursive: true });
		writeFileSync(
			join(worktree, "frontend", "package.json"),
			JSON.stringify({
				scripts: { dev: "next dev" },
				dependencies: { next: "15.0.0" },
				devDependencies: { vitest: "2.0.0" },
			}),
		);
		writeFileSync(
			join(worktree, "frontend", "src", "components", "Button.tsx"),
			"export const Button = () => <button />;\n",
		);
		writeFileSync(
			join(worktree, "frontend", "src", "math.test.ts"),
			"import { expect, test } from 'vitest';\n",
		);

		const nextAuto = resolveAutoDebugConfig(worktree, "frontend/src/components/Button.tsx");
		expect(nextAuto).toMatchObject({
			id: AUTO_CONFIG_ID,
			framework: "Next.js",
			cwd: "frontend",
			autoReason: "framework",
		});

		const vitestAuto = resolveAutoDebugConfig(worktree, "frontend/src/math.test.ts");
		expect(vitestAuto).toMatchObject({
			id: AUTO_CONFIG_ID,
			framework: "Vitest",
			cwd: "frontend",
			autoReason: "test",
		});
		expect(vitestAuto?.command).toContain("vitest run src/math.test.ts");

		// 2. Backend ASP.NET Core + xUnit subprojects
		mkdirSync(join(worktree, "backend-dotnet", "Services"), { recursive: true });
		writeFileSync(
			join(worktree, "backend-dotnet", "WebApi.csproj"),
			'<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
		);
		writeFileSync(
			join(worktree, "backend-dotnet", "Services", "OrderService.cs"),
			"public class OrderService {}\n",
		);
		const dotnetAuto = resolveAutoDebugConfig(worktree, "backend-dotnet/Services/OrderService.cs");
		expect(dotnetAuto).toMatchObject({
			type: "dotnet",
			framework: "ASP.NET Core",
			program: "backend-dotnet/WebApi.csproj",
			autoReason: "framework",
		});

		mkdirSync(join(worktree, "backend-dotnet-tests"), { recursive: true });
		writeFileSync(
			join(worktree, "backend-dotnet-tests", "WebApi.Tests.csproj"),
			'<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="xunit" /></ItemGroup></Project>',
		);
		writeFileSync(
			join(worktree, "backend-dotnet-tests", "OrderTests.cs"),
			"public class OrderTests {}\n",
		);
		const dotnetTestAuto = resolveAutoDebugConfig(worktree, "backend-dotnet-tests/OrderTests.cs");
		expect(dotnetTestAuto).toMatchObject({
			type: "dotnet",
			framework: ".NET Test",
			autoReason: "test",
		});

		// 3. Backend Laravel + Pest subproject
		mkdirSync(join(worktree, "backend-php", "app", "Http", "Controllers"), { recursive: true });
		mkdirSync(join(worktree, "backend-php", "tests", "Feature"), { recursive: true });
		mkdirSync(join(worktree, "backend-php", "vendor", "bin"), { recursive: true });
		writeFileSync(join(worktree, "backend-php", "artisan"), "#!/usr/bin/env php\n");
		writeFileSync(join(worktree, "backend-php", "vendor", "bin", "pest"), "#!/bin/sh\n");
		writeFileSync(
			join(worktree, "backend-php", "app", "Http", "Controllers", "UserController.php"),
			"<?php\nclass UserController {}\n",
		);
		writeFileSync(
			join(worktree, "backend-php", "tests", "Feature", "UserTest.php"),
			"<?php\ntest('ok', fn () => expect(true)->toBeTrue());\n",
		);
		const laravelAuto = resolveAutoDebugConfig(
			worktree,
			"backend-php/app/Http/Controllers/UserController.php",
		);
		expect(laravelAuto).toMatchObject({
			type: "php",
			framework: "Laravel",
			program: "backend-php/artisan",
			autoReason: "framework",
		});
		const pestAuto = resolveAutoDebugConfig(worktree, "backend-php/tests/Feature/UserTest.php");
		expect(pestAuto).toMatchObject({
			type: "php",
			framework: "Pest",
			cwd: "backend-php",
			autoReason: "test",
		});

		// 4. Backend FastAPI subproject + standalone Python script
		mkdirSync(join(worktree, "backend-py", "routers"), { recursive: true });
		writeFileSync(join(worktree, "backend-py", "requirements.txt"), "fastapi==0.115.0\nuvicorn\n");
		writeFileSync(
			join(worktree, "backend-py", "main.py"),
			"from fastapi import FastAPI\napi = FastAPI()\n",
		);
		writeFileSync(join(worktree, "backend-py", "routers", "users.py"), "def list_users(): pass\n");
		const fastApiAuto = resolveAutoDebugConfig(worktree, "backend-py/routers/users.py");
		expect(fastApiAuto).toMatchObject({
			type: "python",
			framework: "FastAPI",
			cwd: "backend-py",
			autoReason: "framework",
		});
		expect(fastApiAuto?.command).toContain("uvicorn main:api");

		mkdirSync(join(worktree, "scripts"), { recursive: true });
		writeFileSync(
			join(worktree, "scripts", "sync.py"),
			'if __name__ == "__main__":\n    print("ok")\n',
		);
		const pyScriptAuto = resolveAutoDebugConfig(worktree, "scripts/sync.py");
		expect(pyScriptAuto).toMatchObject({
			type: "python",
			program: "scripts/sync.py",
			autoReason: "entrypoint",
		});

		// 5. Go test + Go main entrypoint + workspace-level RPC helper
		mkdirSync(join(worktree, "go-svc", "cmd", "api"), { recursive: true });
		writeFileSync(join(worktree, "go-svc", "go.mod"), "module example.com/gosvc\n");
		writeFileSync(
			join(worktree, "go-svc", "cmd", "api", "main.go"),
			"package main\nfunc main() {}\n",
		);
		writeFileSync(join(worktree, "go-svc", "handler_test.go"), "package gosvc\n");
		expect(resolveAutoDebugConfig(worktree, "go-svc/handler_test.go")).toMatchObject({
			type: "go",
			framework: "Go Test",
			autoReason: "test",
		});
		expect(resolveAutoDebugConfig(worktree, "go-svc/cmd/api/main.go")).toMatchObject({
			type: "go",
			program: "go-svc/cmd/api",
			autoReason: "entrypoint",
		});

		const viaRpc = resolveWorkspaceAutoDebug("w1", "backend-dotnet/Services/OrderService.cs");
		expect(viaRpc.config?.framework).toBe("ASP.NET Core");
	});

	test("persists and reloads .thinkrail/debug.json and imports .vscode/launch.json", () => {
		mkdirSync(join(worktree, ".vscode"), { recursive: true });
		writeFileSync(
			join(worktree, ".vscode", "launch.json"),
			JSON.stringify({
				version: "0.2.0",
				configurations: [
					{ name: "API Server", type: "node", request: "launch", program: "server.js" },
				],
			}),
		);
		const imported = listDebugState("w1");
		expect(imported.configs).toHaveLength(1);
		expect(imported.configs[0]?.name).toBe("API Server");

		const saved = saveDebugConfigs("w1", [
			{ id: "dev-api", name: "Dev API", type: "bun", request: "launch", program: "src/api.ts" },
		]);
		expect(saved.configPath).toBe(DEBUG_CONFIG_REL_PATH);
		expect(readFileSync(join(worktree, DEBUG_CONFIG_REL_PATH), "utf8")).toContain("Dev API");
		expect(listDebugState("w1").configs[0]?.id).toBe("dev-api");
	});

	test("creates, updates and deletes saved configurations without persisting detected entries", () => {
		writeFileSync(join(worktree, "main.py"), "print('hi')\n");
		const detected = detectWorkspaceDebugConfigs(worktree).find((c) =>
			c.id.startsWith("auto-python"),
		);
		expect(detected).toBeDefined();

		const created = createDebugConfig("w1", {
			name: "Dev API",
			type: "bun",
			request: "launch",
			program: "src/index.ts",
			env: { PORT: "3000" },
		});
		expect(created.config.id).toBe("dev-api");
		expect(created.configs.some((c) => c.id === "dev-api")).toBe(true);
		const disk = JSON.parse(readFileSync(join(worktree, DEBUG_CONFIG_REL_PATH), "utf8")) as {
			configurations: DebugConfiguration[];
		};
		expect(disk.configurations.map((c) => c.id)).toEqual(["dev-api"]);
		expect(disk.configurations.every((c) => c.detected !== true)).toBe(true);

		const updated = updateDebugConfig("w1", "dev-api", { name: "API server", args: ["--watch"] });
		expect(updated.config.name).toBe("API server");
		expect(updated.config.args).toEqual(["--watch"]);
		expect(updated.config.env).toEqual({ PORT: "3000" });

		expect(() => createDebugConfig("w1", { name: "API server", type: "node" })).toThrow(
			/already exists/,
		);
		expect(() => updateDebugConfig("w1", detected?.id ?? "auto-python", { name: "Nope" })).toThrow(
			/auto-detected/,
		);
		expect(() => deleteDebugConfig("w1", detected?.id ?? "auto-python")).toThrow(/auto-detected/);

		const removed = deleteDebugConfig("w1", "dev-api");
		expect(removed.deleted.id).toBe("dev-api");
		expect(removed.configs.some((c) => c.id === "dev-api")).toBe(false);
		expect(removed.configs.some((c) => c.detected === true)).toBe(true);
		expect(listDebugState("w1").configs.some((c) => c.id === "dev-api")).toBe(false);
	});

	test("reports host or sandbox environment from the resolver", () => {
		expect(listDebugState("w1").environment).toMatchObject({ kind: "host", debugSupported: true });
		setDebugEnvironmentResolver(() => ({
			kind: "sandbox",
			sandboxMode: "project",
			container: "tr-sandbox-env1",
			runSupported: true,
			debugSupported: true,
		}));
		try {
			expect(listDebugState("w1").environment).toMatchObject({
				kind: "sandbox",
				container: "tr-sandbox-env1",
				debugSupported: true,
			});
		} finally {
			setDebugEnvironmentResolver(null);
		}
	});

	test("config CRUD emits configs events so the panel updates live", () => {
		const events: DebugEvent[] = [];
		setDebugPublisher((event) => events.push(event));
		const created = createDebugConfig("w1", {
			name: "Live API",
			type: "shell",
			request: "launch",
			command: "echo live",
		});
		updateDebugConfig("w1", created.config.id, { command: "echo updated" });
		deleteDebugConfig("w1", created.config.id);
		const configEvents = events.filter((event) => event.kind === "configs");
		expect(configEvents).toHaveLength(3);
		expect(configEvents[0]?.configs?.some((c) => c.id === "live-api")).toBe(true);
		expect(configEvents[1]?.configs?.find((c) => c.id === "live-api")?.command).toBe(
			"echo updated",
		);
		expect(configEvents[2]?.configs?.some((c) => c.id === "live-api")).toBe(false);
		expect(configEvents[2]?.configPath).toBe(DEBUG_CONFIG_REL_PATH);
	});

	test("awaits the host prepare resolver before launching a session", async () => {
		const calls: string[] = [];
		setDebugPrepareResolver(async (workspaceId, mode) => {
			calls.push(`${workspaceId}:${mode}`);
			await Promise.resolve();
		});
		saveDebugConfigs("w1", [
			{ id: "prep", name: "Prep", type: "shell", request: "launch", command: "echo prep" },
		]);
		await runWorkspaceTargets("w1", { configId: "prep" });
		expect(calls).toEqual(["w1:run"]);
		await stopDebugSession("w1", undefined, true);
	});

	test("all=true launches every saved non-compound configuration at once", async () => {
		saveDebugConfigs("w1", [
			{ id: "a", name: "A", type: "shell", request: "launch", command: "echo a" },
			{ id: "b", name: "B", type: "shell", request: "launch", command: "echo b" },
			{
				id: "ab",
				name: "All",
				type: "shell",
				request: "launch",
				compounds: ["a", "b"],
			},
		]);
		const result = await runWorkspaceTargets("w1", { all: true });
		expect(result.sessions.map((s) => s.configId).sort()).toEqual(["a", "b"]);
		await stopDebugSession("w1", undefined, true);
	});

	test("all=true falls back to the auto-detected primary targets", async () => {
		writeFileSync(join(worktree, "go.mod"), "module example.com/allauto\n");
		writeFileSync(join(worktree, "main.go"), "package main\nfunc main() {}\n");
		mkdirSync(join(worktree, "frontend"), { recursive: true });
		writeFileSync(
			join(worktree, "frontend", "package.json"),
			JSON.stringify({
				scripts: { dev: "vite" },
				dependencies: { react: "19.0.0" },
				devDependencies: { vite: "6.0.0" },
			}),
		);
		const result = await runWorkspaceTargets("w1", { all: true });
		expect(result.sessions).toHaveLength(2);
		expect(result.sessions.some((s) => s.adapterType === "go")).toBe(true);
		expect(result.sessions.some((s) => s.configName.includes("frontend"))).toBe(true);
		await stopDebugSession("w1", undefined, true);
	});

	test("configIds launches only the requested configurations", async () => {
		saveDebugConfigs("w1", [
			{ id: "x", name: "X", type: "shell", request: "launch", command: "echo x" },
			{ id: "y", name: "Y", type: "shell", request: "launch", command: "echo y" },
		]);
		const result = await runWorkspaceTargets("w1", { configIds: ["x"] });
		expect(result.sessions.map((s) => s.configId)).toEqual(["x"]);
		await stopDebugSession("w1", undefined, true);
	});

	test("deduplicates and stores workspace breakpoints", async () => {
		const bps = await setDebugBreakpoints("w1", [
			{ id: "1", path: "src/a.ts", line: 10, enabled: true },
			{ id: "2", path: "src/a.ts", line: 10, enabled: true },
			{ id: "3", path: "src/a.ts", line: 20, enabled: false, condition: "x > 5" },
		]);
		expect(bps).toHaveLength(2);
		expect(bps[1]?.condition).toBe("x > 5");
		expect(listDebugState("w1").breakpoints).toHaveLength(2);
	});
});

describe("runWorkspaceTarget", () => {
	test("runs a shell script and streams stdout through DebugEvent", async () => {
		writeFileSync(join(worktree, "hello.sh"), "echo hello-thinkrail-debug\n");
		const events: DebugEvent[] = [];
		const done = new Promise<void>((resolveDone) => {
			setDebugPublisher((event) => {
				events.push(event);
				if (event.kind === "terminated") resolveDone();
			});
		});

		const session = await runWorkspaceTarget("w1", { currentFile: "hello.sh" });
		expect(session.mode).toBe("run");
		await done;

		const combinedStdout = events
			.filter((e) => e.kind === "output" && e.output?.category === "stdout")
			.map((e) => e.output?.text ?? "")
			.join("");
		expect(combinedStdout).toContain("hello-thinkrail-debug");
	});

	test("detects Go + React full-stack workspace and synthesizes compound All target", () => {
		writeFileSync(join(worktree, "go.mod"), "module example.com/fullstack\n");
		writeFileSync(join(worktree, "main.go"), "package main\nfunc main() {}\n");
		mkdirSync(join(worktree, "frontend"), { recursive: true });
		writeFileSync(
			join(worktree, "frontend", "package.json"),
			JSON.stringify({
				scripts: { dev: "vite" },
				dependencies: { react: "19.0.0" },
				devDependencies: { vite: "6.0.0" },
			}),
		);

		const configs = detectWorkspaceDebugConfigs(worktree);
		const compound = configs.find((c) => c.id === "auto-compound-all");
		expect(compound).toBeDefined();
		expect(compound?.compounds).toHaveLength(2);
		expect(compound?.name).toContain("Go");
		expect(compound?.name).toContain("React + Vite");
		expect(configs.some((c) => c.type === "go" && c.program === ".")).toBe(true);
		expect(configs.some((c) => c.cwd === "frontend" && c.framework === "React + Vite")).toBe(true);

		const autoDefault = resolveAutoDebugConfig(worktree);
		expect(autoDefault?.compounds).toHaveLength(2);
	});

	test("runs multiple targets concurrently via compound config and isolates output & stop per session", async () => {
		saveDebugConfigs("w1", [
			{
				id: "svc-go",
				name: "Go Backend",
				type: "shell",
				request: "launch",
				command: "echo go-ready && sleep 2",
			},
			{
				id: "svc-react",
				name: "React Frontend",
				type: "shell",
				request: "launch",
				command: "echo react-ready && sleep 2",
			},
			{
				id: "svc-all",
				name: "All: Go + React",
				type: "shell",
				request: "launch",
				compounds: ["svc-go", "svc-react"],
			},
		]);

		const res = await runWorkspaceTargets("w1", { configId: "svc-all" });
		expect(res.sessions).toHaveLength(2);

		// Give both child shells a moment to flush their echo lines.
		await new Promise((r) => setTimeout(r, 150));

		const state = listDebugState("w1");
		expect(state.sessions).toHaveLength(2);
		const goSession = state.sessions.find((s) => s.configId === "svc-go");
		const reactSession = state.sessions.find((s) => s.configId === "svc-react");
		expect(goSession?.status).toBe("running");
		expect(reactSession?.status).toBe("running");

		const goOut = (state.outputBySession[goSession?.sessionId ?? ""] ?? [])
			.map((e) => e.text)
			.join("");
		const reactOut = (state.outputBySession[reactSession?.sessionId ?? ""] ?? [])
			.map((e) => e.text)
			.join("");
		expect(goOut).toContain("go-ready");
		expect(goOut).not.toContain("react-ready");
		expect(reactOut).toContain("react-ready");
		expect(reactOut).not.toContain("go-ready");

		// Stopping only Go keeps React running!
		await stopDebugSession("w1", goSession?.sessionId);
		const midState = listDebugState("w1");
		expect(midState.sessions.find((s) => s.configId === "svc-go")?.status).toBe("stopped");
		expect(midState.sessions.find((s) => s.configId === "svc-react")?.status).toBe("running");

		// Stop all terminates React too.
		await stopDebugSession("w1", undefined, true);
		const endState = listDebugState("w1");
		expect(endState.sessions.every((s) => s.status === "stopped")).toBe(true);
	});
});

test("a host RunSpawnResolver sends a run target into the sandbox", async () => {
	const calls: Array<{ cmd: string[]; cwd: string; runEnv: NodeJS.ProcessEnv }> = [];
	setRunSpawnResolver((workspaceId) =>
		workspaceId === "w1"
			? async (cmd, options) => {
					calls.push({ cmd, cwd: options.cwd, runEnv: options.runEnv });
					const stdout = new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(Buffer.from("sandbox-run\n"));
							controller.close();
						},
					});
					return { stdout, exited: Promise.resolve(0), kill: () => {} };
				}
			: null,
	);
	saveDebugConfigs("w1", [
		{ id: "sandbox", name: "Sandbox run", type: "shell", request: "launch", command: "echo hi" },
	]);
	const result = await runWorkspaceTarget("w1", { configId: "sandbox" });
	await new Promise((resolve) => setTimeout(resolve, 100));
	const state = listDebugState("w1");
	const output = (state.outputBySession[result.sessionId] ?? [])
		.map((entry) => entry.text)
		.join("");
	expect(calls).toHaveLength(1);
	expect(calls[0]?.cwd).toBe(worktree);
	expect(calls[0]?.cmd).toEqual(["sh", "-c", "echo hi"]);
	expect(output).toContain("sandbox-run");
});
