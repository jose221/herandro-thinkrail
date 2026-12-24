import type { IdeHover, IdeLocation, IdeUsagesMode } from "@thinkrail/contracts";
import { IDE_USAGES_EVENT } from "@thinkrail/contracts";
import { t } from "@thinkrail/locales/react";
import * as monaco from "monaco-editor/editor/editor.api.js";
import type { ResourceCodeHost } from "../host";

const OPEN_LOCATION_COMMAND = "thinkrail.openLocation";
const USAGES_COMMAND = "thinkrail.showUsages";
const MAX_LENSES = 200;

interface UsagesEventDetail {
	workspaceId: string;
	path: string;
	line: number;
	column: number;
	mode: IdeUsagesMode;
}

function emitUsages(detail: UsagesEventDetail): void {
	window.dispatchEvent(new CustomEvent<UsagesEventDetail>(IDE_USAGES_EVENT, { detail }));
}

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
let commandsRegistered = false;

function ensureNavigationCommands(deps: CodeNavigationDeps): void {
	openLocationRef = deps.openLocation;
	if (commandsRegistered) return;
	commandsRegistered = true;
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
	monaco.editor.registerCommand(
		USAGES_COMMAND,
		(_accessor: unknown, target: unknown, line: unknown, column: unknown, mode: unknown) => {
			if (!target || typeof target !== "object") return;
			const { workspaceId, path } = target as { workspaceId?: unknown; path?: unknown };
			if (typeof workspaceId !== "string" || typeof path !== "string") return;
			if (typeof line !== "number" || typeof column !== "number") return;
			emitUsages({
				workspaceId,
				path,
				line,
				column,
				mode: mode === "implementations" ? "implementations" : "references",
			});
		},
	);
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
	const showUsages = (
		editor: monaco.editor.ICodeEditor,
		position: monaco.Position | null,
		mode: IdeUsagesMode,
	): void => {
		const model = editor.getModel();
		if (!model || !position) return;
		const target = deps.targetOf(model);
		if (!target) return;
		emitUsages({
			workspaceId: target.workspaceId,
			path: target.path,
			line: position.lineNumber,
			column: position.column,
			mode,
		});
	};
	monaco.editor.onDidCreateEditor((editor) => {
		if (!("addAction" in editor)) return;
		const standalone = editor as monaco.editor.IStandaloneCodeEditor;
		const isMac =
			typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
		editor.onMouseDown((event) => {
			const press = event.event;
			if (!press.leftButton) return;
			const hasModifier = press.metaKey || press.ctrlKey || (!isMac && press.altKey);
			if (!hasModifier) return;
			if (event.target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT) return;
			if (!event.target.position) return;
			press.preventDefault();
			follow(editor, event.target.position);
		});
		standalone.addAction({
			id: "thinkrail.goToDefinition",
			label: t("editor.navigation.goToDefinition"),
			contextMenuGroupId: "navigation",
			contextMenuOrder: 1.1,
			run: (instance: monaco.editor.ICodeEditor) => follow(instance, instance.getPosition()),
		});
		standalone.addAction({
			id: "thinkrail.showUsages",
			label: t("editor.navigation.showUsages"),
			contextMenuGroupId: "navigation",
			contextMenuOrder: 1.2,
			run: (instance: monaco.editor.ICodeEditor) =>
				showUsages(instance, instance.getPosition(), "references"),
		});
		standalone.addAction({
			id: "thinkrail.showImplementations",
			label: t("editor.navigation.showImplementations"),
			contextMenuGroupId: "navigation",
			contextMenuOrder: 1.3,
			run: (instance: monaco.editor.ICodeEditor) =>
				showUsages(instance, instance.getPosition(), "implementations"),
		});
	});
	document.addEventListener(
		"keydown",
		(event) => {
			if (event.defaultPrevented) return;
			const editor = monaco.editor.getEditors().find((candidate) => candidate.hasTextFocus());
			const position = editor?.getPosition();
			if (!editor || !position) return;
			if (event.key.toLowerCase() === "b" && (event.ctrlKey || event.metaKey) && event.altKey) {
				event.preventDefault();
				event.stopPropagation();
				showUsages(editor, position, "implementations");
				return;
			}
			if (event.key !== "F12" || event.ctrlKey || event.metaKey || event.altKey) return;
			event.preventDefault();
			event.stopPropagation();
			if (event.shiftKey) showUsages(editor, position, "references");
			else follow(editor, position);
		},
		true,
	);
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
	if (!code.definition && !code.references && !code.implementations && !code.hover && !code.links) {
		return;
	}
	ensureNavigationCommands(deps);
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
					const target = readTarget(model);
					if (!target) return { lenses: [] };
					const lenses: monaco.languages.CodeLens[] = [];
					const total = model.getLineCount();
					for (let line = 1; line <= total; line += 1) {
						const declaration = declarationAt(model.getLineContent(line));
						if (!declaration) continue;
						lenses.push({
							range: new monaco.Range(line, 1, line, 1),
							command: {
								id: USAGES_COMMAND,
								title: t("panels.filePane.usagesLens"),
								arguments: [target, line, declaration.column, "references"],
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
					if (result.location) {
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
		if (code.links) {
			const links = code.links;
			monaco.languages.registerLinkProvider(id, {
				async provideLinks(model) {
					const target = readTarget(model);
					if (!target) return { links: [] };
					try {
						const items = await links({
							workspaceId: target.workspaceId,
							path: target.path,
							text: target.text,
						});
						return {
							links: items.map((item) => {
								const payload = encodeURIComponent(
									JSON.stringify([{ workspaceId: target.workspaceId, path: item.targetPath }]),
								);
								return {
									range: new monaco.Range(
										item.startLine,
										item.startColumn,
										item.endLine,
										item.endColumn,
									),
									url: monaco.Uri.parse(`command:${OPEN_LOCATION_COMMAND}?${payload}`),
									...(item.tooltip ? { tooltip: item.tooltip } : {}),
								};
							}),
						};
					} catch {
						return { links: [] };
					}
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
