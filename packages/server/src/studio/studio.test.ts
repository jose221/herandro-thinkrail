import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	addPresentationSlide,
	annotateStudioImage,
	captureHttpRequestVisual,
	createPresentation,
	createReport,
	deletePresentation,
	deletePresentationSlide,
	deleteReport,
	exportPresentationToPptx,
	getPresentation,
	getReport,
	listPresentations,
	listReports,
	listStudioMedia,
	rasterizeSvgToPng,
	removeProjectStudioData,
	removeWorkspaceStudioData,
	reorderPresentationSlides,
	saveStudioMedia,
	updatePresentationSlide,
	updateReport,
} from "./index";

describe("server studio module", () => {
	let prevDataDir: string | undefined;
	let tempRoot: string;

	beforeEach(() => {
		prevDataDir = process.env.THINKRAIL_DATA_DIR;
		tempRoot = mkdtempSync(join(tmpdir(), "thinkrail-studio-test-"));
		process.env.THINKRAIL_DATA_DIR = tempRoot;
	});

	afterEach(() => {
		if (prevDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
		else process.env.THINKRAIL_DATA_DIR = prevDataDir;
		rmSync(tempRoot, { recursive: true, force: true });
	});

	it("creates, searches, paginates, updates, and deletes reports with project/workspace isolation", () => {
		const r1 = createReport({
			projectId: "proj-1",
			scope: "project",
			title: "Q4 Architecture Audit",
			tags: ["architecture", "audit"],
			content: "# Audit\n\nAll systems green.",
			createdBy: "agent",
		});
		const r2 = createReport({
			projectId: "proj-1",
			workspaceId: "ws-1",
			scope: "workspace",
			title: "Checkout Bug Analysis",
			tags: ["bugfix"],
			content: "# Checkout\n\nRoot cause details.",
		});

		const page = listReports({ projectId: "proj-1", workspaceId: "ws-1", page: 1, pageSize: 10 });
		expect(page.total).toBe(2);
		expect(page.allTags).toEqual(["architecture", "audit", "bugfix"]);

		const searchRes = listReports({
			projectId: "proj-1",
			workspaceId: "ws-1",
			search: "checkout",
		});
		expect(searchRes.items.map((r) => r.id)).toEqual([r2.id]);

		const updated = updateReport({
			id: r1.id,
			projectId: "proj-1",
			title: "Q4 Architecture Audit v2",
			content: "# Audit v2\n\nUpdated metrics.",
		});
		expect(updated.title).toBe("Q4 Architecture Audit v2");
		expect(getReport(r1.id, "proj-1")?.content).toContain("Updated metrics");

		// Removing workspace deletes workspace-scoped reports but keeps project-scoped reports
		removeWorkspaceStudioData("ws-1");
		expect(getReport(r2.id, "proj-1", "ws-1")).toBeNull();
		expect(getReport(r1.id, "proj-1")).not.toBeNull();

		// Removing project deletes project-scoped reports
		removeProjectStudioData("proj-1");
		expect(getReport(r1.id, "proj-1")).toBeNull();
		expect(deleteReport(r1.id, "proj-1")).toBe(false);
	});

	it("manages presentation decks, slides, and exports a valid PPTX archive", async () => {
		const deck = createPresentation({
			projectId: "proj-deck",
			scope: "project",
			title: "Herandro School Roadmap",
			subtitle: "2026 Product Vision",
			themeId: "midnight-executive",
			tags: ["roadmap", "product"],
			createdBy: "agent",
		});
		expect(deck.slides.length).toBe(1);

		const added = addPresentationSlide({
			id: deck.id,
			projectId: "proj-deck",
			slide: {
				title: "Metrics & Architecture",
				transition: "slide",
				notes: "Highlight Q1 growth and modular canvas diagram.",
				elements: [
					{
						id: "t1",
						type: "text",
						role: "title",
						text: "Key Growth Metrics",
						x: 64,
						y: 40,
						width: 900,
						height: 60,
						fontSize: 38,
						fontWeight: "bold",
					},
					{
						id: "c1",
						type: "chart",
						chartType: "bar",
						title: "Active Schools",
						labels: ["Q1", "Q2", "Q3", "Q4"],
						series: [{ name: "Schools", values: [12, 28, 45, 72] }],
						x: 64,
						y: 130,
						width: 560,
						height: 360,
					},
					{
						id: "tb1",
						type: "table",
						headers: ["Module", "Status"],
						rows: [
							["Auth", "Done"],
							["Billing", "In Progress"],
						],
						x: 660,
						y: 130,
						width: 540,
						height: 220,
					},
					{
						id: "cv1",
						type: "canvas",
						x: 660,
						y: 380,
						width: 540,
						height: 240,
						commands: [
							{
								op: "rect",
								x: 10,
								y: 10,
								w: 180,
								h: 80,
								fill: "#1E293B",
								stroke: "#38BDF8",
								radius: 8,
							},
							{ op: "arrow", x1: 190, y1: 50, x2: 310, y2: 50, stroke: "#38BDF8" },
							{ op: "circle", cx: 360, cy: 50, r: 40, fill: "#028090" },
						],
					},
				],
			},
		});
		expect(added.deck.slides.length).toBe(2);

		const patched = updatePresentationSlide({
			id: deck.id,
			projectId: "proj-deck",
			slideId: added.slide.id,
			patch: { title: "Metrics & Live Architecture" },
		});
		expect(patched.slide.title).toBe("Metrics & Live Architecture");

		const firstSlideId = deck.slides[0]?.id ?? "";
		const reordered = reorderPresentationSlides({
			id: deck.id,
			projectId: "proj-deck",
			slideIds: [added.slide.id, firstSlideId],
		});
		expect(reordered.slides[0]?.id).toBe(added.slide.id);

		const exported = await exportPresentationToPptx({
			id: deck.id,
			projectId: "proj-deck",
		});
		expect(exported.ok).toBe(true);
		expect(exported.fileName).toBe("herandro-school-roadmap.pptx");
		expect(exported.dataBase64).toBeTruthy();
		// PPTX files are ZIP archives starting with PK\x03\x04
		const bytes = Buffer.from(exported.dataBase64 ?? "", "base64");
		expect(bytes[0]).toBe(0x50);
		expect(bytes[1]).toBe(0x4b);

		const afterDeleteSlide = deletePresentationSlide({
			id: deck.id,
			projectId: "proj-deck",
			slideId: added.slide.id,
		});
		expect(afterDeleteSlide.slides.length).toBe(1);

		const listed = listPresentations({ projectId: "proj-deck", search: "roadmap" });
		expect(listed.total).toBe(1);
		expect(deletePresentation(deck.id, "proj-deck")).toBe(true);
		expect(getPresentation(deck.id, "proj-deck")).toBeNull();
	});

	it("annotates, crops, redacts images and captures visual HTTP request cards", () => {
		const samplePng = rasterizeSvgToPng(
			'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><rect width="400" height="240" fill="#FFFFFF"/><rect x="40" y="40" width="120" height="60" fill="#2563EB"/></svg>',
			400,
		);
		const saved = saveStudioMedia({
			projectId: "proj-media",
			scope: "project",
			title: "Login Screen",
			source: "browser",
			mimeType: "image/png",
			dataBase64: samplePng.toString("base64"),
		});
		expect(saved.width).toBe(400);
		expect(saved.height).toBe(240);
		expect(existsSync(saved.absolutePath)).toBe(true);

		const annotated = annotateStudioImage({
			projectId: "proj-media",
			scope: "project",
			mediaId: saved.id,
			operations: [
				{ kind: "crop", x: 0.05, y: 0.05, width: 0.8, height: 0.8 },
				{
					kind: "redact",
					x: 0.1,
					y: 0.1,
					width: 0.3,
					height: 0.2,
					style: "pixelate",
					label: "SECRET",
				},
				{ kind: "arrow", x1: 0.5, y1: 0.5, x2: 0.25, y2: 0.25, color: "#DC2626", label: "Issue" },
				{
					kind: "freehand",
					points: [
						{ x: 0.4, y: 0.6 },
						{ x: 0.6, y: 0.7 },
					],
				},
			],
		});
		expect(annotated.source).toBe("annotated");
		expect(annotated.width).toBe(320);
		expect(annotated.height).toBe(192);
		expect(existsSync(annotated.absolutePath)).toBe(true);

		const httpCard = captureHttpRequestVisual({
			projectId: "proj-media",
			scope: "project",
			method: "POST",
			url: "https://api.herandro.com/v1/login",
			status: 200,
			statusText: "OK",
			durationMs: 142,
			requestHeaders: {
				Authorization: "Bearer super-secret-token",
				"Content-Type": "application/json",
			},
			requestBody: '{"email":"user@example.com","password":"secret"}',
			responseBody: '{"ok":true,"token":"xyz"}',
			redactPatterns: ["secret"],
		});
		expect(httpCard.source).toBe("http-request");
		expect(httpCard.width).toBe(1120);
		expect(existsSync(httpCard.absolutePath)).toBe(true);

		expect(listStudioMedia({ projectId: "proj-media" }).length).toBe(3);
	});
});
