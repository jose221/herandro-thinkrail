import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStaticRunReport, RunsManager, validateRunParams } from "./manager";
import { parseEnvText, RunsStore, redactEnvText } from "./store";

test("parseEnvText and redactEnvText handle comments, exports, quotes, and secrets", () => {
	const text = [
		"# comment",
		"export APP_ENV=staging",
		'GREETING="hello world"',
		"API_TOKEN=super-secret-value",
		"DB_PASSWORD=topsecret",
	].join("\n");

	expect(parseEnvText(text)).toEqual({
		APP_ENV: "staging",
		GREETING: "hello world",
		API_TOKEN: "super-secret-value",
		DB_PASSWORD: "topsecret",
	});
	expect(redactEnvText(text)).toContain("APP_ENV=staging");
	expect(redactEnvText(text)).toContain("API_TOKEN=***");
	expect(redactEnvText(text)).toContain("DB_PASSWORD=***");
	expect(redactEnvText(text)).not.toContain("super-secret-value");
});

test("RunsStore separates project and global scopes and persists script, .env, params.json, and sub-scripts", () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-runs-"));
	try {
		const store = new RunsStore(dir);
		const globalRun = store.save({
			id: "global-hello",
			title: "Global Hello",
			description: "Global script",
			scope: "global",
			environment: "host",
			tag: "automation",
			script: "#!/usr/bin/env bash\necho $GREETING\n",
			envText: "GREETING=hola\n",
		});
		const projectRun = store.save({
			id: "proj-deploy",
			title: "Deploy",
			description: "Project deploy",
			scope: "project",
			projectId: "p-1",
			environment: "sandbox",
			tag: "deploy",
			script: "#!/usr/bin/env bash\necho deploy $TARGET\n",
			envText: "TARGET=staging\n",
			paramsSchema: {
				title: "Options",
				subScriptField: "ACTION",
				fields: [
					{
						key: "ACTION",
						title: "Action",
						type: "select",
						defaultValue: "check",
						options: [{ label: "Check", value: "check" }],
					},
					{
						key: "SECRET_KEY",
						title: "Secret",
						type: "secret",
						defaultValue: null,
					},
				],
			},
			subScripts: [
				{
					id: "check",
					title: "Check",
					script: "#!/usr/bin/env bash\necho sub:$TARGET\n",
				},
			],
		});

		expect(
			store
				.list("p-1")
				.runs.map((r) => r.id)
				.sort(),
		).toEqual(["global-hello", "proj-deploy"]);
		expect(store.list("p-2").runs.map((r) => r.id)).toEqual(["global-hello"]);
		expect(store.list("p-1").tags).toEqual(["automation", "deploy"]);
		expect(globalRun.envText).toBe("GREETING=hola\n");
		expect(projectRun.subScripts[0]?.id).toBe("check");

		const validated = validateRunParams(projectRun.paramsSchema, {
			ACTION: "check",
			SECRET_KEY: "abc",
		});
		expect(validated.env).toEqual({ ACTION: "check", SECRET_KEY: "abc" });
		expect(validated.summary).toEqual({ ACTION: "check", SECRET_KEY: "***" });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("RunsManager executes sub-script with inherited parent .env and records output history", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-runs-mgr-"));
	try {
		const store = new RunsStore(dir);
		store.save({
			id: "env-test",
			title: "Env test",
			description: "Checks inherited env",
			scope: "global",
			environment: "host",
			tag: "test",
			script: "#!/usr/bin/env bash\necho main:$PARENT_VAR\n",
			envText: "PARENT_VAR=inherited-ok\n",
			subScripts: [
				{
					id: "child",
					title: "Child",
					script: "#!/usr/bin/env bash\necho child:$PARENT_VAR\n",
				},
			],
		});

		const finished = await new Promise<{
			output: string;
			state: string;
			exitCode?: number | null;
		}>((resolve) => {
			const mgr = new RunsManager({
				store,
				resolveWorkspaceCwd: () => dir,
				onState: (rec) => {
					if (rec.state !== "running") {
						resolve(rec);
					}
				},
			});
			void mgr.execute({
				id: "env-test",
				scope: "global",
				workspaceId: "w-1",
				subScriptId: "child",
			});
		});

		expect(finished.state).toBe("succeeded");
		expect(finished.exitCode).toBe(0);
		expect(finished.output.trim()).toBe("child:inherited-ok");
		expect(store.history("env-test", "global")).toHaveLength(1);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("validateRunParams supports conditional visibility, multiselect, and pairs backward compatibly", () => {
	const schema = {
		title: "Products",
		fields: [
			{
				key: "MODE",
				title: "Mode",
				type: "select" as const,
				required: true,
				defaultValue: "single",
				options: [
					{ label: "Single", value: "single" },
					{ label: "All products", value: "all" },
				],
			},
			{
				key: "PRODUCTS",
				title: "Products",
				type: "multiselect" as const,
				required: true,
				visibleWhen: { field: "MODE", equals: "all" },
				options: [
					{ label: "Flights", value: "flights" },
					{ label: "Hotels", value: "hotels" },
					{ label: "Packages", value: "packages" },
				],
			},
			{
				key: "ROUTES",
				title: "Routes",
				type: "pairs" as const,
				required: true,
				visibleWhen: { field: "PRODUCTS", in: ["flights", "packages"] },
			},
		],
	};

	expect(validateRunParams(schema, { MODE: "single" }).env).toEqual({ MODE: "single" });
	expect(() => validateRunParams(schema, { MODE: "all" })).toThrow("Missing required parameter");
	expect(() => validateRunParams(schema, { MODE: "all", PRODUCTS: "invalid" })).toThrow(
		"Invalid option",
	);
	expect(validateRunParams(schema, { MODE: "all", PRODUCTS: "hotels" }).env).toEqual({
		MODE: "all",
		PRODUCTS: "hotels",
	});
	expect(
		validateRunParams(schema, {
			MODE: "all",
			PRODUCTS: "flights,packages",
			ROUTES: '[{"from":"BOG","to":"MDE"},{"from":"CUN","to":"MEX"}]',
		}).env,
	).toEqual({
		MODE: "all",
		PRODUCTS: "flights,packages",
		ROUTES: '[{"from":"BOG","to":"MDE"},{"from":"CUN","to":"MEX"}]',
	});
});

test("RunsManager generates and persists quick/advanced static reports inline and as .md file", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-runs-report-"));
	try {
		const store = new RunsStore(dir);
		const saved = store.save({
			id: "rep-test",
			title: "Report test",
			description: "Tests report generation",
			scope: "global",
			environment: "host",
			tag: "report",
			script: "#!/usr/bin/env bash\necho line1\necho line2\n",
			reportConfig: {
				enabled: true,
				depth: "advanced",
				mode: "static",
				format: "file",
			},
		});
		const quickMd = buildStaticRunReport(
			saved,
			{
				executionId: "ex-1",
				runId: saved.id,
				state: "succeeded",
				exitCode: 0,
				startedAt: 1,
				durationMs: 120,
				environment: "host",
				paramsSummary: {},
				output: "hello",
			},
			dir,
			{ enabled: true, depth: "quick", mode: "static", format: "inline" },
		);
		expect(quickMd).toContain("## Report test — succeeded");
		expect(quickMd).not.toContain("```mermaid");

		const manager = new RunsManager({ store, resolveWorkspaceCwd: () => dir });
		const finished = await new Promise<import("@thinkrail/contracts").RunExecutionRecord>(
			(resolve) => {
				const withHook = new RunsManager({
					store,
					resolveWorkspaceCwd: () => dir,
					onState: (rec) => {
						if (rec.reportStatus === "ready") resolve(rec);
					},
				});
				void withHook.execute({ id: "rep-test", scope: "global", workspaceId: "w-1" });
			},
		);
		expect(manager).toBeDefined();
		expect(finished.reportStatus).toBe("ready");
		expect(finished.reportMarkdown).toContain("```mermaid");
		expect(finished.reportPath).toMatch(/reports\/.*\.md$/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
