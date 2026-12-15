import type { ProviderAuthKind, ThinkingLevel, WireModel } from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import type { Translator } from "@thinkrail/locales/react";
import {
	COSTLY_LEVELS,
	EFFORT_BAR_HEIGHTS,
	effortPosition,
	effortShareValue,
	effortTone,
	LEVEL_HINT,
	LEVEL_LABEL,
	type LevelTone,
	litEffortBars,
} from "../components/EffortControl";

export { COSTLY_LEVELS, EFFORT_BAR_HEIGHTS, LEVEL_HINT, LEVEL_LABEL, type LevelTone };

export function formatContext(tokens: number): string {
	if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`.replace(".0", "");
	if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
	return String(tokens);
}

export function formatPrice(perMillion: number): string {
	const rounded = perMillion >= 10 ? Math.round(perMillion) : Math.round(perMillion * 100) / 100;
	return `$${rounded}`;
}

/** Whether the provider bills per token — the only case a list price is what the user pays. */
export function billsPerToken(kind: ProviderAuthKind | undefined): boolean {
	return kind === "api-key" || kind === "env";
}

/** The one vocabulary for how a provider is connected, shared with Settings → Providers. */
export const AUTH_KIND_LABEL = {
	oauth: "chat.modelPicker.authKind.oauth",
	"api-key": "chat.modelPicker.authKind.apiKey",
	env: "chat.modelPicker.authKind.env",
	central: "chat.modelPicker.authKind.central",
	other: "chat.modelPicker.authKind.other",
} satisfies Record<ProviderAuthKind, MessageKey>;

/** The tag models routed through JetBrains AI (the Central proxy) wear where other kinds show a glyph. */
export const CENTRAL_KIND_TAG = "JCP";

/** `$in / $out` list prices per Mtok when the provider bills per token (or the kind is unknown). */
export function costLabel(model: WireModel): string | null {
	if (!model.cost) return null;
	if (model.auth && !billsPerToken(model.auth.kind)) return null;
	return `${formatPrice(model.cost.input)} / ${formatPrice(model.cost.output)}`;
}

/** The short word that sits beside the connection glyph in a row: what this model draws on. */
export function kindLabel(t: Translator, model: WireModel): string | null {
	const auth = model.auth;
	if (!auth) return null;
	switch (auth.kind) {
		case "oauth":
			return auth.detail ?? t("chat.modelPicker.kind.plan");
		case "central":
			return t("chat.modelPicker.kind.quota");
		case "env":
			return auth.detail ?? "env";
		case "api-key":
			return auth.detail ?? t("chat.modelPicker.kind.apiKey");
		default:
			return null;
	}
}

/** The full sentence for tooltips and group headings: kind word plus pi's detail. */
export function describeAuth(t: Translator, model: WireModel): string | null {
	if (!model.auth) return null;
	const label = t(AUTH_KIND_LABEL[model.auth.kind]);
	return model.auth.detail ? `${label} · ${model.auth.detail}` : label;
}

/** The colour temperature a level reads at: cool for the no/low-reasoning end, hot for the costly tiers. */
export function levelTone(level: ThinkingLevel): LevelTone {
	return effortTone(level);
}

/** Where `level` sits on the model's own scale, 0 → 100; the slider handle's position. */
export function levelPosition(level: ThinkingLevel, levels: readonly ThinkingLevel[]): number {
	return effortPosition(level, levels);
}

/** How many effort bars light up: none for `off`, otherwise the level's rank among the model's reasoning levels scaled onto the bars (never zero). */
export function litBars(level: ThinkingLevel, levels: readonly ThinkingLevel[]): number {
	return litEffortBars(level, levels);
}

/** How much of the effort ring fills, 0 → 1: none for `off`, otherwise the level's rank among the model's reasoning levels. */
export function effortShare(level: ThinkingLevel, levels: readonly ThinkingLevel[]): number {
	return effortShareValue(level, levels);
}

export interface ProviderGroup {
	provider: string;
	models: WireModel[];
	auth: string | null;
}

const VERSION = /(?<![\d.])\d{1,3}(?:\.\d{1,3})*(?![\d.])(?![bB]\b|x\d)/;

function nameVersion(name: string): number[] | null {
	const match = name.replace(/\([^)]*\)/g, "").match(VERSION);
	return match ? match[0].split(".").map(Number) : null;
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
	for (let index = 0; index < Math.max(a.length, b.length); index++) {
		const delta = (b[index] ?? 0) - (a[index] ?? 0);
		if (delta !== 0) return delta;
	}
	return 0;
}

export function newestFirst(models: readonly WireModel[]): WireModel[] {
	return models
		.map((model) => ({ model, version: nameVersion(model.name) }))
		.sort((a, b) => {
			if (a.version && b.version) return compareVersions(a.version, b.version);
			return a.version ? -1 : b.version ? 1 : 0;
		})
		.map(({ model }) => model);
}

export function groupByProvider(t: Translator, models: readonly WireModel[]): ProviderGroup[] {
	const groups = new Map<string, WireModel[]>();
	for (const model of models) {
		const list = groups.get(model.provider);
		if (list) list.push(model);
		else groups.set(model.provider, [model]);
	}
	return [...groups].map(([provider, list]) => ({
		provider,
		models: newestFirst(list),
		auth: list.map((model) => describeAuth(t, model)).find((auth) => auth !== null) ?? null,
	}));
}

/** The query's trailing word, when it names a level the given model supports (`opus high`). */
export function trailingLevel(query: string, model: WireModel | null): ThinkingLevel | null {
	if (!model) return null;
	const tokens = query.trim().toLowerCase().split(/\s+/);
	const last = tokens[tokens.length - 1];
	if (!last || tokens.length < 2) return null;
	return model.thinkingLevels.find((level) => level === last) ?? null;
}

export function modelKey(model: Pick<WireModel, "provider" | "id">): string {
	return `${model.provider}:${model.id}`;
}
