import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { EditorDiagnostic } from "@thinkrail/contracts";
import Parser from "web-tree-sitter";

const MAX_DIAGNOSTICS = 50;
const require = createRequire(import.meta.url);

const WASM_BY_LANGUAGE: Record<string, string> = {
	typescript: "tree-sitter-typescript.wasm",
	typescriptreact: "tree-sitter-tsx.wasm",
	javascript: "tree-sitter-javascript.wasm",
	javascriptreact: "tree-sitter-javascript.wasm",
	python: "tree-sitter-python.wasm",
	kotlin: "tree-sitter-kotlin.wasm",
	gradle: "tree-sitter-kotlin.wasm",
	java: "tree-sitter-java.wasm",
	php: "tree-sitter-php.wasm",
	go: "tree-sitter-go.wasm",
	rust: "tree-sitter-rust.wasm",
	c: "tree-sitter-c.wasm",
	cpp: "tree-sitter-cpp.wasm",
	csharp: "tree-sitter-c_sharp.wasm",
	html: "tree-sitter-html.wasm",
	css: "tree-sitter-css.wasm",
	scss: "tree-sitter-css.wasm",
	less: "tree-sitter-css.wasm",
	json: "tree-sitter-json.wasm",
	ruby: "tree-sitter-ruby.wasm",
	swift: "tree-sitter-swift.wasm",
	yaml: "tree-sitter-yaml.wasm",
	vue: "tree-sitter-vue.wasm",
};

export const TREE_SITTER_WASM_FILES: readonly string[] = [
	...new Set(Object.values(WASM_BY_LANGUAGE)),
];

let initPromise: Promise<void> | null = null;
const languageCache = new Map<string, Parser.Language>();

function resolveWasmPath(fileName: string, fallbackSpecifier: string): string {
	const bundledDir = process.env.THINKRAIL_TREE_SITTER_DIR;
	if (bundledDir) {
		const candidate = join(bundledDir, fileName);
		if (existsSync(candidate)) return candidate;
	}
	return require.resolve(fallbackSpecifier);
}

async function ensureInit(): Promise<void> {
	if (!initPromise) {
		const coreWasmPath = resolveWasmPath("tree-sitter.wasm", "web-tree-sitter/tree-sitter.wasm");
		initPromise = Parser.init({
			locateFile: () => coreWasmPath,
		}).catch((error) => {
			initPromise = null;
			throw error;
		});
	}
	await initPromise;
}

async function loadLanguage(languageId: string): Promise<Parser.Language | null> {
	const wasmFile = WASM_BY_LANGUAGE[languageId];
	if (!wasmFile) return null;
	const cached = languageCache.get(wasmFile);
	if (cached) return cached;
	try {
		await ensureInit();
		const wasmPath = resolveWasmPath(wasmFile, `tree-sitter-wasms/out/${wasmFile}`);
		const lang = await Parser.Language.load(wasmPath);
		languageCache.set(wasmFile, lang);
		return lang;
	} catch {
		return null;
	}
}

function snippetOf(text: string): string {
	const compact = text.replace(/\s+/g, " ").trim();
	if (!compact) return "";
	return compact.length > 36 ? `${compact.slice(0, 36)}…` : compact;
}

function collectAstErrors(root: Parser.SyntaxNode): EditorDiagnostic[] {
	const diagnostics: EditorDiagnostic[] = [];
	const stack: Parser.SyntaxNode[] = [root];

	while (stack.length > 0 && diagnostics.length < MAX_DIAGNOSTICS) {
		const node = stack.pop();
		if (!node) continue;

		if (node.type === "ERROR" || node.isMissing) {
			const startLine = node.startPosition.row + 1;
			const startColumn = node.startPosition.column + 1;
			const endLine = Math.max(startLine, node.endPosition.row + 1);
			const endColumn = Math.max(
				startLine === endLine ? startColumn + 1 : 1,
				node.endPosition.column + 1,
			);
			const snippet = snippetOf(node.text);
			const message = node.isMissing
				? `Missing ${node.type}`
				: snippet
					? `Syntax error near '${snippet}'`
					: "Syntax error";
			diagnostics.push({
				startLine,
				startColumn,
				endLine,
				endColumn,
				message,
				severity: "error",
				source: "tree-sitter",
			});
			continue;
		}

		if (!node.hasError) continue;
		const children = node.children;
		for (let i = children.length - 1; i >= 0; i--) {
			const child = children[i];
			if (child && (child.hasError || child.isMissing || child.type === "ERROR")) {
				stack.push(child);
			}
		}
	}

	return diagnostics;
}

export async function treeSitterDiagnostics(
	languageId: string,
	text: string,
): Promise<EditorDiagnostic[] | null> {
	const lang = await loadLanguage(languageId);
	if (!lang) return null;

	const parser = new Parser();
	try {
		parser.setLanguage(lang);
		const tree = parser.parse(text);
		if (!tree) return [];
		try {
			if (!tree.rootNode.hasError) return [];
			return collectAstErrors(tree.rootNode);
		} finally {
			tree.delete();
		}
	} finally {
		parser.delete();
	}
}
