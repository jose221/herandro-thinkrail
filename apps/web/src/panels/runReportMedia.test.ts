import { describe, expect, test } from "bun:test";
import {
	isExternalRunReportLink,
	resolveRunReportImageSrc,
	resolveRunReportWorkspacePath,
	runReportUrlTransform,
} from "./runReportMedia";

const fakeUrl = (workspaceId: string, relPath: string) => `/files/${workspaceId}/${relPath}`;

describe("runReportMedia", () => {
	test("resolves workspace-relative and in-worktree absolute image paths to /files URLs", () => {
		expect(
			resolveRunReportImageSrc("screenshots/login.png", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBe("/files/ws-1/screenshots/login.png");

		expect(
			resolveRunReportImageSrc("./artifacts/sub/../capture.webp", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBe("/files/ws-1/artifacts/capture.webp");

		expect(
			resolveRunReportImageSrc("/Users/dev/project/reports/shot.png", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBe("/files/ws-1/reports/shot.png");

		expect(
			resolveRunReportImageSrc("file:///Users/dev/project/reports/shot%201.png", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBe("/files/ws-1/reports/shot 1.png");
	});

	test("allows remote http/https image URLs and rejects traversal or outside-workspace paths", () => {
		expect(
			resolveRunReportImageSrc("https://example.com/chart.png", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBe("https://example.com/chart.png");

		expect(
			resolveRunReportImageSrc("../secret.png", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBeUndefined();

		expect(
			resolveRunReportImageSrc("/etc/passwd", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBeUndefined();

		expect(
			resolveRunReportImageSrc("javascript:alert(1)", {
				workspaceId: "ws-1",
				worktreePath: "/Users/dev/project",
				resolveWorkspaceUrl: fakeUrl,
			}),
		).toBeUndefined();
	});

	test("urlTransform keeps safe URLs, relative paths, and file:// URIs while blocking scripts", () => {
		expect(runReportUrlTransform("https://example.com/a")).toBe("https://example.com/a");
		expect(runReportUrlTransform("screenshots/test.png")).toBe("screenshots/test.png");
		expect(runReportUrlTransform("file:///Users/dev/project/a.png")).toBe(
			"file:///Users/dev/project/a.png",
		);
		expect(runReportUrlTransform("javascript:alert(1)")).toBe("");
		expect(runReportUrlTransform("data:text/html,<script>alert(1)</script>")).toBe("");
	});

	test("distinguishes external links from workspace file links", () => {
		expect(isExternalRunReportLink("https://example.com")).toBe(true);
		expect(isExternalRunReportLink("#summary")).toBe(true);
		expect(isExternalRunReportLink("reports/run.log")).toBe(false);
		expect(resolveRunReportWorkspacePath("reports/run.log", "/Users/dev/project")).toBe(
			"reports/run.log",
		);
	});
});
