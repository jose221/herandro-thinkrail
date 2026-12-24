/// <reference path="../bundler.d.ts" />
import type { Translator } from "@thinkrail/locales/react";
import "monaco-editor/features/codicon/register.js";
import "monaco-editor/features/bracketMatching/register.js";
import "monaco-editor/features/caretOperations/register.js";
import "monaco-editor/features/clipboard/register.js";
import "monaco-editor/features/comment/register.js";
import "monaco-editor/features/contextmenu/register.js";
import "monaco-editor/features/cursorUndo/register.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/features/folding/register.js";
import "monaco-editor/features/hover/register.js";
import "monaco-editor/features/indentation/register.js";
import "monaco-editor/features/lineSelection/register.js";
import "monaco-editor/features/linesOperations/register.js";
import "monaco-editor/features/links/register.js";
import "monaco-editor/features/multicursor/register.js";
import "monaco-editor/features/readOnlyMessage/register.js";
import "monaco-editor/features/smartSelect/register.js";
import "monaco-editor/features/stickyScroll/register.js";
import "monaco-editor/features/suggest/register.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/features/inlineCompletions/register.js";
import "monaco-editor/features/parameterHints/register.js";
import "monaco-editor/features/unicodeHighlighter/register.js";
import "monaco-editor/features/wordHighlighter/register.js";
import "monaco-editor/features/wordOperations/register.js";
import "monaco-editor/features/quickCommand/register.js";
import "monaco-editor/features/gotoLine/register.js";
import "monaco-editor/features/codelens/register.js";
import "monaco-editor/editor/common/services/treeViewsDndService.js";
import "monaco-editor/language/css/monaco.contribution.js";
import "monaco-editor/language/html/monaco.contribution.js";
import "monaco-editor/language/json/monaco.contribution.js";
import "monaco-editor/language/typescript/monaco.contribution.js";
import type { EditorCompletionItem, EditorDiagnostic } from "@thinkrail/contracts";
import { fontsLoaded, fontsRevision, type ResolvedFont, resolveFont } from "@thinkrail/ui/fonts";
import {
	type ReadingCommand,
	type ReadingDirection,
	readingScrollTarget,
} from "@thinkrail/ui/reading";
import { onThemeSwap } from "@thinkrail/ui/theme";
import type { Environment, editor } from "monaco-editor/editor/editor.api.js";
import * as monaco from "monaco-editor/editor/editor.api.js";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import {
	javascriptDefaults,
	typescriptDefaults,
} from "monaco-editor/language/typescript/monaco.contribution.js";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import type { ResourceCodeHost, ResourceCodeLanguage, ResourceHost } from "../host";
import { readingAnchor } from "./codeReading";
import { editorLanguages } from "./editorLanguages";
import { editorWrappingOptions } from "./editorWrapping";
import { computeLocalInlineCompletion } from "./localInlineCompletions";
import { registerCodeNavigation, registerCodeNavigationOpener } from "./monacoNavigation";
import { createPierreTokens } from "./pierreTokens";

declare global {
	interface Window {
		MonacoEnvironment?: Environment;
	}
}

window.MonacoEnvironment = {
	getWorker(_moduleId: string, label: string) {
		if (label === "json") return new jsonWorker();
		if (label === "css" || label === "scss" || label === "less") return new cssWorker();
		if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
		if (label === "typescript" || label === "javascript") return new tsWorker();
		return new editorWorker();
	},
};

const EDITOR_THEME = "thinkrail-editor";
const LANGUAGE_PROBE_SCHEME = "lang-probe";

const BRACKETS: [string, string][] = [
	["(", ")"],
	["[", "]"],
	["{", "}"],
];

function registerLanguages(languages: readonly ResourceCodeLanguage[]): void {
	const registered = new Set(monaco.languages.getLanguages().map((language) => language.id));
	for (const language of languages) {
		if (!registered.has(language.id)) {
			monaco.languages.register({
				id: language.id,
				extensions: [...language.extensions],
				aliases: [...language.aliases],
				...(language.filenames ? { filenames: [...language.filenames] } : {}),
			});
			registered.add(language.id);
			monaco.languages.setLanguageConfiguration(language.id, {
				brackets: BRACKETS,
				colorizedBracketPairs: BRACKETS,
			});
		}
	}
}

const languageByPath = new Map<string, string>();

function languageForPath(path: string): string {
	const cached = languageByPath.get(path);
	if (cached !== undefined) return cached;
	const uri = monaco.Uri.parse(`${LANGUAGE_PROBE_SCHEME}://probe/${path}`);
	const existing = monaco.editor.getModel(uri);
	const model = existing ?? monaco.editor.createModel("", undefined, uri);
	const id = model.getLanguageId();
	if (!existing) model.dispose();
	languageByPath.set(path, id);
	return id;
}

function cssVar(name: string): string | undefined {
	return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || undefined;
}

let editorFontCache: { revision: string; font: ResolvedFont } | null = null;

export function editorFont(): ResolvedFont {
	const revision = fontsRevision();
	if (editorFontCache?.revision !== revision) {
		editorFontCache = { revision, font: resolveFont("tr-code-editor") };
	}
	return editorFontCache.font;
}

export function remeasureEditorFonts(font: ResolvedFont): void {
	void fontsLoaded(font).then(() => monaco.editor.remeasureFonts());
}

export function fileEditorOptions(
	t: Translator,
	lineWidth: number,
	bounded: boolean,
	path: string,
	font: ResolvedFont,
	editable = false,
	glyphMargin = false,
) {
	const lineHeight = Number.parseFloat(cssVar("--tr-line-height-default") ?? "") || undefined;
	const paddingTop = Number.parseFloat(cssVar("--space-8") ?? "");
	const options: editor.IStandaloneEditorConstructionOptions = {
		readOnly: !editable,
		readOnlyMessage: { value: t("panels.monacoSetup.readOnly") },
		glyphMargin,
		ariaLabel: path,
		unicodeHighlight: { ambiguousCharacters: false },
		lineNumbersMinChars: 3,
		renderLineHighlight: "all",
		smoothScrolling: true,
		guides: { bracketPairs: "active", indentation: true },
		occurrencesHighlight: "singleFile",
		...editorWrappingOptions(lineWidth, bounded),
		minimap: { enabled: false },
		scrollBeyondLastLine: false,
		automaticLayout: true,
		fontSize: font.size || 11,
		fontFamily: font.family || "monospace",
		fontWeight: String(font.weight || 400),
		fontLigatures: font.ligatures,
		...(lineHeight && lineHeight > 0 ? { lineHeight } : {}),
		scrollbar: {
			vertical: "auto",
			horizontal: "auto",
			verticalScrollbarSize: 6,
			horizontalScrollbarSize: 6,
			useShadows: false,
		},
		overviewRulerLanes: 2,
		overviewRulerBorder: false,
		hideCursorInOverviewRuler: true,
		hover: { enabled: "on", delay: 220, sticky: true, above: false },
		...(editable
			? {
					quickSuggestions: { other: "on", comments: "off", strings: "on" },
					quickSuggestionsDelay: 10,
					suggestOnTriggerCharacters: true,
					acceptSuggestionOnEnter: "on",
					tabCompletion: "on",
					wordBasedSuggestions: "currentDocument",
					parameterHints: { enabled: true },
					inlineSuggest: { enabled: true },
					suggestLineHeight: 24,
					suggestFontSize: 12,
					suggest: {
						showIcons: true,
						showInlineDetails: true,
						preview: true,
						previewMode: "subwordSmart",
						filterGraceful: true,
						snippetsPreventQuickSuggestions: false,
						showStatusBar: true,
					},
				}
			: {}),
	};
	options.padding = { top: Number.isFinite(paddingTop) ? paddingTop : 0 };
	return options;
}

interface FileModelInput {
	scope: string;
	workspaceId?: string;
	path: string;
	text: string;
}

const modelTargets = new Map<string, { workspaceId: string; path: string }>();

function fileModelUri({ scope, path }: FileModelInput) {
	const safePath = path.startsWith("/") ? path : `/${path}`;
	return monaco.Uri.from({
		scheme: "thinkrail-file",
		authority: scope.replace(/[^\w.-]/g, "_") || "editor",
		path: safePath,
	});
}

function createFileModel(input: FileModelInput) {
	const uri = fileModelUri(input);
	if (input.workspaceId) {
		modelTargets.set(uri.toString(), { workspaceId: input.workspaceId, path: input.path });
	}
	const model = monaco.editor.createModel(input.text, languageForPath(input.path), uri);
	model.onWillDispose(() => {
		modelTargets.delete(uri.toString());
	});
	return model;
}

export function createFileEditor(
	container: HTMLElement,
	{ options, ...model }: FileModelInput & { options: editor.IStandaloneEditorConstructionOptions },
) {
	return monaco.editor.create(container, {
		...options,
		model: createFileModel(model),
		theme: EDITOR_THEME,
	});
}

export function syncFileModel(
	codeEditor: editor.IStandaloneCodeEditor,
	input: FileModelInput,
	appliedText: string,
): void {
	const current = codeEditor.getModel();
	if (!current || current.uri.toString() !== fileModelUri(input).toString()) {
		codeEditor.setModel(createFileModel(input));
		current?.dispose();
		return;
	}
	if (input.text !== appliedText && current.getValue() !== input.text) {
		current.setValue(input.text);
	}
}

export function attachEditorSaveCommand(
	codeEditor: editor.IStandaloneCodeEditor,
	onSave: () => void,
): { dispose(): void } {
	const command = codeEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, onSave);
	return {
		dispose() {
			void command;
		},
	};
}

export function attachDebugGutter(
	codeEditor: editor.IStandaloneCodeEditor,
	onToggleBreakpoint: (line: number) => void,
): { dispose(): void } {
	return codeEditor.onMouseDown((event) => {
		if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
		const line = event.target.position?.lineNumber;
		if (line !== undefined && line > 0) onToggleBreakpoint(line);
	});
}

export function applyDebugDecorations(
	codeEditor: editor.IStandaloneCodeEditor,
	previous: string[],
	breakpoints: readonly {
		line: number;
		enabled: boolean;
		verified?: boolean;
		condition?: string;
	}[],
	pausedLine: number | null | undefined,
): string[] {
	const next: editor.IModelDeltaDecoration[] = [];
	for (const bp of breakpoints) {
		if (bp.line < 1) continue;
		const glyphClass = !bp.enabled
			? "debug-bp-disabled"
			: bp.verified === false
				? "debug-bp-unverified"
				: "debug-bp-glyph";
		next.push({
			range: new monaco.Range(bp.line, 1, bp.line, 1),
			options: {
				isWholeLine: false,
				glyphMarginClassName: glyphClass,
				...(bp.condition ? { glyphMarginHoverMessage: { value: bp.condition } } : {}),
			},
		});
	}
	if (pausedLine !== null && pausedLine !== undefined && pausedLine >= 1) {
		next.push({
			range: new monaco.Range(pausedLine, 1, pausedLine, 1),
			options: {
				isWholeLine: true,
				className: "debug-paused-line",
				glyphMarginClassName: "debug-paused-glyph",
			},
		});
	}
	return codeEditor.deltaDecorations(previous, next);
}

export function revealLineNow(codeEditor: editor.IStandaloneCodeEditor, line: number): void {
	codeEditor.revealLineInCenter(line, monaco.editor.ScrollType.Immediate);
}

const READING_ACTIONS = {
	edge: ["cursorTop", "cursorBottom"],
	side: ["cursorLeft", "cursorRight"],
} as const;

function anchorCaretInView(
	codeEditor: editor.IStandaloneCodeEditor,
	direction: ReadingDirection,
): void {
	const caret = codeEditor.getPosition();
	const model = codeEditor.getModel();
	if (!caret || !model) return;
	const anchor = readingAnchor(caret, codeEditor.getVisibleRanges(), direction, (line) =>
		model.getLineMaxColumn(line),
	);
	if (!anchor) return;
	codeEditor.setPosition(anchor);
	codeEditor.trigger("keyboard", "cursorMove", { to: "wrappedLineStart" });
}

function pageCode(codeEditor: editor.IStandaloneCodeEditor, direction: ReadingDirection): void {
	const { width, height } = codeEditor.getLayoutInfo();
	const { top } = readingScrollTarget(
		{ kind: "page", direction },
		{
			scrollTop: codeEditor.getScrollTop(),
			scrollLeft: codeEditor.getScrollLeft(),
			clientHeight: height,
			clientWidth: width,
			scrollHeight: codeEditor.getScrollHeight(),
			scrollWidth: codeEditor.getScrollWidth(),
		},
	);
	codeEditor.setScrollTop(top, monaco.editor.ScrollType.Immediate);
	anchorCaretInView(codeEditor, 1);
	codeEditor.setScrollTop(top, monaco.editor.ScrollType.Immediate);
}

export function readCode(codeEditor: editor.IStandaloneCodeEditor, command: ReadingCommand): void {
	const forward = command.direction > 0 ? 1 : 0;
	if (command.kind === "page") {
		pageCode(codeEditor, command.direction);
		return;
	}
	if (command.kind !== "line") {
		codeEditor.trigger("keyboard", READING_ACTIONS[command.kind][forward], null);
		return;
	}
	const lineHeight = codeEditor.getOption(monaco.editor.EditorOption.lineHeight);
	const scrollTop = codeEditor.getScrollTop();
	anchorCaretInView(codeEditor, command.direction);
	codeEditor.trigger("keyboard", forward ? "cursorDown" : "cursorUp", null);
	codeEditor.setScrollTop(
		scrollTop + command.direction * lineHeight,
		monaco.editor.ScrollType.Immediate,
	);
}

export function disposeFileEditor(codeEditor: editor.IStandaloneCodeEditor): void {
	const model = codeEditor.getModel();
	codeEditor.dispose();
	model?.dispose();
}

function currentTheme(code: ResourceCodeHost) {
	const root = document.documentElement;
	const styles = getComputedStyle(root);
	const light = styles.colorScheme.split(/\s+/).includes("light");
	const base: editor.BuiltinTheme =
		root.dataset.themeContrast === "high"
			? light
				? "hc-light"
				: "hc-black"
			: light
				? "vs"
				: "vs-dark";
	return {
		base,
		data: code.editorTheme((name) => styles.getPropertyValue(name).trim()),
	};
}

function defineTheme({ base, data }: ReturnType<typeof currentTheme>): void {
	monaco.editor.defineTheme(EDITOR_THEME, { base, inherit: true, ...data });
	monaco.editor.setTheme(EDITOR_THEME);
}

type EditorTokens = ReturnType<typeof createPierreTokens>;

let ready = false;
const missingProviders = new Set<string>();

function registerTokenProvider(id: string, tokens: EditorTokens): void {
	monaco.languages.registerTokensProviderFactory(id, {
		create: async () => {
			if (await tokens.ready(id)) return tokens.provider(id);
			missingProviders.add(id);
			return null;
		},
	});
}

async function recoverProvider(id: string, tokens: EditorTokens) {
	if (!missingProviders.has(id) || !(await tokens.ready(id))) return;
	missingProviders.delete(id);
	monaco.languages.setTokensProvider(id, tokens.provider(id));
}

function watchModels(tokens: EditorTokens): void {
	monaco.editor.onDidCreateModel((model) => {
		if (model.uri.scheme === LANGUAGE_PROBE_SCHEME) return;
		tokens.track(model);
		void recoverProvider(model.getLanguageId(), tokens);
	});
}

const LSP_COMPLETION_LANGUAGES = [
	"rust",
	"java",
	"kotlin",
	"scala",
	"csharp",
	"python",
	"typescript",
	"tsx",
	"javascript",
	"jsx",
	"html",
	"css",
	"scss",
	"less",
	"json",
	"jsonc",
	"go",
	"cpp",
	"c",
	"php",
	"blade",
	"vue",
	"svelte",
	"astro",
	"sql",
	"yaml",
	"toml",
	"xml",
	"gradle",
	"ruby",
	"swift",
	"dart",
	"lua",
	"shellscript",
	"elixir",
	"zig",
	"graphql",
	"prisma",
] as const;

const DIAGNOSTICS_OWNER = "thinkrail-lsp";

function toMarkerSeverity(severity: EditorDiagnostic["severity"]): monaco.MarkerSeverity {
	switch (severity) {
		case "error":
			return monaco.MarkerSeverity.Error;
		case "warning":
			return monaco.MarkerSeverity.Warning;
		case "info":
			return monaco.MarkerSeverity.Info;
		case "hint":
			return monaco.MarkerSeverity.Hint;
	}
}

export function applyModelDiagnostics(
	model: editor.ITextModel,
	diagnostics: readonly EditorDiagnostic[],
): void {
	if (model.isDisposed()) return;
	monaco.editor.setModelMarkers(
		model,
		DIAGNOSTICS_OWNER,
		diagnostics.map((d) => {
			const startLineNumber = Math.max(1, d.startLine);
			const startColumn = Math.max(1, d.startColumn);
			const endLineNumber = Math.max(startLineNumber, d.endLine);
			const endColumn =
				endLineNumber === startLineNumber
					? Math.max(startColumn + 1, d.endColumn)
					: Math.max(1, d.endColumn);
			return {
				startLineNumber,
				startColumn,
				endLineNumber,
				endColumn,
				message: d.message,
				severity: toMarkerSeverity(d.severity),
				...(d.source ? { source: d.source } : {}),
				...(d.code ? { code: d.code } : {}),
			};
		}),
	);
}

function toMonacoKind(lspKind?: number): monaco.languages.CompletionItemKind {
	const K = monaco.languages.CompletionItemKind;
	switch (lspKind) {
		case 2:
			return K.Method;
		case 3:
			return K.Function;
		case 4:
			return K.Constructor;
		case 5:
			return K.Field;
		case 6:
			return K.Variable;
		case 7:
			return K.Class;
		case 8:
			return K.Interface;
		case 9:
			return K.Module;
		case 10:
			return K.Property;
		case 11:
			return K.Unit;
		case 12:
			return K.Value;
		case 13:
			return K.Enum;
		case 14:
			return K.Keyword;
		case 15:
			return K.Snippet;
		case 16:
			return K.Color;
		case 17:
			return K.File;
		case 18:
			return K.Reference;
		case 19:
			return K.Folder;
		case 20:
			return K.EnumMember;
		case 21:
			return K.Constant;
		case 22:
			return K.Struct;
		case 23:
			return K.Event;
		case 24:
			return K.Operator;
		case 25:
			return K.TypeParameter;
		default:
			return K.Text;
	}
}

function registerCodeCompletion(code: ResourceCodeHost): void {
	if (!code.completeCode) return;
	const completeCode = code.completeCode;
	const ids = new Set<string>([
		...LSP_COMPLETION_LANGUAGES,
		...monaco.languages.getLanguages().map((language) => language.id),
	]);
	for (const id of ids) {
		monaco.languages.registerCompletionItemProvider(id, {
			triggerCharacters: [".", ":", ">", "/", '"', "'", "@", "<", "$", "-"],
			async provideCompletionItems(model, position, context, token) {
				const target = modelTargets.get(model.uri.toString());
				if (!target) return { suggestions: [] };
				const word = model.getWordUntilPosition(position);
				const baseRange = {
					startLineNumber: position.lineNumber,
					endLineNumber: position.lineNumber,
					startColumn: word.startColumn,
					endColumn: word.endColumn,
				};
				const charBeforeWord =
					word.startColumn > 1
						? model.getValueInRange({
								startLineNumber: position.lineNumber,
								endLineNumber: position.lineNumber,
								startColumn: word.startColumn - 1,
								endColumn: word.startColumn,
							})
						: "";
				let items: EditorCompletionItem[] = [];
				try {
					items = await completeCode({
						workspaceId: target.workspaceId,
						path: target.path,
						text: model.getValue(),
						line: position.lineNumber - 1,
						character: position.column - 1,
						...(context.triggerCharacter ? { triggerCharacter: context.triggerCharacter } : {}),
					});
				} catch {
					return { suggestions: [] };
				}
				if (token.isCancellationRequested) return { suggestions: [] };
				return {
					incomplete: items.length >= 40,
					suggestions: items.map((item) => {
						const insertText = item.insertText ?? item.label;
						const range =
							charBeforeWord === "@" && insertText.startsWith("@")
								? { ...baseRange, startColumn: baseRange.startColumn - 1 }
								: baseRange;
						return {
							label: item.label,
							kind: toMonacoKind(item.kind),
							insertText,
							...(item.isSnippet
								? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet }
								: {}),
							...(item.detail ? { detail: item.detail } : {}),
							...(item.documentation
								? {
										documentation: item.documentation.includes("```")
											? { value: item.documentation }
											: item.documentation,
									}
								: {}),
							...(item.sortText ? { sortText: item.sortText } : {}),
							...(item.filterText ? { filterText: item.filterText } : {}),
							range,
						};
					}),
				};
			},
		});
		monaco.languages.registerInlineCompletionsProvider(id, {
			provideInlineCompletions(model, position) {
				if (!modelTargets.has(model.uri.toString())) return { items: [] };
				const suffix = computeLocalInlineCompletion(
					model.getLinesContent(),
					position.lineNumber - 1,
					position.column - 1,
				);
				if (!suffix) return { items: [] };
				return {
					items: [
						{
							insertText: suffix,
							range: new monaco.Range(
								position.lineNumber,
								position.column,
								position.lineNumber,
								position.column,
							),
						},
					],
				};
			},
			disposeInlineCompletions() {},
		});
	}
}

export function ensureMonaco(host: ResourceHost): void {
	if (ready) return;
	const code = host.code;
	const tokens = createPierreTokens();
	const languages = editorLanguages(code.languages);
	registerLanguages(languages);
	for (const { id } of languages) registerTokenProvider(id, tokens);
	disableBuiltinNavigation(code);
	registerCodeCompletion(code);
	registerCodeNavigationHost(host);
	watchModels(tokens);
	defineTheme(currentTheme(code));
	ready = true;
	onThemeSwap(() => defineTheme(currentTheme(code)));
}

function disableBuiltinNavigation(code: ResourceCodeHost): void {
	if (!code.definition || !code.references) return;
	for (const defaults of [typescriptDefaults, javascriptDefaults]) {
		defaults.setModeConfiguration({
			...defaults.modeConfiguration,
			definitions: false,
			references: false,
		});
	}
}

const NAVIGATION_SCHEME = "thinkrail-nav";
const MAX_NAVIGATION_MODELS = 12;
const navigationTargets = new Map<string, { workspaceId: string; path: string }>();
const navigationModels = new Map<string, editor.ITextModel>();

function navigationUri(workspaceId: string, path: string) {
	return monaco.Uri.from({
		scheme: NAVIGATION_SCHEME,
		authority: workspaceId.replace(/[^\w.-]/g, "_"),
		path: `/${path}`,
	});
}

function targetOfUri(uri: monaco.Uri) {
	if (uri.scheme === NAVIGATION_SCHEME) {
		return navigationTargets.get(uri.toString());
	}
	const registered = modelTargets.get(uri.toString());
	if (registered) return registered;
	return undefined;
}

async function ensureNavigationModel(
	host: ResourceHost,
	workspaceId: string,
	path: string,
): Promise<editor.ITextModel | null> {
	const uri = navigationUri(workspaceId, path);
	const existing = navigationModels.get(uri.toString());
	if (existing && !existing.isDisposed()) return existing;
	try {
		const file = await host.readFile(workspaceId, path);
		const model = monaco.editor.createModel(file.content, languageForPath(path), uri);
		navigationModels.set(uri.toString(), model);
		navigationTargets.set(uri.toString(), { workspaceId, path });
		model.onWillDispose(() => {
			navigationModels.delete(uri.toString());
			navigationTargets.delete(uri.toString());
		});
		if (navigationModels.size > MAX_NAVIGATION_MODELS) {
			for (const candidate of navigationModels.values()) {
				if (navigationModels.size <= MAX_NAVIGATION_MODELS) break;
				if (candidate === model || candidate.isDisposed()) continue;
				const attached = monaco.editor
					.getEditors()
					.some((instance) => instance.getModel() === candidate);
				if (attached) continue;
				candidate.dispose();
			}
		}
		return model;
	} catch {
		return null;
	}
}

function registerCodeNavigationHost(host: ResourceHost): void {
	const code = host.code;
	if (!code.definition && !code.references && !code.implementations && !code.hover && !code.links) {
		return;
	}
	const deps = {
		targetOf: (model: editor.ITextModel) => targetOfUri(model.uri),
		targetOfUri,
		ensureModel: (workspaceId: string, path: string) =>
			ensureNavigationModel(host, workspaceId, path),
		openLocation: ({
			workspaceId,
			path,
			line,
			column,
		}: {
			workspaceId: string;
			path: string;
			line?: number;
			column?: number;
		}) => {
			host.openFile(workspaceId, path, {
				keep: true,
				...(line !== undefined ? { line } : {}),
				...(column !== undefined ? { column } : {}),
			});
		},
	};
	registerCodeNavigationOpener(deps);
	registerCodeNavigation(code, deps);
}
