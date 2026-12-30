import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
	getPresentationThemePreset,
	type PresentationCreateInput,
	type PresentationDeck,
	type PresentationListPage,
	type PresentationListQuery,
	type PresentationSummary,
	type PresentationUpdateInput,
	SLIDE_CANVAS_HEIGHT,
	SLIDE_CANVAS_WIDTH,
	type SlideData,
	type SlideElement,
	type StudioScope,
} from "@thinkrail/contracts";
import {
	assertSafeStudioId,
	ensureStudioBucketDir,
	normalizeTags,
	readJsonFile,
	resolveOwnerId,
	studioBucketDir,
	writeJsonFile,
} from "./paths";

interface PresentationsIndexFile {
	version: 1;
	items: PresentationSummary[];
}

function indexPath(scope: StudioScope, ownerId: string): string {
	return join(studioBucketDir(scope, ownerId, "presentations"), "index.json");
}

function deckPath(scope: StudioScope, ownerId: string, id: string): string {
	return join(
		studioBucketDir(scope, ownerId, "presentations"),
		`${assertSafeStudioId(id, "presentationId")}.deck.json`,
	);
}

function readIndex(scope: StudioScope, ownerId: string): PresentationsIndexFile {
	return readJsonFile<PresentationsIndexFile>(indexPath(scope, ownerId), { version: 1, items: [] });
}

function writeIndex(scope: StudioScope, ownerId: string, data: PresentationsIndexFile): void {
	ensureStudioBucketDir(scope, ownerId, "presentations");
	writeJsonFile(indexPath(scope, ownerId), data);
}

function collectBuckets(
	projectId: string,
	workspaceId?: string,
	scope: StudioScope | "all" = "all",
): Array<{ scope: StudioScope; ownerId: string }> {
	const buckets: Array<{ scope: StudioScope; ownerId: string }> = [];
	if (scope === "all" || scope === "project") {
		if (projectId) buckets.push({ scope: "project", ownerId: projectId });
	}
	if ((scope === "all" || scope === "workspace") && workspaceId) {
		buckets.push({ scope: "workspace", ownerId: workspaceId });
	}
	return buckets;
}

function locateDeck(
	id: string,
	projectId: string,
	workspaceId?: string,
): {
	scope: StudioScope;
	ownerId: string;
	summary: PresentationSummary;
	index: PresentationsIndexFile;
} | null {
	assertSafeStudioId(id, "presentationId");
	for (const bucket of collectBuckets(projectId, workspaceId, "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		const summary = idx.items.find((item) => item.id === id);
		if (summary) return { ...bucket, summary, index: idx };
	}
	return null;
}

function normalizeElement(el: SlideElement): SlideElement {
	const id = el.id?.trim() ? el.id.trim() : `el_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
	return {
		...el,
		id,
		x: Number.isFinite(el.x) ? Math.max(-200, Math.min(SLIDE_CANVAS_WIDTH + 200, el.x)) : 64,
		y: Number.isFinite(el.y) ? Math.max(-200, Math.min(SLIDE_CANVAS_HEIGHT + 200, el.y)) : 64,
		width: Number.isFinite(el.width)
			? Math.max(24, Math.min(SLIDE_CANVAS_WIDTH * 1.5, el.width))
			: 320,
		height: Number.isFinite(el.height)
			? Math.max(20, Math.min(SLIDE_CANVAS_HEIGHT * 1.5, el.height))
			: 120,
	};
}

function normalizeSlide(slide: Omit<SlideData, "id"> & { id?: string }): SlideData {
	const id = slide.id?.trim()
		? slide.id.trim()
		: `sld_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
	return {
		...slide,
		id,
		elements: Array.isArray(slide.elements) ? slide.elements.map(normalizeElement) : [],
	};
}

function defaultCoverSlide(title: string, subtitle?: string): SlideData {
	return {
		id: `sld_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
		title,
		layout: "title",
		transition: "fade",
		elements: [
			{
				id: `el_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
				type: "text",
				role: "title",
				text: title,
				x: 96,
				y: 220,
				width: 1088,
				height: 140,
				fontSize: 54,
				fontWeight: "bold",
				align: "left",
				animation: "rise",
			},
			{
				id: `el_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
				type: "text",
				role: "subtitle",
				text: subtitle?.trim() || "Executive Overview",
				x: 96,
				y: 380,
				width: 960,
				height: 80,
				fontSize: 24,
				fontWeight: "normal",
				align: "left",
				animation: "fade",
			},
		],
	};
}

function toSummary(deck: PresentationDeck): PresentationSummary {
	return {
		id: deck.id,
		scope: deck.scope,
		projectId: deck.projectId,
		...(deck.workspaceId ? { workspaceId: deck.workspaceId } : {}),
		title: deck.title,
		...(deck.subtitle ? { subtitle: deck.subtitle } : {}),
		...(deck.description ? { description: deck.description } : {}),
		tags: deck.tags,
		themeId: deck.themeId,
		slideCount: deck.slides.length,
		defaultTransition: deck.defaultTransition,
		createdAt: deck.createdAt,
		updatedAt: deck.updatedAt,
		createdBy: deck.createdBy,
	};
}

function saveDeckRecord(
	scope: StudioScope,
	ownerId: string,
	deck: PresentationDeck,
	idx: PresentationsIndexFile,
): PresentationDeck {
	ensureStudioBucketDir(scope, ownerId, "presentations");
	writeJsonFile(deckPath(scope, ownerId, deck.id), deck);
	const summary = toSummary(deck);
	const exists = idx.items.some((item) => item.id === deck.id);
	idx.items = exists
		? idx.items.map((item) => (item.id === deck.id ? summary : item))
		: [summary, ...idx.items];
	writeIndex(scope, ownerId, idx);
	return deck;
}

export function listPresentations(query: PresentationListQuery): PresentationListPage {
	const all: PresentationSummary[] = [];
	const tagSet = new Set<string>();
	for (const bucket of collectBuckets(query.projectId, query.workspaceId, query.scope ?? "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		for (const item of idx.items) {
			all.push(item);
			for (const tag of item.tags) tagSet.add(tag);
		}
	}

	const search = query.search?.trim().toLowerCase() ?? "";
	const tagFilter = query.tag?.trim().toLowerCase() ?? "";
	let filtered = all;
	if (tagFilter) {
		filtered = filtered.filter((item) => item.tags.includes(tagFilter));
	}
	if (search) {
		const terms = search.split(/\s+/).filter(Boolean);
		filtered = filtered.filter((item) => {
			const haystack =
				`${item.title} ${item.subtitle ?? ""} ${item.description ?? ""} ${item.tags.join(" ")}`.toLowerCase();
			return terms.every((term) => haystack.includes(term));
		});
	}

	const sortBy = query.sortBy ?? "updatedAt";
	const sortOrder = query.sortOrder ?? "desc";
	const dir = sortOrder === "asc" ? 1 : -1;
	filtered.sort((a, b) => {
		if (sortBy === "title") return a.title.localeCompare(b.title) * dir;
		if (sortBy === "createdAt") return (a.createdAt - b.createdAt) * dir;
		return (a.updatedAt - b.updatedAt) * dir;
	});

	const pageSize = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 20)));
	const total = filtered.length;
	const maxPage = Math.max(1, Math.ceil(total / pageSize));
	const page = Math.max(1, Math.min(maxPage, Math.floor(query.page ?? 1)));
	const start = (page - 1) * pageSize;

	return {
		items: filtered.slice(start, start + pageSize),
		total,
		page,
		pageSize,
		allTags: [...tagSet].sort((a, b) => a.localeCompare(b)),
	};
}

export function getPresentation(
	id: string,
	projectId: string,
	workspaceId?: string,
): PresentationDeck | null {
	const found = locateDeck(id, projectId, workspaceId);
	if (!found) return null;
	const file = deckPath(found.scope, found.ownerId, id);
	if (!existsSync(file)) return null;
	const deck = readJsonFile<PresentationDeck | null>(file, null);
	return deck;
}

export function createPresentation(input: PresentationCreateInput): PresentationDeck {
	const scope = input.scope;
	const ownerId = resolveOwnerId(scope, input.projectId, input.workspaceId);
	const title = input.title.trim();
	if (!title) throw new Error("Presentation title is required");

	const preset = getPresentationThemePreset(input.themeId);
	const theme = { ...preset, ...(input.theme ?? {}), id: input.theme?.id ?? preset.id };
	const now = Date.now();
	const id = `prs_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
	const slides =
		input.slides && input.slides.length > 0
			? input.slides.map(normalizeSlide)
			: [defaultCoverSlide(title, input.subtitle)];

	const deck: PresentationDeck = {
		id,
		scope,
		projectId: input.projectId,
		...(scope === "workspace" && input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		title: title.slice(0, 200),
		...(input.subtitle?.trim() ? { subtitle: input.subtitle.trim().slice(0, 300) } : {}),
		...(input.description?.trim() ? { description: input.description.trim().slice(0, 600) } : {}),
		tags: normalizeTags(input.tags),
		themeId: theme.id,
		theme,
		slideCount: slides.length,
		defaultTransition: input.defaultTransition ?? "fade",
		slides,
		createdAt: now,
		updatedAt: now,
		createdBy: input.createdBy ?? "user",
	};

	const idx = readIndex(scope, ownerId);
	return saveDeckRecord(scope, ownerId, deck, idx);
}

export function updatePresentation(input: PresentationUpdateInput): PresentationDeck {
	const found = locateDeck(input.id, input.projectId, input.workspaceId);
	if (!found) throw new Error(`Presentation not found: ${input.id}`);
	const existing = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!existing) throw new Error(`Presentation file missing: ${input.id}`);

	const baseTheme = input.themeId ? getPresentationThemePreset(input.themeId) : existing.theme;
	const nextTheme = input.theme ? { ...baseTheme, ...input.theme } : baseTheme;
	const nextSlides = input.slides ? input.slides.map(normalizeSlide) : existing.slides;

	const nextSubtitle =
		input.subtitle !== undefined ? input.subtitle.trim().slice(0, 300) : existing.subtitle;
	const nextDescription =
		input.description !== undefined ? input.description.trim().slice(0, 600) : existing.description;
	const { subtitle: _prevSub, description: _prevDesc, ...baseDeck } = existing;

	const deck: PresentationDeck = {
		...baseDeck,
		...(input.title?.trim() ? { title: input.title.trim().slice(0, 200) } : {}),
		...(nextSubtitle ? { subtitle: nextSubtitle } : {}),
		...(nextDescription ? { description: nextDescription } : {}),
		...(input.tags !== undefined ? { tags: normalizeTags(input.tags) } : {}),
		themeId: nextTheme.id,
		theme: nextTheme,
		...(input.defaultTransition ? { defaultTransition: input.defaultTransition } : {}),
		slides: nextSlides,
		slideCount: nextSlides.length,
		updatedAt: Date.now(),
	};

	return saveDeckRecord(found.scope, found.ownerId, deck, found.index);
}

export function addPresentationSlide(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	slide: Omit<SlideData, "id"> & { id?: string };
	index?: number;
}): { deck: PresentationDeck; slide: SlideData } {
	const deck = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!deck) throw new Error(`Presentation not found: ${input.id}`);
	const slide = normalizeSlide(input.slide);
	const slides = [...deck.slides];
	const at =
		input.index === undefined
			? slides.length
			: Math.max(0, Math.min(slides.length, Math.floor(input.index)));
	slides.splice(at, 0, slide);
	const updated = updatePresentation({
		id: input.id,
		projectId: input.projectId,
		...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		slides,
	});
	return { deck: updated, slide };
}

export function updatePresentationSlide(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	slideId: string;
	patch: Partial<Omit<SlideData, "id">>;
}): { deck: PresentationDeck; slide: SlideData } {
	const deck = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!deck) throw new Error(`Presentation not found: ${input.id}`);
	const target = deck.slides.find((s) => s.id === input.slideId);
	if (!target) throw new Error(`Slide not found: ${input.slideId}`);
	const merged = normalizeSlide({
		...target,
		...input.patch,
		id: target.id,
		elements: input.patch.elements ?? target.elements,
	});
	const slides = deck.slides.map((s) => (s.id === input.slideId ? merged : s));
	const updated = updatePresentation({
		id: input.id,
		projectId: input.projectId,
		...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		slides,
	});
	return { deck: updated, slide: merged };
}

export function deletePresentationSlide(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	slideId: string;
}): PresentationDeck {
	const deck = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!deck) throw new Error(`Presentation not found: ${input.id}`);
	const slides = deck.slides.filter((s) => s.id !== input.slideId);
	if (slides.length === deck.slides.length) {
		throw new Error(`Slide not found: ${input.slideId}`);
	}
	return updatePresentation({
		id: input.id,
		projectId: input.projectId,
		...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		slides,
	});
}

export function reorderPresentationSlides(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	slideIds: string[];
}): PresentationDeck {
	const deck = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!deck) throw new Error(`Presentation not found: ${input.id}`);
	const byId = new Map(deck.slides.map((s) => [s.id, s] as const));
	const ordered: SlideData[] = [];
	const seen = new Set<string>();
	for (const slideId of input.slideIds) {
		const slide = byId.get(slideId);
		if (slide && !seen.has(slideId)) {
			ordered.push(slide);
			seen.add(slideId);
		}
	}
	for (const slide of deck.slides) {
		if (!seen.has(slide.id)) ordered.push(slide);
	}
	return updatePresentation({
		id: input.id,
		projectId: input.projectId,
		...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		slides: ordered,
	});
}

export function deletePresentation(id: string, projectId: string, workspaceId?: string): boolean {
	const found = locateDeck(id, projectId, workspaceId);
	if (!found) return false;
	rmSync(deckPath(found.scope, found.ownerId, id), { force: true });
	found.index.items = found.index.items.filter((item) => item.id !== id);
	writeIndex(found.scope, found.ownerId, found.index);
	return true;
}
