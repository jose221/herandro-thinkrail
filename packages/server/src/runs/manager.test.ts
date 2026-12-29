import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunDefinition, RunExecutionRecord, RunReportConfig } from "@thinkrail/contracts";
import { buildReportAiPrompt, extractRunOutputMediaHints } from "./manager";

describe("extractRunOutputMediaHints & buildReportAiPrompt", () => {
	test("extracts workspace screenshots, remote image URLs, and web URLs while ignoring outside paths", () => {
		const root = mkdtempSync(join(tmpdir(), "tr-runs-media-"));
		try {
			mkdirSync(join(root, "reports", "screenshots"), { recursive: true });
			const shotAbs = join(root, "reports", "screenshots", "checkout.png");
			writeFileSync(shotAbs, "png");

			const output = [
				`Saved screenshot: ${shotAbs}`,
				"Preview image: https://cdn.example.com/result.webp",
				"Deployed URL: https://staging.example.com/app.",
				"Outside file: /etc/secret/leak.png",
				"Relative shot: ./reports/screenshots/step2.jpg",
			].join("\n");

			const hints = extractRunOutputMediaHints(output, root);
			expect(hints.images).toEqual([
				"https://cdn.example.com/result.webp",
				"reports/screenshots/checkout.png",
				"reports/screenshots/step2.jpg",
			]);
			expect(hints.urls).toEqual(["https://staging.example.com/app"]);

			const run: RunDefinition = {
				id: "e2e-check",
				title: "E2E Check",
				description: "",
				scope: "project",
				projectId: "p1",
				environment: "host",
				tag: "qa",
				script: "echo hi",
				envText: "",
				paramsSchema: null,
				subScripts: [],
				createdAt: 0,
				updatedAt: 0,
			};
			const record: RunExecutionRecord = {
				executionId: "exec-1",
				runId: "e2e-check",
				state: "succeeded",
				exitCode: 0,
				startedAt: 0,
				durationMs: 1200,
				environment: "host",
				paramsSummary: {},
				output,
			};
			const config: RunReportConfig = {
				enabled: true,
				depth: "advanced",
				mode: "ai",
				format: "inline",
			};

			const prompt = buildReportAiPrompt(run, record, config, root);
			expect(prompt).toContain("![short caption](path-or-url)");
			expect(prompt).toContain("- reports/screenshots/checkout.png");
			expect(prompt).toContain("- https://staging.example.com/app");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
