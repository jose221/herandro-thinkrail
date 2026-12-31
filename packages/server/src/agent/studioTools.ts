import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	type MediaAnnotationOp,
	PRESENTATION_THEME_PRESETS,
	type SlideData,
	type SlideTransition,
	type StudioScope,
} from "@thinkrail/contracts";
import { Type } from "typebox";
import { getAndroidEmulatorManager } from "../android";
import { browserEngineScreenshot } from "../browser";
import {
	addPresentationSlide,
	annotateStudioImage,
	captureHttpRequestVisual,
	createPresentation,
	createReport,
	deletePresentation,
	deletePresentationSlide,
	deleteReport,
	deleteStudioMedia,
	exportPresentationToPdf,
	exportPresentationToPptx,
	exportReportToPdf,
	getPresentation,
	getReport,
	listPresentations,
	listReports,
	listStudioMedia,
	reorderPresentationSlides,
	saveStudioMedia,
	updatePresentation,
	updatePresentationSlide,
	updateReport,
} from "../studio";
import { publishToolReveal } from "./toolReveal";
import { workspaceContextAt } from "./workspaceTools";

const ScopeSchema = Type.Union([Type.Literal("project"), Type.Literal("workspace")], {
	description:
		"'project' persists across workspaces until the project is removed; 'workspace' is deleted when the workspace is removed.",
});

const ScopeFilterSchema = Type.Union([
	Type.Literal("all"),
	Type.Literal("project"),
	Type.Literal("workspace"),
]);

const SortFieldSchema = Type.Union([
	Type.Literal("updatedAt"),
	Type.Literal("createdAt"),
	Type.Literal("title"),
]);

const SortOrderSchema = Type.Union([Type.Literal("asc"), Type.Literal("desc")]);

const TransitionSchema = Type.Union([
	Type.Literal("none"),
	Type.Literal("fade"),
	Type.Literal("slide"),
	Type.Literal("zoom"),
	Type.Literal("flip"),
]);

const AnnotationOpSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("crop"),
		x: Type.Number({ minimum: 0, maximum: 1 }),
		y: Type.Number({ minimum: 0, maximum: 1 }),
		width: Type.Number({ minimum: 0.01, maximum: 1 }),
		height: Type.Number({ minimum: 0.01, maximum: 1 }),
	}),
	Type.Object({
		kind: Type.Literal("redact"),
		x: Type.Number({ minimum: 0, maximum: 1 }),
		y: Type.Number({ minimum: 0, maximum: 1 }),
		width: Type.Number({ minimum: 0.01, maximum: 1 }),
		height: Type.Number({ minimum: 0.01, maximum: 1 }),
		style: Type.Optional(
			Type.Union([Type.Literal("solid"), Type.Literal("pixelate"), Type.Literal("blur")]),
		),
		color: Type.Optional(Type.String()),
		label: Type.Optional(Type.String({ maxLength: 40 })),
	}),
	Type.Object({
		kind: Type.Literal("rect"),
		x: Type.Number({ minimum: 0, maximum: 1 }),
		y: Type.Number({ minimum: 0, maximum: 1 }),
		width: Type.Number({ minimum: 0.01, maximum: 1 }),
		height: Type.Number({ minimum: 0.01, maximum: 1 }),
		color: Type.Optional(Type.String()),
		strokeWidth: Type.Optional(Type.Number({ minimum: 1, maximum: 24 })),
		badge: Type.Optional(Type.String({ maxLength: 8 })),
		note: Type.Optional(Type.String({ maxLength: 200 })),
	}),
	Type.Object({
		kind: Type.Literal("ellipse"),
		x: Type.Number({ minimum: 0, maximum: 1 }),
		y: Type.Number({ minimum: 0, maximum: 1 }),
		width: Type.Number({ minimum: 0.01, maximum: 1 }),
		height: Type.Number({ minimum: 0.01, maximum: 1 }),
		color: Type.Optional(Type.String()),
		strokeWidth: Type.Optional(Type.Number({ minimum: 1, maximum: 24 })),
		note: Type.Optional(Type.String({ maxLength: 200 })),
	}),
	Type.Object({
		kind: Type.Literal("arrow"),
		x1: Type.Number({ minimum: 0, maximum: 1 }),
		y1: Type.Number({ minimum: 0, maximum: 1 }),
		x2: Type.Number({ minimum: 0, maximum: 1 }),
		y2: Type.Number({ minimum: 0, maximum: 1 }),
		color: Type.Optional(Type.String()),
		strokeWidth: Type.Optional(Type.Number({ minimum: 1, maximum: 24 })),
		label: Type.Optional(Type.String({ maxLength: 60 })),
	}),
	Type.Object({
		kind: Type.Literal("freehand"),
		points: Type.Array(
			Type.Object({
				x: Type.Number({ minimum: 0, maximum: 1 }),
				y: Type.Number({ minimum: 0, maximum: 1 }),
			}),
			{ minItems: 2, maxItems: 500 },
		),
		color: Type.Optional(Type.String()),
		strokeWidth: Type.Optional(Type.Number({ minimum: 1, maximum: 24 })),
	}),
	Type.Object({
		kind: Type.Literal("text"),
		x: Type.Number({ minimum: 0, maximum: 1 }),
		y: Type.Number({ minimum: 0, maximum: 1 }),
		text: Type.String({ minLength: 1, maxLength: 160 }),
		color: Type.Optional(Type.String()),
		backgroundColor: Type.Optional(Type.String()),
		fontSize: Type.Optional(Type.Number({ minimum: 10, maximum: 72 })),
	}),
]);

const SlideObjectSchema = Type.Object(
	{
		id: Type.Optional(Type.String()),
		title: Type.Optional(Type.String()),
		layout: Type.Optional(Type.String()),
		backgroundColor: Type.Optional(Type.String()),
		textColor: Type.Optional(Type.String()),
		accentColor: Type.Optional(Type.String()),
		transition: Type.Optional(TransitionSchema),
		notes: Type.Optional(Type.String()),
		elements: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
			description:
				"Slide elements on a 1280×720 canvas (types: text, image, shape, table, chart, svg, iframe, canvas).",
		}),
	},
	{ additionalProperties: true },
);

function json(data: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
		details: data,
	};
}

function defaultScope(scope?: StudioScope): StudioScope {
	return scope ?? "project";
}

export function studioToolsExtension(pi: ExtensionAPI): void {
	// ── Reports ────────────────────────────────────────────────────────────
	pi.registerTool({
		name: "report_list",
		label: "List Reports",
		description:
			"List or search ThinkRail Markdown reports in the current project/workspace. Supports filtering by scope (project/workspace/all), search query, tag, sorting (updatedAt/createdAt/title), and pagination.",
		parameters: Type.Object({
			scope: Type.Optional(ScopeFilterSchema),
			search: Type.Optional(Type.String({ maxLength: 200 })),
			tag: Type.Optional(Type.String({ maxLength: 60 })),
			sortBy: Type.Optional(SortFieldSchema),
			sortOrder: Type.Optional(SortOrderSchema),
			page: Type.Optional(Type.Integer({ minimum: 1 })),
			pageSize: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			return json(
				listReports({
					projectId: ws.projectId,
					workspaceId: ws.workspaceId,
					...params,
				}),
			);
		},
	});

	pi.registerTool({
		name: "report_get",
		label: "Get Report",
		description: "Read a ThinkRail report's full Markdown content and metadata by report id.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const report = getReport(params.id, ws.projectId, ws.workspaceId);
			if (!report) throw new Error(`Report not found: ${params.id}`);
			return json(report);
		},
	});

	pi.registerTool({
		name: "report_create",
		label: "Create Report",
		description:
			"Create a new Markdown report in ThinkRail Reports (linked to the current project or workspace so it is indexed with date/tags and ready for editorial PDF export). " +
			"ALWAYS use this tool whenever the user asks to generate a report (e.g. 'generame un reporte') unless they explicitly say not to save it ('no lo guardes' / 'don't save it'). " +
			"If the user asks for a PDF report, create the report here FIRST and then export/generate the PDF from it (skip saving here only if they explicitly say 'no lo guardes'). " +
			"Embed captures using the media asset's `url` (e.g. `![Caption](/api/studio-media/...)`).",
		parameters: Type.Object({
			title: Type.String({ minLength: 1, maxLength: 200 }),
			content: Type.String({ description: "Full Markdown report content." }),
			scope: Type.Optional(ScopeSchema),
			description: Type.Optional(Type.String({ maxLength: 600 })),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			open: Type.Optional(
				Type.Boolean({ description: "Open the created report in a workbench tab (default true)." }),
			),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const report = createReport({
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				scope: defaultScope(params.scope),
				title: params.title,
				content: params.content,
				...(params.description !== undefined ? { description: params.description } : {}),
				...(params.tags !== undefined ? { tags: params.tags } : {}),
				createdBy: "agent",
			});
			if (params.open !== false) {
				publishToolReveal({ tool: "reports", workspaceId: ws.workspaceId, reportId: report.id });
			}
			return json({
				id: report.id,
				title: report.title,
				scope: report.scope,
				tags: report.tags,
				wordCount: report.wordCount,
				createdAt: report.createdAt,
			});
		},
	});

	pi.registerTool({
		name: "report_update",
		label: "Update Report",
		description: "Update a report's title, description, tags, or Markdown content.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
			description: Type.Optional(Type.String({ maxLength: 600 })),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			content: Type.Optional(Type.String()),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const updated = updateReport({
				...params,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
			});
			return json({
				id: updated.id,
				title: updated.title,
				scope: updated.scope,
				tags: updated.tags,
				wordCount: updated.wordCount,
				updatedAt: updated.updatedAt,
			});
		},
	});

	pi.registerTool({
		name: "report_delete",
		label: "Delete Report",
		description: "Permanently delete a ThinkRail report by id.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deleted = deleteReport(params.id, ws.projectId, ws.workspaceId);
			return json({ deleted, id: params.id });
		},
	});

	pi.registerTool({
		name: "report_export_pdf",
		label: "Export Report to PDF",
		description:
			"Export a ThinkRail report to a styled light-paper PDF. Optionally pass outputRelativePath to also write the PDF into the workspace.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			outputRelativePath: Type.Optional(
				Type.String({
					description: "Optional workspace-relative output path (e.g. docs/audit.pdf).",
				}),
			),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const res = await exportReportToPdf({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				worktreeRoot: ws.worktreePath,
				...(params.outputRelativePath !== undefined
					? { outputRelativePath: params.outputRelativePath }
					: {}),
			});
			return json({
				ok: res.ok,
				fileName: res.fileName,
				path: res.path,
				absolutePath: res.absolutePath,
				engine: res.engine,
				error: res.error,
			});
		},
	});

	pi.registerTool({
		name: "report_open",
		label: "Open Report",
		description:
			"Open a ThinkRail report in a center workbench tab so the user can read, edit, or export it to PDF.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const report = getReport(params.id, ws.projectId, ws.workspaceId);
			if (!report) throw new Error(`Report not found: ${params.id}`);
			publishToolReveal({ tool: "reports", workspaceId: ws.workspaceId, reportId: report.id });
			return json({ opened: true, id: report.id, title: report.title });
		},
	});

	// ── Presentations ──────────────────────────────────────────────────────
	pi.registerTool({
		name: "presentation_list",
		label: "List Presentations",
		description:
			"List or search ThinkRail presentations in the current project/workspace. Use search to find a deck by topic or title (e.g. 'the presentation about Q4').",
		parameters: Type.Object({
			scope: Type.Optional(ScopeFilterSchema),
			search: Type.Optional(Type.String({ maxLength: 200 })),
			tag: Type.Optional(Type.String({ maxLength: 60 })),
			sortBy: Type.Optional(SortFieldSchema),
			sortOrder: Type.Optional(SortOrderSchema),
			page: Type.Optional(Type.Integer({ minimum: 1 })),
			pageSize: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			return json({
				...listPresentations({
					projectId: ws.projectId,
					workspaceId: ws.workspaceId,
					...params,
				}),
				availableThemes: PRESENTATION_THEME_PRESETS.map((t) => ({
					id: t.id,
					name: t.name,
					background: t.background,
					primary: t.primary,
					accent: t.accent,
				})),
			});
		},
	});

	pi.registerTool({
		name: "presentation_get",
		label: "Get Presentation",
		description:
			"Read a presentation deck including its theme and all slides/elements by presentation id.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deck = getPresentation(params.id, ws.projectId, ws.workspaceId);
			if (!deck) throw new Error(`Presentation not found: ${params.id}`);
			return json(deck);
		},
	});

	pi.registerTool({
		name: "presentation_create",
		label: "Create Presentation",
		description:
			"Create a new ThinkRail PowerPoint-Lite presentation deck (1280×720 canvas). Supports curated themes, slide transitions, animations, text, images/captures, shapes, tables, native charts (bar/line/area/pie/donut/kpi), SVG, sandboxed iframes, and 2D canvas draw commands. " +
			"Always include concise spoken narration in each slide's `notes` field (explaining charts, tables, and key takeaways) so ThinkRail can narrate the presentation slide-by-slide without extra AI calls. " +
			"If the user asks to create and present a deck ('creame una presentación y preséntamela'), set `open: true` and include complete slide `notes`.",
		parameters: Type.Object({
			title: Type.String({ minLength: 1, maxLength: 200 }),
			subtitle: Type.Optional(Type.String({ maxLength: 300 })),
			description: Type.Optional(Type.String({ maxLength: 600 })),
			scope: Type.Optional(ScopeSchema),
			themeId: Type.Optional(
				Type.String({
					description:
						"Preset theme id: midnight-executive, editorial-light, teal-trust, forest-moss, coral-energy, ocean-gradient, warm-terracotta, charcoal-minimal.",
				}),
			),
			defaultTransition: Type.Optional(TransitionSchema),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			slides: Type.Optional(Type.Array(SlideObjectSchema)),
			open: Type.Optional(
				Type.Boolean({
					description: "Open the created presentation tab right away (default true).",
				}),
			),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deck = createPresentation({
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				scope: defaultScope(params.scope),
				title: params.title,
				...(params.subtitle !== undefined ? { subtitle: params.subtitle } : {}),
				...(params.description !== undefined ? { description: params.description } : {}),
				...(params.themeId !== undefined ? { themeId: params.themeId } : {}),
				...(params.defaultTransition !== undefined
					? { defaultTransition: params.defaultTransition as SlideTransition }
					: {}),
				...(params.tags !== undefined ? { tags: params.tags } : {}),
				...(params.slides !== undefined
					? {
							slides: params.slides as unknown as Array<Omit<SlideData, "id"> & { id?: string }>,
						}
					: {}),
				createdBy: "agent",
			});
			if (params.open !== false) {
				publishToolReveal({
					tool: "presentations",
					workspaceId: ws.workspaceId,
					presentationId: deck.id,
				});
			}
			return json({
				id: deck.id,
				title: deck.title,
				scope: deck.scope,
				themeId: deck.themeId,
				slideCount: deck.slideCount,
				slideIds: deck.slides.map((s) => s.id),
			});
		},
	});

	pi.registerTool({
		name: "presentation_update",
		label: "Update Presentation",
		description:
			"Update a presentation's title, subtitle, description, tags, theme, defaultTransition, or full slides array.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
			subtitle: Type.Optional(Type.String({ maxLength: 300 })),
			description: Type.Optional(Type.String({ maxLength: 600 })),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			themeId: Type.Optional(Type.String()),
			defaultTransition: Type.Optional(TransitionSchema),
			slides: Type.Optional(Type.Array(SlideObjectSchema)),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deck = updatePresentation({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				...(params.title !== undefined ? { title: params.title } : {}),
				...(params.subtitle !== undefined ? { subtitle: params.subtitle } : {}),
				...(params.description !== undefined ? { description: params.description } : {}),
				...(params.tags !== undefined ? { tags: params.tags } : {}),
				...(params.themeId !== undefined ? { themeId: params.themeId } : {}),
				...(params.defaultTransition !== undefined
					? { defaultTransition: params.defaultTransition as SlideTransition }
					: {}),
				...(params.slides !== undefined ? { slides: params.slides as unknown as SlideData[] } : {}),
			});
			return json({
				id: deck.id,
				title: deck.title,
				themeId: deck.themeId,
				slideCount: deck.slideCount,
				updatedAt: deck.updatedAt,
			});
		},
	});

	pi.registerTool({
		name: "presentation_add_slide",
		label: "Add Presentation Slide",
		description:
			"Insert a new slide into an existing presentation at the given 0-based index (or at the end).",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			index: Type.Optional(Type.Integer({ minimum: 0 })),
			slide: SlideObjectSchema,
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const res = addPresentationSlide({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				...(params.index !== undefined ? { index: params.index } : {}),
				slide: params.slide as unknown as Omit<SlideData, "id"> & { id?: string },
			});
			return json({
				id: res.deck.id,
				slideId: res.slide.id,
				slideCount: res.deck.slideCount,
			});
		},
	});

	pi.registerTool({
		name: "presentation_update_slide",
		label: "Update Presentation Slide",
		description:
			"Update a single slide (title, backgroundColor, transition, notes, or elements) by slideId.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			slideId: Type.String({ minLength: 2, maxLength: 80 }),
			patch: Type.Partial(SlideObjectSchema),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const res = updatePresentationSlide({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				slideId: params.slideId,
				patch: params.patch as unknown as Partial<Omit<SlideData, "id">>,
			});
			return json({
				id: res.deck.id,
				slideId: res.slide.id,
				updatedAt: res.deck.updatedAt,
			});
		},
	});

	pi.registerTool({
		name: "presentation_delete_slide",
		label: "Delete Presentation Slide",
		description: "Remove a slide from a presentation by slideId.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			slideId: Type.String({ minLength: 2, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deck = deletePresentationSlide({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				slideId: params.slideId,
			});
			return json({ id: deck.id, slideCount: deck.slideCount });
		},
	});

	pi.registerTool({
		name: "presentation_reorder_slides",
		label: "Reorder Presentation Slides",
		description: "Reorder the slides of a presentation using an ordered list of slideIds.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			slideIds: Type.Array(Type.String({ minLength: 2 }), { minItems: 1 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deck = reorderPresentationSlides({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				slideIds: params.slideIds,
			});
			return json({ id: deck.id, slideIds: deck.slides.map((s) => s.id) });
		},
	});

	pi.registerTool({
		name: "presentation_delete",
		label: "Delete Presentation",
		description: "Permanently delete a presentation deck by id.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deleted = deletePresentation(params.id, ws.projectId, ws.workspaceId);
			return json({ deleted, id: params.id });
		},
	});

	pi.registerTool({
		name: "presentation_export_pptx",
		label: "Export Presentation to PPTX",
		description:
			"Export a ThinkRail presentation to a real PowerPoint (.pptx) file with native charts, tables, text boxes, images, and speaker notes. Optionally pass outputRelativePath to save into the workspace.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			outputRelativePath: Type.Optional(
				Type.String({
					description: "Optional workspace-relative output path (e.g. docs/deck.pptx).",
				}),
			),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const res = await exportPresentationToPptx({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				worktreeRoot: ws.worktreePath,
				...(params.outputRelativePath !== undefined
					? { outputRelativePath: params.outputRelativePath }
					: {}),
			});
			return json({
				ok: res.ok,
				format: res.format,
				fileName: res.fileName,
				path: res.path,
				absolutePath: res.absolutePath,
				error: res.error,
			});
		},
	});

	pi.registerTool({
		name: "presentation_export_pdf",
		label: "Export Presentation to PDF",
		description: "Export a ThinkRail presentation to a 16:9 widescreen PDF.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
			outputRelativePath: Type.Optional(Type.String()),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const res = await exportPresentationToPdf({
				id: params.id,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				worktreeRoot: ws.worktreePath,
				...(params.outputRelativePath !== undefined
					? { outputRelativePath: params.outputRelativePath }
					: {}),
			});
			return json({
				ok: res.ok,
				format: res.format,
				fileName: res.fileName,
				path: res.path,
				absolutePath: res.absolutePath,
				error: res.error,
			});
		},
	});

	pi.registerTool({
		name: "presentation_open",
		label: "Open Presentation",
		description: "Open a presentation deck in ThinkRail's interactive PowerPoint-Lite tab.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deck = getPresentation(params.id, ws.projectId, ws.workspaceId);
			if (!deck) throw new Error(`Presentation not found: ${params.id}`);
			publishToolReveal({
				tool: "presentations",
				workspaceId: ws.workspaceId,
				presentationId: deck.id,
			});
			return json({ opened: true, id: deck.id, title: deck.title });
		},
	});

	// ── Visual Captures, Redaction & Annotation ────────────────────────────
	pi.registerTool({
		name: "media_list",
		label: "List Studio Media",
		description:
			"List saved visual captures (browser, android, http-request, annotated) available to embed in reports, presentations, or chat.",
		parameters: Type.Object({
			scope: Type.Optional(ScopeFilterSchema),
			search: Type.Optional(Type.String({ maxLength: 200 })),
			source: Type.Optional(
				Type.Union([
					Type.Literal("browser"),
					Type.Literal("android"),
					Type.Literal("http-request"),
					Type.Literal("upload"),
					Type.Literal("annotated"),
				]),
			),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			return json(
				listStudioMedia({
					projectId: ws.projectId,
					workspaceId: ws.workspaceId,
					...params,
				}),
			);
		},
	});

	pi.registerTool({
		name: "media_capture_browser",
		label: "Capture Browser to Studio Media",
		description:
			"Capture a screenshot from ThinkRail's integrated Browser, optionally crop/redact/annotate it immediately, and save it as a persistent Studio Media asset whose `url` can be embedded directly into Markdown reports, PDFs, presentations, or chat.",
		parameters: Type.Object({
			title: Type.String({ minLength: 1, maxLength: 160 }),
			scope: Type.Optional(ScopeSchema),
			fullPage: Type.Optional(Type.Boolean()),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			notes: Type.Optional(Type.String({ maxLength: 1000 })),
			operations: Type.Optional(Type.Array(AnnotationOpSchema)),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const frame = await browserEngineScreenshot(ws.workspaceId, params.fullPage);
			const scope = defaultScope(params.scope);
			const asset =
				params.operations && params.operations.length > 0
					? annotateStudioImage({
							projectId: ws.projectId,
							workspaceId: ws.workspaceId,
							scope,
							dataBase64: frame.data,
							mimeType: frame.mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
							title: params.title,
							tags: [...(params.tags ?? []), "browser"],
							...(params.notes !== undefined ? { notes: params.notes } : {}),
							operations: params.operations as MediaAnnotationOp[],
						})
					: saveStudioMedia({
							projectId: ws.projectId,
							workspaceId: ws.workspaceId,
							scope,
							title: params.title,
							source: "browser",
							mimeType: frame.mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
							dataBase64: frame.data,
							width: frame.width,
							height: frame.height,
							tags: [...(params.tags ?? []), "browser"],
							...(params.notes !== undefined ? { notes: params.notes } : {}),
						});
			return json(asset);
		},
	});

	pi.registerTool({
		name: "media_capture_android",
		label: "Capture Android Emulator to Studio Media",
		description:
			"Capture a screenshot from ThinkRail's Android Emulator, optionally crop/redact/annotate it, and save it as a Studio Media asset for reports, presentations, or chat.",
		parameters: Type.Object({
			title: Type.String({ minLength: 1, maxLength: 160 }),
			scope: Type.Optional(ScopeSchema),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			notes: Type.Optional(Type.String({ maxLength: 1000 })),
			operations: Type.Optional(Type.Array(AnnotationOpSchema)),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const shot = await getAndroidEmulatorManager().screenshot();
			const scope = defaultScope(params.scope);
			const asset =
				params.operations && params.operations.length > 0
					? annotateStudioImage({
							projectId: ws.projectId,
							workspaceId: ws.workspaceId,
							scope,
							dataBase64: shot.data,
							mimeType: "image/png",
							title: params.title,
							tags: [...(params.tags ?? []), "android"],
							...(params.notes !== undefined ? { notes: params.notes } : {}),
							operations: params.operations as MediaAnnotationOp[],
						})
					: saveStudioMedia({
							projectId: ws.projectId,
							workspaceId: ws.workspaceId,
							scope,
							title: params.title,
							source: "android",
							mimeType: "image/png",
							dataBase64: shot.data,
							width: shot.width,
							height: shot.height,
							tags: [...(params.tags ?? []), "android"],
							...(params.notes !== undefined ? { notes: params.notes } : {}),
						});
			return json(asset);
		},
	});

	pi.registerTool({
		name: "media_capture_http_request",
		label: "Render HTTP Request Visual Card",
		description:
			"Render a clean, redacted visual PNG card of an HTTP request & response (from http_request_history by historyId, or inline fields) ready to embed in Markdown reports, PDFs, presentations, or chat. Sensitive headers (Authorization, Cookie, API keys) are redacted automatically.",
		parameters: Type.Object({
			title: Type.Optional(Type.String({ maxLength: 160 })),
			scope: Type.Optional(ScopeSchema),
			historyId: Type.Optional(
				Type.String({ description: "Optional id from http_request_history." }),
			),
			method: Type.Optional(Type.String()),
			url: Type.Optional(Type.String()),
			status: Type.Optional(Type.Integer()),
			statusText: Type.Optional(Type.String()),
			durationMs: Type.Optional(Type.Number()),
			requestHeaders: Type.Optional(Type.Record(Type.String(), Type.String())),
			requestBody: Type.Optional(Type.String()),
			responseHeaders: Type.Optional(Type.Record(Type.String(), Type.String())),
			responseBody: Type.Optional(Type.String()),
			redactHeaders: Type.Optional(Type.Array(Type.String())),
			redactPatterns: Type.Optional(Type.Array(Type.String())),
			theme: Type.Optional(Type.Union([Type.Literal("light"), Type.Literal("dark")])),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const asset = captureHttpRequestVisual({
				...params,
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				scope: defaultScope(params.scope),
			});
			return json(asset);
		},
	});

	pi.registerTool({
		name: "media_annotate_image",
		label: "Annotate / Crop / Redact Image",
		description:
			"Crop, redact/pixelate sensitive areas, draw arrows, numbered rectangles, ellipses, freehand strokes, or text callouts on an existing Studio Media image and save the annotated PNG.",
		parameters: Type.Object({
			mediaId: Type.String({ minLength: 4, maxLength: 80 }),
			scope: Type.Optional(ScopeSchema),
			title: Type.Optional(Type.String({ maxLength: 160 })),
			tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
			notes: Type.Optional(Type.String({ maxLength: 1000 })),
			operations: Type.Array(AnnotationOpSchema, { minItems: 1 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const asset = annotateStudioImage({
				projectId: ws.projectId,
				workspaceId: ws.workspaceId,
				scope: defaultScope(params.scope),
				mediaId: params.mediaId,
				...(params.title !== undefined ? { title: params.title } : {}),
				...(params.tags !== undefined ? { tags: params.tags } : {}),
				...(params.notes !== undefined ? { notes: params.notes } : {}),
				operations: params.operations as MediaAnnotationOp[],
			});
			return json(asset);
		},
	});

	pi.registerTool({
		name: "media_delete",
		label: "Delete Studio Media",
		description: "Delete a saved Studio Media asset by id.",
		parameters: Type.Object({
			id: Type.String({ minLength: 4, maxLength: 80 }),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const ws = workspaceContextAt(ctx.cwd);
			const deleted = deleteStudioMedia(params.id, ws.projectId, ws.workspaceId);
			return json({ deleted, id: params.id });
		},
	});
}
