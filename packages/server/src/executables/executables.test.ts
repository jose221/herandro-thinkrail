import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	buildRuleCommand,
	builtinFileExecutableRules,
	cancelFileExecutableAnalysisJob,
	clearFileExecutableOutput,
	createFileExecutableRule,
	deleteFileExecutableRule,
	detectWorkspaceExecutables,
	FILE_EXECUTABLES_REL_PATH,
	listFileExecutionContext,
	matchFileExecutables,
	readSavedFileExecutableRules,
	removeWorkspaceFileExecutables,
	renderTemplate,
	runFileExecutable,
	runFileExecutableAnalysis,
	setFileExecutableAnalysisRunner,
	setFileExecutableBrowserEnvResolver,
	setFileExecutableEnvironmentResolver,
	setFileExecutablePublisher,
	stopFileExecutable,
	updateFileExecutableRule,
} from "./index";

let dataDir = "";
let worktree = "";
let savedDataDir: string | undefined;

beforeEach(() => {
	savedDataDir = process.env.THINKRAIL_DATA_DIR;
	dataDir = mkdtempSync(join(tmpdir(), "thinkrail-exec-data-"));
	worktree = mkdtempSync(join(tmpdir(), "thinkrail-exec-ws-"));
	process.env.THINKRAIL_DATA_DIR = dataDir;
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([
			{ id: "w1", projectId: "p1", name: "w1", worktreePath: worktree, createdAt: 1 },
		]),
	);
});

afterEach(() => {
	setFileExecutablePublisher(null);
	setFileExecutableEnvironmentResolver(null);
	setFileExecutableAnalysisRunner(null);
	setFileExecutableBrowserEnvResolver(null);
	removeWorkspaceFileExecutables("w1");
	if (savedDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
	else process.env.THINKRAIL_DATA_DIR = savedDataDir;
	rmSync(dataDir, { recursive: true, force: true });
	rmSync(worktree, { recursive: true, force: true });
});

describe("executable rule templates", () => {
	test("renders tokens and shell-quotes values", () => {
		const rendered = buildRuleCommand(
			{
				id: "r",
				name: "Node",
				extension: ".js",
				command: "node {{file}} --dir {{dir}}",
				args: ["--name", "{{name}}"],
				enabled: true,
			},
			{ file: "scripts/run app.js", absFile: "/w/scripts/run app.js", worktreeRoot: "/w" },
		);
		expect(rendered).toBe("node 'scripts/run app.js' --dir scripts '--name' 'run app.js'");
		expect(
			renderTemplate("{{stem}} {{ext}}", {
				file: "a/b.test.ts",
				absFile: "/w/a/b.test.ts",
				worktreeRoot: "/w",
			}),
		).toBe("b.test .ts");
	});
});

describe("executable rule catalog", () => {
	test("creates, updates and deletes rules in .thinkrail/executables.json", () => {
		const created = createFileExecutableRule("w1", {
			name: "C# debug script",
			extension: "cs",
			regex: "-debug\\.cs$",
			command: "dotnet-script {{file}}",
			args: ["--"],
		});
		expect(created.rule.id).toBe("c-debug-script");
		expect(created.rule.extension).toBe(".cs");
		expect(created.rule.regex).toBe("-debug\\.cs$");
		const disk = JSON.parse(readFileSync(join(worktree, FILE_EXECUTABLES_REL_PATH), "utf8")) as {
			rules: unknown[];
		};
		expect(disk.rules).toHaveLength(1);

		const updated = updateFileExecutableRule("w1", created.rule.id, {
			name: "C# debug runner",
			placement: "host",
		});
		expect(updated.rule.name).toBe("C# debug runner");
		expect(updated.rule.command).toBe("dotnet-script {{file}}");
		expect(updated.rule.placement).toBe("host");

		const removed = deleteFileExecutableRule("w1", created.rule.id);
		expect(removed.rules).toHaveLength(0);
	});

	test("rejects rules with neither extension nor regex, or invalid regex", () => {
		expect(() =>
			createFileExecutableRule("w1", { name: "bad", command: "echo {{file}}" }),
		).toThrow();
		expect(() =>
			createFileExecutableRule("w1", {
				name: "bad",
				regex: "[",
				command: "echo {{file}}",
			}),
		).toThrow();
	});

	test("matches extension and regex rules and reports placement", () => {
		setFileExecutableEnvironmentResolver(() => ({
			workspaceId: "w1",
			sandboxActive: true,
			sandboxReady: false,
			defaultPlacement: "sandbox",
		}));
		mkdirSync(join(worktree, "scripts"), { recursive: true });
		writeFileSync(join(worktree, "scripts", "list-debug.cs"), "// hi\n");
		writeFileSync(join(worktree, "scripts", "list.cs"), "// hi\n");
		createFileExecutableRule("w1", {
			name: "Debug scripts",
			regex: "-debug\\.cs$",
			command: "echo {{file}}",
		});
		createFileExecutableRule("w1", {
			name: "C# with regex filter",
			extension: ".cs",
			regex: "list-debug",
			command: "echo filtered {{file}}",
		});
		createFileExecutableRule("w1", {
			name: "Host shell",
			extension: ".sh",
			command: "bash {{file}}",
			placement: "host",
		});
		const matches = matchFileExecutables("w1", "scripts/list-debug.cs");
		expect(matches.matches.map((item) => item.ruleName)).toEqual([
			"Debug scripts",
			"C# with regex filter",
		]);
		expect(matches.matches[0]?.effectivePlacement).toBe("sandbox");
		expect(matches.matches[0]?.commandPreview).toBe("echo scripts/list-debug.cs");
		expect(matchFileExecutables("w1", "scripts/list.cs").matches).toEqual([]);
	});

	test("sandbox-only rules fall back to host when the sandbox is disabled", async () => {
		writeFileSync(join(worktree, "only.sh"), "echo fallback\n");
		setFileExecutableEnvironmentResolver(() => ({
			workspaceId: "w1",
			sandboxActive: false,
			sandboxReady: false,
			defaultPlacement: "host",
		}));
		createFileExecutableRule("w1", {
			name: "Sandbox shell",
			extension: ".sh",
			command: "bash {{file}}",
			placement: "sandbox",
		});
		const match = matchFileExecutables("w1", "only.sh");
		expect(match.matches[0]?.effectivePlacement).toBe("host");
		const result = await runFileExecutable("w1", {
			ruleId: match.matches[0]?.ruleId ?? "",
			file: "only.sh",
		});
		expect(result.run.placement).toBe("host");
	});

	test("built-in rules share one command for extension families", () => {
		mkdirSync(join(worktree, "scripts"), { recursive: true });
		writeFileSync(join(worktree, "scripts", "list.mjs"), "// hi\n");
		writeFileSync(join(worktree, "scripts", "list.mts"), "// hi\n");
		writeFileSync(join(worktree, "scripts", "list.bash"), "echo hi\n");
		const builtins = builtinFileExecutableRules();
		const commands = builtins.map((rule) => rule.command);
		expect(new Set(commands).size).toBe(commands.length);
		expect(matchFileExecutables("w1", "scripts/list.mjs").matches[0]?.ruleId).toBe("builtin-js");
		expect(matchFileExecutables("w1", "scripts/list.mts").matches[0]?.ruleId).toBe("builtin-ts");
		expect(matchFileExecutables("w1", "scripts/list.bash").matches[0]?.ruleId).toBe("builtin-sh");
	});

	test("groups scanned detections that share one command", async () => {
		writeFileSync(join(worktree, "app.js"), "");
		writeFileSync(join(worktree, "app.mjs"), "");
		writeFileSync(join(worktree, "app.cjs"), "");
		const result = await detectWorkspaceExecutables("w1");
		const node = result.detections.find((item) => item.suggestedCommand === "node {{file}}");
		expect(node?.extensions).toEqual(expect.arrayContaining([".js", ".mjs", ".cjs"]));
		expect(node?.matches).toBe(3);
	});

	test("injects browser automation env and releases the lease after the run", async () => {
		writeFileSync(join(worktree, "e2e.js"), "console.log('playwright run')\n");
		const { setFileExecutableSpawnResolver } = await import("./index");
		let released = 0;
		let seenEnv: Record<string, string> | undefined;
		setFileExecutableEnvironmentResolver(() => ({
			workspaceId: "w1",
			sandboxActive: true,
			sandboxReady: true,
			defaultPlacement: "sandbox",
		}));
		setFileExecutableBrowserEnvResolver(async () => ({
			env: {
				THINKRAIL_BROWSER_CDP_URL: "http://browser:9223",
				PLAYWRIGHT_MCP_CDP_ENDPOINT: "http://browser:9223",
			},
			release: async () => {
				released += 1;
			},
		}));
		setFileExecutableSpawnResolver(() => ({
			sandbox: async (options) => {
				seenEnv = options.env;
				const stdout = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(Buffer.from("done\n"));
						controller.close();
					},
				});
				return { stdout, exited: Promise.resolve(0), kill: () => {} };
			},
		}));
		try {
			const result = await runFileExecutable("w1", {
				ruleId: "builtin-js",
				file: "e2e.js",
				placement: "sandbox",
			});
			expect(result.run.placement).toBe("sandbox");
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(seenEnv?.THINKRAIL_BROWSER_CDP_URL).toBe("http://browser:9223");
			expect(released).toBe(1);
		} finally {
			setFileExecutableSpawnResolver(null);
			setFileExecutableBrowserEnvResolver(null);
		}
	});

	test("detects extensions using built-in rules and ignoring node_modules", async () => {
		mkdirSync(join(worktree, "node_modules", "pkg"), { recursive: true });
		writeFileSync(join(worktree, "node_modules", "pkg", "index.js"), "");
		mkdirSync(join(worktree, "vendor", "lib"), { recursive: true });
		writeFileSync(join(worktree, "vendor", "lib", "dep.rb"), "");
		mkdirSync(join(worktree, "src"), { recursive: true });
		writeFileSync(join(worktree, "src", "app.ts"), "");
		writeFileSync(join(worktree, "src", "main.py"), "");
		writeFileSync(join(worktree, "src", "style.css"), "");
		const result = await detectWorkspaceExecutables("w1");
		expect(result.detections.map((item) => item.extension)).toEqual(
			expect.arrayContaining([".ts", ".py", ".css"]),
		);
		expect(result.detections.some((item) => item.extension === ".rb")).toBe(false);
		const ts = result.detections.find((item) => item.extension === ".ts");
		expect(ts?.executable).toBe(true);
		expect(ts?.coveredBy).toContain("TypeScript");
		const css = result.detections.find((item) => item.extension === ".css");
		expect(css?.executable).toBe(false);
	});
});

describe("executable runner", () => {
	test("runs a matched file on the host in the background and streams output", async () => {
		writeFileSync(join(worktree, "hello.sh"), "echo hello-exec\n");
		const events: unknown[] = [];
		setFileExecutablePublisher((event) => events.push(event));
		const result = await runFileExecutable("w1", { ruleId: "builtin-sh", file: "hello.sh" });
		expect(result.run.placement).toBe("host");
		await new Promise((resolve) => setTimeout(resolve, 200));
		const state = listFileExecutionContext("w1");
		const run = state.runs.find((item) => item.id === result.run.id);
		expect(run?.status).toBe("exited");
		expect(run?.exitCode).toBe(0);
		const output = (state.outputByRun[result.run.id] ?? []).map((entry) => entry.text).join("");
		expect(output).toContain("hello-exec");
		expect(events.length).toBeGreaterThan(0);
		clearFileExecutableOutput("w1", result.run.id);
		expect(listFileExecutionContext("w1").outputByRun[result.run.id]).toEqual([]);
	});

	test("honors a sandbox spawn resolver when the sandbox is active", async () => {
		writeFileSync(join(worktree, "hello.sh"), "echo hi\n");
		setFileExecutableEnvironmentResolver(() => ({
			workspaceId: "w1",
			sandboxActive: true,
			sandboxReady: true,
			defaultPlacement: "sandbox",
		}));
		const calls: string[] = [];
		setFileExecutableAnalysisRunner(null);
		const { setFileExecutableSpawnResolver } = await import("./index");
		setFileExecutableSpawnResolver((workspaceId) =>
			workspaceId === "w1"
				? {
						sandbox: async (options) => {
							calls.push(options.command);
							const stdout = new ReadableStream<Uint8Array>({
								start(controller) {
									controller.enqueue(Buffer.from("from-sandbox\n"));
									controller.close();
								},
							});
							return { stdout, exited: Promise.resolve(0), kill: () => {} };
						},
					}
				: null,
		);
		try {
			const result = await runFileExecutable("w1", { ruleId: "builtin-sh", file: "hello.sh" });
			expect(result.run.placement).toBe("sandbox");
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(calls[0]).toContain("bash hello.sh");
			const output = (listFileExecutionContext("w1").outputByRun[result.run.id] ?? [])
				.map((entry) => entry.text)
				.join("");
			expect(output).toContain("from-sandbox");
			await stopFileExecutable("w1", result.run.id);
		} finally {
			setFileExecutableSpawnResolver(null);
		}
	});
});

describe("executable AI analysis", () => {
	test("turns a model JSON response into saved rules", async () => {
		setFileExecutableAnalysisRunner(async () => ({
			text: JSON.stringify({
				summary: "Added scripts",
				rules: [
					{
						name: "C# debug script",
						extension: ".cs",
						command: "dotnet-script {{file}}",
						description: "Runs C# scripts",
					},
				],
			}),
			steps: ["tool: list_workspace_files"],
		}));
		const { job, rules } = await runFileExecutableAnalysis("w1", "run -debug.cs as scripts");
		expect(job.status).toBe("completed");
		expect(job.createdRules).toBe(1);
		expect(rules[0]?.extension).toBe(".cs");
		expect(readSavedFileExecutableRules("w1")).toHaveLength(1);
	});

	test("fails gracefully when the model does not return JSON", async () => {
		setFileExecutableAnalysisRunner(async () => ({ text: "not json" }));
		const { job } = await runFileExecutableAnalysis("w1", "something");
		expect(job.status).toBe("failed");
		expect(readSavedFileExecutableRules("w1")).toHaveLength(0);
	});

	test("cancels an analysis job", async () => {
		const { startFileExecutableAnalysisJob } = await import("./index");
		setFileExecutableAnalysisRunner(
			(_workspaceId, request) =>
				new Promise((resolve) => {
					request.signal?.addEventListener("abort", () => resolve(null), { once: true });
				}),
		);
		const { job } = startFileExecutableAnalysisJob("w1", "slow");
		expect(cancelFileExecutableAnalysisJob("w1", job.id).ok).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 50));
		const state = listFileExecutionContext("w1");
		expect(state.analysisJobs.find((item) => item.id === job.id)?.status).toBe("cancelled");
	});
});
