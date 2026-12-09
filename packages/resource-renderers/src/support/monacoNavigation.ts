import type { IdeHover, IdeLocation } from "@thinkrail/contracts";
import { t } from "@thinkrail/locales/react";
import * as monaco from "monaco-editor/editor/editor.api.js";
import type { ResourceCodeHost } from "../host";

const OPEN_LOCATION_COMMAND = "thinkrail.openLocation";
const MAX_LENSES = 200;

const DECLARATION =
	/^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:declare\s+|abstract\s+|static\s+|final\s+|open\s+|public\s+|private\s+|protected\s+|internal\s+|override\s+|async\s+|suspend\s+|inline\s+|data\s+|sealed\s+|partial\s+)*(function|fn|def|fun|func|class|interface|struct|trait|enum|record|type|typealias|protocol|object|module|namespace)\s+(\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/;

export interface CodeNavigationTarget {
	workspaceId: string;
	path: string;
}

export interface CodeNavigationDeps {
	targetOf(model: monaco.editor.ITextModel): CodeNavigationTarget | undefined;
	targetOfUri(uri: monaco.Uri): CodeNavigationTarget | undefined;
	ensureModel(workspaceId: string, path: string): Promise<monaco.editor.ITextModel | null>;
	openLocation(location: {
		workspaceId: string;
		path: string;
		line?: number;
		column?: number;
	}): void;
}

let openLocationRef: CodeNavigationDeps["openLocation"] | null = null;
let commandRegistered = false;

function ensureOpenLocationCommand(deps: CodeNavigationDeps): void {
	openLocationRef = deps.openLocation;
	if (commandRegistered) return;
	commandRegistered = true;
	monaco.editor.registerCommand(OPEN_LOCATION_COMMAND, (_accessor: unknown, location: unknown) => {
		if (!location || typeof location !== "object") return;
		const { workspaceId, path, line, column } = location as Record<string, unknown>;
		if (typeof workspaceId !== "string" || typeof path !== "string") return;
		openLocationRef?.({
			workspaceId,
			path,
			...(typeof line === "number" ? { line } : {}),
			...(typeof column === "number" ? { column } : {}),
		});
	});
}

function openLocationLink(workspaceId: string, location: IdeLocation): string {
	const label = `${location.path}:${location.line}`;
	const payload = encodeURIComponent(
		JSON.stringify([
			{ workspaceId, path: location.path, line: location.line, column: location.column },
		]),
	);
	return `[${label}](command:${OPEN_LOCATION_COMMAND}?${payload})`;
}

function sanitizeExtensionMarkdown(markdown: string): string {
	return markdown
		.replace(/\]\(\s*(?:command|javascript):[^)\s]*\)/gi, "]")
		.replace(/<\/?(?:script|iframe)\b[^>]*>/gi, "");
}

function declarationAt(line: string): { name: string; column: number } | null {
	const match = DECLARATION.exec(line);
	const name = match?.[3];
	if (!name) return null;
	const column = line.indexOf(name) + 1;
	return column > 0 ? { name, column } : null;
}

let modifierClickAttached = false;
let lastModifierNavigation = { key: "", at: 0 };

function attachModifierClick(code: ResourceCodeHost, deps: CodeNavigationDeps): void {
	const definition = code.definition;
	if (!definition || modifierClickAttached) return;
	modifierClickAttached = true;
	const follow = (editor: monaco.editor.ICodeEditor, position: monaco.Position | null): void => {
		const model = editor.getModel();
		if (!model || !position) return;
		const target = deps.targetOf(model);
		if (!target) return;
		const key = `${model.uri.toString()}:${position.lineNumber}:${position.column}`;
		if (lastModifierNavigation.key === key && Date.now() - lastModifierNavigation.at < 500) {
			return;
		}
		lastModifierNavigation = { key, at: Date.now() };
		void definition({
			workspaceId: target.workspaceId,
			path: target.path,
			text: model.getValue(),
			line: position.lineNumber,
			column: position.column,
		})
			.then((result) => {
				const first = result.locations[0];
				if (!first) return;
				deps.openLocation({
					workspaceId: target.workspaceId,
					path: first.path,
					line: first.line,
					column: first.column,
				});
			})
			.catch(() => {});
	};
	monaco.editor.onDidCreateEditor((editor) => {
		editor.onMouseDown((event) => {
			const press = event.event;
			if (!press.metaKey && !press.ctrlKey) return;
			if (event.target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT) return;
			if (!event.target.position) return;
			press.preventDefault();
			follow(editor, event.target.position);
		});
	});
}

const DECLARED_NAME =
	/^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\s*\([^)]*\))?\s+)?(?:declare\s+|abstract\s+|static\s+|readonly\s+|const\s+|let\s+|var\s+|async\s+|public\s+|private\s+|protected\s+|internal\s+|final\s+|override\s+|open\s+|data\s+|sealed\s+)*(?:const|let|var|function|class|interface|type|enum|struct|def|fn|fun|val|object|protocol|namespace|module|typealias)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/;

function localDefinition(
	model: monaco.editor.ITextModel,
	position: monaco.Position,
): monaco.languages.Location[] {
	const word = model.getWordAtPosition(position)?.word;
	if (!word) return [];
	const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const parameter = new RegExp(`\\b${escaped}\\s*[:?),]`);
	const total = model.getLineCount();
	const hit = (line: number) => {
		const text = model.getLineContent(line);
		const column = text.indexOf(word) + 1;
		if (column <= 0) return null;
		return {
			uri: model.uri,
			range: new monaco.Range(line, column, line, column + word.length),
		};
	};
	for (let line = 1; line <= total; line += 1) {
		const text = model.getLineContent(line);
		if (!text.includes(word)) continue;
		const declared = DECLARED_NAME.exec(text)?.[1];
		if (declared !== word) continue;
		const location = hit(line);
		if (location) return [location];
	}
	for (let line = 1; line <= total; line += 1) {
		const text = model.getLineContent(line);
		if (!text.includes(word) || !parameter.test(text) || !text.includes("(")) continue;
		const location = hit(line);
		if (location) return [location];
	}
	return [];
}

export function registerCodeNavigation(code: ResourceCodeHost, deps: CodeNavigationDeps): void {
	const providerLanguages = new Set<string>(
		monaco.languages.getLanguages().map((language) => language.id),
	);
	if (!code.definition && !code.references && !code.implementations && !code.hover) {
		return;
	}
	ensureOpenLocationCommand(deps);
	attachModifierClick(code, deps);

	const readTarget = (model: monaco.editor.ITextModel) => {
		const target = deps.targetOf(model);
		if (!target) return null;
		return { ...target, text: model.getValue() };
	};

	const toLocations = async (
		target: CodeNavigationTarget,
		locations: readonly IdeLocation[],
	): Promise<monaco.languages.Location[]> => {
		const out: monaco.languages.Location[] = [];
		for (const location of locations) {
			const model = await deps.ensureModel(target.workspaceId, location.path);
			if (!model) continue;
			const endLine = Math.max(location.line, location.endLine ?? location.line);
			const endColumn =
				endLine === location.line
					? Math.max(location.column + 1, location.endColumn ?? location.column + 1)
					: Math.max(1, location.endColumn ?? 1);
			out.push({
				uri: model.uri,
				range: new monaco.Range(location.line, location.column, endLine, endColumn),
			});
		}
		return out;
	};

	for (const id of providerLanguages) {
		if (code.definition) {
			const definition = code.definition;
			monaco.languages.registerDefinitionProvider(id, {
				async provideDefinition(model, position) {
					const target = readTarget(model);
					if (!target) return null;
					try {
						const result = await definition({
							...target,
							line: position.lineNumber,
							column: position.column,
						});
						const locations = await toLocations(target, result.locations);
						return locations.length > 0 ? locations : localDefinition(model, position);
					} catch {
						return localDefinition(model, position);
					}
				},
			});
		}

		if (code.implementations) {
			const implementations = code.implementations;
			monaco.languages.registerImplementationProvider(id, {
				async provideImplementation(model, position) {
					const target = readTarget(model);
					if (!target) return null;
					try {
						const result = await implementations({
							...target,
							line: position.lineNumber,
							column: position.column,
						});
						const locations = await toLocations(target, result.locations);
						return locations.length > 0 ? locations : null;
					} catch {
						return null;
					}
				},
			});
		}

		if (code.references) {
			const references = code.references;
			monaco.languages.registerReferenceProvider(id, {
				async provideReferences(model, position, context) {
					const target = readTarget(model);
					if (!target) return [];
					try {
						const result = await references({
							...target,
							line: position.lineNumber,
							column: position.column,
							includeDeclaration: context.includeDeclaration,
						});
						return toLocations(target, result.locations);
					} catch {
						return [];
					}
				},
			});

			monaco.languages.registerCodeLensProvider(id, {
				provideCodeLenses(model) {
					const lenses: monaco.languages.CodeLens[] = [];
					const total = model.getLineCount();
					for (let line = 1; line <= total; line += 1) {
						const declaration = declarationAt(model.getLineContent(line));
						if (!declaration) continue;
						lenses.push({
							range: new monaco.Range(line, 1, line, 1),
							command: {
								id: "editor.action.findReferences",
								title: t("panels.filePane.usagesLens"),
								arguments: [model.uri, new monaco.Position(line, declaration.column)],
							},
						});
						if (lenses.length >= MAX_LENSES) break;
					}
					return { lenses, dispose: () => {} };
				},
			});
		}

		if (code.hover) {
			const hover = code.hover;
			monaco.languages.registerHoverProvider(id, {
				async provideHover(model, position) {
					const target = readTarget(model);
					if (!target) return null;
					let result: IdeHover | null = null;
					try {
						result = await hover({
							...target,
							line: position.lineNumber,
							column: position.column,
						});
					} catch {
						return null;
					}
					if (!result?.markdown.trim()) return null;
					const parts = [sanitizeExtensionMarkdown(result.markdown)];
					if (result.location && result.location.path !== target.path) {
						parts.push("", "---", openLocationLink(target.workspaceId, result.location));
					}
					return {
						contents: [{ value: parts.join("\n") }],
						...(result.range
							? {
									range: new monaco.Range(
										result.range.startLine,
										result.range.startColumn,
										result.range.endLine,
										result.range.endColumn,
									),
								}
							: {}),
					};
				},
			});
		}
	}
}

export function registerCodeNavigationOpener(deps: CodeNavigationDeps): void {
	monaco.editor.registerEditorOpener({
		openCodeEditor(_source, resource, selectionOrPosition) {
			const target = deps.targetOfUri(resource);
			if (!target) return false;
			const line =
				selectionOrPosition && "startLineNumber" in selectionOrPosition
					? selectionOrPosition.startLineNumber
					: selectionOrPosition?.lineNumber;
			const column =
				selectionOrPosition && "startColumn" in selectionOrPosition
					? selectionOrPosition.startColumn
					: selectionOrPosition?.column;
			deps.openLocation({
				workspaceId: target.workspaceId,
				path: target.path,
				...(line !== undefined ? { line } : {}),
				...(column !== undefined ? { column } : {}),
			});
			return true;
		},
	});
}
