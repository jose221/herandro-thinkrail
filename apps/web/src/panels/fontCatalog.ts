import {
	FONT_ROLES,
	type FontFamilyRef,
	type FontRole,
	fontFamilyRefKey,
	type InstalledFontFamily,
	type UserFontsSnapshot,
} from "@thinkrail/contracts";
import type { BundledFaces, FontProbe } from "@/fonts";

export type FontSource = "builtin" | "custom" | "installed";

export interface FontOption {
	key: string;
	ref: FontFamilyRef;
	family: string;
	label: string;
	source: FontSource;
	monospace: boolean;
	defaultFor: FontRole | null;
	renders: boolean;
}

export type InstalledFonts =
	| { status: "idle" | "loading" | "failed" }
	| { status: "ready"; families: readonly InstalledFontFamily[] };

export function displayFamily(family: string): string {
	return family.replace(/ Variable$/, "");
}

export function choiceKey(ref: FontFamilyRef | null, role: FontRole): string {
	return ref === null ? fontFamilyRefKey({ builtin: role }) : fontFamilyRefKey(ref);
}

export function isRoleDefault(ref: FontFamilyRef, role: FontRole): boolean {
	return "builtin" in ref && ref.builtin === role;
}

const byLabel = (a: FontOption, b: FontOption) =>
	a.label.localeCompare(b.label, undefined, { sensitivity: "base" });

export interface CustomFamily {
	files: string[];
	monospace: boolean;
}

export function customFamilies(snapshot: UserFontsSnapshot | null): Map<string, CustomFamily> {
	const families = new Map<string, CustomFamily>();
	for (const file of snapshot?.files ?? []) {
		if (!file.ok) continue;
		const previous = families.get(file.face.family);
		families.set(file.face.family, {
			files: [...(previous?.files ?? []), file.fileName],
			monospace: (previous?.monospace ?? false) || file.face.monospace,
		});
	}
	return families;
}

export interface BundledExtraFont {
	family: string;
	label: string;
	monospace: boolean;
}

export const BUNDLED_EXTRA_FONTS: readonly BundledExtraFont[] = [
	{ family: "Fira Code Variable", label: "Fira Code", monospace: true },
	{ family: "Geist Mono Variable", label: "Geist Mono", monospace: true },
	{ family: "Source Code Pro Variable", label: "Source Code Pro", monospace: true },
	{ family: "Inter Variable", label: "Inter", monospace: false },
	{ family: "Plus Jakarta Sans Variable", label: "Plus Jakarta Sans", monospace: false },
];

export function fontOptions({
	faces,
	custom,
	installed,
	probe,
	bundledExtras = [],
}: {
	faces: BundledFaces;
	custom: ReadonlyMap<string, CustomFamily>;
	installed: InstalledFonts;
	probe: (family: string) => FontProbe;
	bundledExtras?: readonly BundledExtraFont[];
}): FontOption[] {
	const builtin: FontOption[] = FONT_ROLES.map((role) => ({
		key: fontFamilyRefKey({ builtin: role }),
		ref: { builtin: role },
		family: faces[role],
		label: displayFamily(faces[role]),
		source: "builtin",
		monospace: role === "code",
		defaultFor: role,
		renders: true,
	}));
	const takenBuiltin = new Set(builtin.map((option) => option.family));
	const extraBuiltin: FontOption[] = bundledExtras
		.filter((extra) => !takenBuiltin.has(extra.family) && !custom.has(extra.family))
		.map((extra) => ({
			key: fontFamilyRefKey({ name: extra.family }),
			ref: { name: extra.family },
			family: extra.family,
			label: extra.label,
			source: "builtin",
			monospace: extra.monospace,
			defaultFor: null,
			renders: true,
		}));
	const customOptions: FontOption[] = [...custom].map(([family, { monospace }]) => ({
		key: fontFamilyRefKey({ name: family }),
		ref: { name: family },
		family,
		label: family,
		source: "custom",
		monospace,
		defaultFor: null,
		renders: true,
	}));
	const taken = new Set([
		...builtin.map((option) => option.family),
		...extraBuiltin.map((option) => option.family),
		...custom.keys(),
	]);
	const system: FontOption[] =
		installed.status === "ready"
			? installed.families
					.filter((family) => !taken.has(family.name))
					.map((family) => {
						const probed = probe(family.name);
						return {
							key: fontFamilyRefKey({ name: family.name }),
							ref: { name: family.name },
							family: family.name,
							label: family.name,
							source: "installed",
							monospace: probed.renders ? probed.monospace : family.monospaceHint,
							defaultFor: null,
							renders: probed.renders,
						};
					})
			: [];
	return [...builtin, ...extraBuiltin, ...customOptions.sort(byLabel), ...system];
}

export function mainFontOptions(
	options: readonly FontOption[],
	role: FontRole,
	sharesHostFonts: boolean,
): FontOption[] {
	return options.filter(
		(option) =>
			(role === "interface" || option.monospace) &&
			!(option.source === "installed" && sharesHostFonts && !option.renders),
	);
}

export function fallbackFontOptions(
	options: readonly FontOption[],
	taken: readonly FontFamilyRef[],
): FontOption[] {
	const keys = new Set(taken.map(fontFamilyRefKey));
	return options.filter((option) => !keys.has(option.key));
}
