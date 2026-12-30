export type StudioScope = "project" | "workspace";

export type StudioAuthor = "user" | "agent";

export type StudioSortField = "updatedAt" | "createdAt" | "title";

export type StudioSortOrder = "asc" | "desc";

export const STUDIO_MEDIA_ROUTE_PREFIX = "/api/studio-media/";

export const SLIDE_CANVAS_WIDTH = 1280;
export const SLIDE_CANVAS_HEIGHT = 720;

export const STUDIO_COLOR_SWATCHES: readonly string[] = [
	"#0F172A",
	"#1E2761",
	"#2563EB",
	"#028090",
	"#0D9488",
	"#2C5F2D",
	"#16A34A",
	"#D97706",
	"#EA580C",
	"#DC2626",
	"#990011",
	"#6D2E46",
	"#7C3AED",
	"#475569",
	"#94A3B8",
	"#E2E8F0",
	"#F8FAFC",
	"#FFFFFF",
];

// ── Reports ────────────────────────────────────────────────────────────────

export interface ReportSummary {
	id: string;
	scope: StudioScope;
	projectId: string;
	workspaceId?: string;
	title: string;
	description?: string;
	tags: string[];
	createdAt: number;
	updatedAt: number;
	sizeBytes: number;
	wordCount: number;
	createdBy: StudioAuthor;
}

export interface ReportDocument extends ReportSummary {
	content: string;
}

export interface ReportListQuery {
	projectId: string;
	workspaceId?: string;
	scope?: StudioScope | "all";
	search?: string;
	tag?: string;
	sortBy?: StudioSortField;
	sortOrder?: StudioSortOrder;
	page?: number;
	pageSize?: number;
}

export interface ReportListPage {
	items: ReportSummary[];
	total: number;
	page: number;
	pageSize: number;
	allTags: string[];
}

export interface ReportCreateInput {
	projectId: string;
	workspaceId?: string;
	scope: StudioScope;
	title: string;
	description?: string;
	tags?: string[];
	content: string;
	createdBy?: StudioAuthor;
}

export interface ReportUpdateInput {
	id: string;
	projectId: string;
	workspaceId?: string;
	title?: string;
	description?: string;
	tags?: string[];
	content?: string;
}

export interface ReportExportPdfResult {
	ok: boolean;
	fileName?: string;
	path?: string;
	absolutePath?: string;
	dataBase64?: string;
	engine?: string;
	fallbackHtml?: string;
	error?: "NOT_FOUND" | "NO_BROWSER" | "RENDER_FAILED" | "INVALID_PATH";
}

// ── Visual Media Captures & Annotations ────────────────────────────────────

export type StudioMediaSource = "browser" | "android" | "http-request" | "upload" | "annotated";

export interface StudioMediaAsset {
	id: string;
	scope: StudioScope;
	projectId: string;
	workspaceId?: string;
	title: string;
	source: StudioMediaSource;
	mimeType: "image/png" | "image/jpeg" | "image/svg+xml";
	fileName: string;
	width: number;
	height: number;
	bytes: number;
	url: string;
	absolutePath: string;
	tags: string[];
	notes?: string;
	createdAt: number;
	updatedAt: number;
}

export type MediaAnnotationOp =
	| {
			kind: "crop";
			/** Normalized 0..1 coordinates */
			x: number;
			y: number;
			width: number;
			height: number;
	  }
	| {
			kind: "redact";
			x: number;
			y: number;
			width: number;
			height: number;
			style?: "solid" | "pixelate" | "blur";
			color?: string;
			label?: string;
	  }
	| {
			kind: "rect";
			x: number;
			y: number;
			width: number;
			height: number;
			color?: string;
			strokeWidth?: number;
			badge?: string;
			note?: string;
	  }
	| {
			kind: "ellipse";
			x: number;
			y: number;
			width: number;
			height: number;
			color?: string;
			strokeWidth?: number;
			note?: string;
	  }
	| {
			kind: "arrow";
			x1: number;
			y1: number;
			x2: number;
			y2: number;
			color?: string;
			strokeWidth?: number;
			label?: string;
	  }
	| {
			kind: "freehand";
			points: Array<{ x: number; y: number }>;
			color?: string;
			strokeWidth?: number;
	  }
	| {
			kind: "text";
			x: number;
			y: number;
			text: string;
			color?: string;
			backgroundColor?: string;
			fontSize?: number;
	  };

export interface HttpRequestVisualInput {
	projectId: string;
	workspaceId?: string;
	scope: StudioScope;
	title?: string;
	tags?: string[];
	historyId?: string;
	method?: string;
	url?: string;
	status?: number;
	statusText?: string;
	durationMs?: number;
	requestHeaders?: Record<string, string>;
	requestBody?: string;
	responseHeaders?: Record<string, string>;
	responseBody?: string;
	redactHeaders?: string[];
	redactPatterns?: string[];
	theme?: "light" | "dark";
}

// ── Presentations ("PowerPoint Lite") ──────────────────────────────────────

export type SlideTransition = "none" | "fade" | "slide" | "zoom" | "flip";

export type ElementAnimation = "none" | "fade" | "rise" | "scale" | "slide-left";

export interface PresentationTheme {
	id: string;
	name: string;
	background: string;
	surface: string;
	primary: string;
	secondary: string;
	accent: string;
	text: string;
	mutedText: string;
	border: string;
	headingFont: string;
	bodyFont: string;
}

export const PRESENTATION_THEME_PRESETS: readonly PresentationTheme[] = [
	{
		id: "midnight-executive",
		name: "Midnight Executive",
		background: "#0F172A",
		surface: "#1E293B",
		primary: "#38BDF8",
		secondary: "#818CF8",
		accent: "#F59E0B",
		text: "#F8FAFC",
		mutedText: "#94A3B8",
		border: "#334155",
		headingFont: "Plus Jakarta Sans, Inter, sans-serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "editorial-light",
		name: "Editorial Light",
		background: "#FFFFFF",
		surface: "#F8FAFC",
		primary: "#1E2761",
		secondary: "#2563EB",
		accent: "#E11D48",
		text: "#0F172A",
		mutedText: "#475569",
		border: "#E2E8F0",
		headingFont: "Plus Jakarta Sans, Inter, sans-serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "teal-trust",
		name: "Teal Trust",
		background: "#F8FAFC",
		surface: "#FFFFFF",
		primary: "#028090",
		secondary: "#00A896",
		accent: "#02C39A",
		text: "#0F172A",
		mutedText: "#475569",
		border: "#CBD5E1",
		headingFont: "Plus Jakarta Sans, Inter, sans-serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "forest-moss",
		name: "Forest & Moss",
		background: "#F5F7F5",
		surface: "#FFFFFF",
		primary: "#2C5F2D",
		secondary: "#52796F",
		accent: "#97BC62",
		text: "#1B2A1C",
		mutedText: "#4A5D4B",
		border: "#D4DFD5",
		headingFont: "Cambria, Georgia, serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "coral-energy",
		name: "Coral Energy",
		background: "#FFFFFF",
		surface: "#FFF7F7",
		primary: "#F96167",
		secondary: "#2F3C7E",
		accent: "#F59E0B",
		text: "#1E293B",
		mutedText: "#64748B",
		border: "#FECACA",
		headingFont: "Plus Jakarta Sans, Inter, sans-serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "ocean-gradient",
		name: "Ocean Depth",
		background: "#0B1F33",
		surface: "#122E4A",
		primary: "#06B6D4",
		secondary: "#38BDF8",
		accent: "#34D399",
		text: "#F0F9FF",
		mutedText: "#93C5FD",
		border: "#1E4976",
		headingFont: "Plus Jakarta Sans, Inter, sans-serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "warm-terracotta",
		name: "Warm Terracotta",
		background: "#FAF8F5",
		surface: "#FFFFFF",
		primary: "#B85042",
		secondary: "#6B705C",
		accent: "#A7BEAE",
		text: "#2B211E",
		mutedText: "#6B5E59",
		border: "#E5DDD5",
		headingFont: "Cambria, Georgia, serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
	{
		id: "charcoal-minimal",
		name: "Charcoal Minimal",
		background: "#18181B",
		surface: "#27272A",
		primary: "#FAFAFA",
		secondary: "#A1A1AA",
		accent: "#22C55E",
		text: "#FAFAFA",
		mutedText: "#A1A1AA",
		border: "#3F3F46",
		headingFont: "Geist, Inter, sans-serif",
		bodyFont: "Inter, system-ui, sans-serif",
	},
];

export function getPresentationThemePreset(themeId?: string): PresentationTheme {
	const found = PRESENTATION_THEME_PRESETS.find((preset) => preset.id === themeId);
	if (found) return found;
	const fallback = PRESENTATION_THEME_PRESETS[0];
	if (fallback) return fallback;
	throw new Error("PRESENTATION_THEME_PRESETS is empty");
}

export type CanvasDrawCommand =
	| {
			op: "rect";
			x: number;
			y: number;
			w: number;
			h: number;
			fill?: string;
			stroke?: string;
			lineWidth?: number;
			radius?: number;
	  }
	| {
			op: "circle";
			cx: number;
			cy: number;
			r: number;
			fill?: string;
			stroke?: string;
			lineWidth?: number;
	  }
	| {
			op: "line";
			x1: number;
			y1: number;
			x2: number;
			y2: number;
			stroke?: string;
			lineWidth?: number;
			dashed?: boolean;
	  }
	| {
			op: "arrow";
			x1: number;
			y1: number;
			x2: number;
			y2: number;
			stroke?: string;
			lineWidth?: number;
	  }
	| {
			op: "polygon";
			points: Array<{ x: number; y: number }>;
			fill?: string;
			stroke?: string;
			lineWidth?: number;
	  }
	| {
			op: "text";
			x: number;
			y: number;
			text: string;
			color?: string;
			fontSize?: number;
			fontWeight?: number | string;
			align?: "left" | "center" | "right";
	  }
	| {
			op: "grid";
			step: number;
			stroke?: string;
	  };

export interface SlideElementBase {
	id: string;
	/** Logical coordinates in 1280×720 canvas units */
	x: number;
	y: number;
	width: number;
	height: number;
	rotation?: number;
	opacity?: number;
	animation?: ElementAnimation;
	zIndex?: number;
}

export interface SlideTextElement extends SlideElementBase {
	type: "text";
	text: string;
	role?: "title" | "subtitle" | "body" | "caption" | "callout" | "stat";
	color?: string;
	backgroundColor?: string;
	fontSize?: number;
	fontWeight?: "normal" | "medium" | "semibold" | "bold";
	fontFamily?: string;
	align?: "left" | "center" | "right";
	italic?: boolean;
	bullets?: boolean;
	padding?: number;
	borderRadius?: number;
}

export interface SlideImageElement extends SlideElementBase {
	type: "image";
	src: string;
	mediaId?: string;
	alt?: string;
	fit?: "contain" | "cover" | "fill";
	borderRadius?: number;
	caption?: string;
}

export interface SlideShapeElement extends SlideElementBase {
	type: "shape";
	shape: "rect" | "roundRect" | "ellipse" | "line" | "arrow";
	fill?: string;
	stroke?: string;
	strokeWidth?: number;
	borderRadius?: number;
}

export interface SlideTableElement extends SlideElementBase {
	type: "table";
	headers: string[];
	rows: string[][];
	headerBg?: string;
	headerColor?: string;
	rowBg?: string;
	altRowBg?: string;
	textColor?: string;
	borderColor?: string;
	fontSize?: number;
}

export interface SlideChartSeries {
	name: string;
	values: number[];
	color?: string;
}

export interface SlideChartElement extends SlideElementBase {
	type: "chart";
	chartType: "bar" | "line" | "area" | "pie" | "donut" | "kpi";
	title?: string;
	labels: string[];
	series: SlideChartSeries[];
	showLegend?: boolean;
	showValues?: boolean;
	unit?: string;
	textColor?: string;
	backgroundColor?: string;
}

export interface SlideSvgElement extends SlideElementBase {
	type: "svg";
	markup: string;
	title?: string;
}

export interface SlideIframeElement extends SlideElementBase {
	type: "iframe";
	url?: string;
	html?: string;
	title?: string;
}

export interface SlideCanvasElement extends SlideElementBase {
	type: "canvas";
	title?: string;
	backgroundColor?: string;
	commands: CanvasDrawCommand[];
}

export type SlideElement =
	| SlideTextElement
	| SlideImageElement
	| SlideShapeElement
	| SlideTableElement
	| SlideChartElement
	| SlideSvgElement
	| SlideIframeElement
	| SlideCanvasElement;

export type SlideLayoutPreset =
	"blank" | "title" | "section" | "content" | "two-column" | "chart" | "comparison" | "media";

export interface SlideData {
	id: string;
	title?: string;
	layout?: SlideLayoutPreset;
	backgroundColor?: string;
	textColor?: string;
	accentColor?: string;
	transition?: SlideTransition;
	notes?: string;
	elements: SlideElement[];
}

export interface PresentationSummary {
	id: string;
	scope: StudioScope;
	projectId: string;
	workspaceId?: string;
	title: string;
	subtitle?: string;
	description?: string;
	tags: string[];
	themeId: string;
	slideCount: number;
	defaultTransition: SlideTransition;
	createdAt: number;
	updatedAt: number;
	createdBy: StudioAuthor;
}

export interface PresentationDeck extends PresentationSummary {
	theme: PresentationTheme;
	slides: SlideData[];
}

export interface PresentationListQuery {
	projectId: string;
	workspaceId?: string;
	scope?: StudioScope | "all";
	search?: string;
	tag?: string;
	sortBy?: StudioSortField;
	sortOrder?: StudioSortOrder;
	page?: number;
	pageSize?: number;
}

export interface PresentationListPage {
	items: PresentationSummary[];
	total: number;
	page: number;
	pageSize: number;
	allTags: string[];
}

export interface PresentationCreateInput {
	projectId: string;
	workspaceId?: string;
	scope: StudioScope;
	title: string;
	subtitle?: string;
	description?: string;
	tags?: string[];
	themeId?: string;
	theme?: Partial<PresentationTheme>;
	defaultTransition?: SlideTransition;
	slides?: Array<Omit<SlideData, "id"> & { id?: string }>;
	createdBy?: StudioAuthor;
}

export interface PresentationUpdateInput {
	id: string;
	projectId: string;
	workspaceId?: string;
	title?: string;
	subtitle?: string;
	description?: string;
	tags?: string[];
	themeId?: string;
	theme?: Partial<PresentationTheme>;
	defaultTransition?: SlideTransition;
	slides?: SlideData[];
}

export interface PresentationExportResult {
	ok: boolean;
	format: "pptx" | "pdf";
	fileName?: string;
	path?: string;
	absolutePath?: string;
	dataBase64?: string;
	error?: "NOT_FOUND" | "NO_BROWSER" | "RENDER_FAILED" | "INVALID_PATH";
}
