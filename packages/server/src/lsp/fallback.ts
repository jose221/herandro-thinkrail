import type { EditorCompletionItem } from "@thinkrail/contracts";
import {
	ensureWorkspaceIndexed,
	findIndexedReturnType,
	getCodeIndexStatus,
	hasIndexedType,
	queryIndexedSymbols,
	queryIndexedTypeMembers,
} from "./codeIndexer";
import {
	cleanTypeName,
	collectObservedMembers,
	collectWorkspaceSymbols,
	extractFileDeclarations,
	type FunctionDecl,
	findMethodReturnType,
	LSP_KIND,
	languageFamilyOf,
	loadWorkspaceTypeCache,
	readWorkspaceLibraries,
	resolveTypeDecls,
	resolveTypeMembers,
	type TypeDecl,
	type TypeMember,
	unwrapCollectionElementType,
	unwrapDictionaryValueType,
} from "./workspaceTypes";

const KIND = LSP_KIND;
const MAX_RESULTS = 80;

const LANGUAGE_DEFAULTS: Record<
	string,
	readonly { label: string; kind: number; detail?: string }[]
> = {
	rust: [
		{ label: "fn", kind: KIND.Keyword, detail: "Rust function" },
		{ label: "pub", kind: KIND.Keyword },
		{ label: "struct", kind: KIND.Keyword },
		{ label: "enum", kind: KIND.Keyword },
		{ label: "impl", kind: KIND.Keyword },
		{ label: "trait", kind: KIND.Keyword },
		{ label: "match", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "let mut", kind: KIND.Snippet, detail: "Mutable binding" },
		{ label: "println!", kind: KIND.Function, detail: "std::println!" },
		{ label: "format!", kind: KIND.Function, detail: "std::format!" },
		{ label: "vec!", kind: KIND.Function, detail: "std::vec!" },
		{ label: "Result", kind: KIND.Struct, detail: "std::result::Result<T, E>" },
		{ label: "Option", kind: KIND.Struct, detail: "std::option::Option<T>" },
		{ label: "Vec", kind: KIND.Struct, detail: "std::vec::Vec<T>" },
		{ label: "String", kind: KIND.Struct, detail: "std::string::String" },
		{ label: "HashMap", kind: KIND.Struct, detail: "std::collections::HashMap<K, V>" },
		{ label: "Arc", kind: KIND.Struct, detail: "std::sync::Arc<T>" },
		{ label: "Mutex", kind: KIND.Struct, detail: "std::sync::Mutex<T>" },
		{ label: "tokio::spawn", kind: KIND.Function, detail: "Tokio async task" },
		{ label: "axum::Router", kind: KIND.Struct, detail: "Axum web router" },
		{ label: "axum::Json", kind: KIND.Struct, detail: "Axum JSON extractor" },
		{ label: "serde::Serialize", kind: KIND.Interface, detail: "Serde derive" },
		{ label: "serde::Deserialize", kind: KIND.Interface, detail: "Serde derive" },
		{ label: "loco_rs::prelude", kind: KIND.Module, detail: "Loco (Laravel-style Rust)" },
	],
	python: [
		{ label: "def", kind: KIND.Keyword },
		{ label: "async def", kind: KIND.Snippet },
		{ label: "class", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "from", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "print", kind: KIND.Function, detail: "builtins.print" },
		{ label: "len", kind: KIND.Function, detail: "builtins.len" },
		{ label: "isinstance", kind: KIND.Function, detail: "builtins.isinstance" },
		{ label: "enumerate", kind: KIND.Function, detail: "builtins.enumerate" },
		{ label: "dataclass", kind: KIND.Function, detail: "dataclasses.dataclass" },
		{ label: "Optional", kind: KIND.Interface, detail: "typing.Optional" },
		{ label: "Dict", kind: KIND.Interface, detail: "typing.Dict" },
		{ label: "List", kind: KIND.Interface, detail: "typing.List" },
		{ label: "Path", kind: KIND.Class, detail: "pathlib.Path" },
		{ label: "FastAPI", kind: KIND.Class, detail: "fastapi.FastAPI" },
		{ label: "APIRouter", kind: KIND.Class, detail: "fastapi.APIRouter" },
		{ label: "Depends", kind: KIND.Function, detail: "fastapi.Depends" },
		{ label: "HTTPException", kind: KIND.Class, detail: "fastapi.HTTPException" },
		{ label: "BaseModel", kind: KIND.Class, detail: "pydantic.BaseModel" },
		{ label: "Flask", kind: KIND.Class, detail: "flask.Flask" },
		{ label: "jsonify", kind: KIND.Function, detail: "flask.jsonify" },
		{ label: "models.Model", kind: KIND.Class, detail: "django.db.models.Model" },
		{ label: "JsonResponse", kind: KIND.Class, detail: "django.http.JsonResponse" },
	],
	kotlin: [
		{ label: "fun", kind: KIND.Keyword, detail: "Kotlin function" },
		{ label: "suspend fun", kind: KIND.Snippet, detail: "Coroutine suspend function" },
		{ label: "val", kind: KIND.Keyword },
		{ label: "var", kind: KIND.Keyword },
		{ label: "data class", kind: KIND.Keyword },
		{ label: "sealed class", kind: KIND.Keyword },
		{ label: "object", kind: KIND.Keyword },
		{ label: "companion object", kind: KIND.Snippet },
		{ label: "when", kind: KIND.Keyword },
		{ label: "println", kind: KIND.Function, detail: "kotlin.io.println" },
		{ label: "listOf", kind: KIND.Function, detail: "kotlin.collections.listOf" },
		{ label: "mutableListOf", kind: KIND.Function, detail: "kotlin.collections.mutableListOf" },
		{ label: "mapOf", kind: KIND.Function, detail: "kotlin.collections.mapOf" },
		{ label: "Flow", kind: KIND.Interface, detail: "kotlinx.coroutines.flow.Flow" },
		{ label: "StateFlow", kind: KIND.Interface, detail: "kotlinx.coroutines.flow.StateFlow" },
		{ label: "@RestController", kind: KIND.Interface, detail: "Spring Boot REST controller" },
		{ label: "@GetMapping", kind: KIND.Interface, detail: "Spring Boot GET mapping" },
		{ label: "@PostMapping", kind: KIND.Interface, detail: "Spring Boot POST mapping" },
	],
	java: [
		{ label: "public", kind: KIND.Keyword },
		{ label: "private", kind: KIND.Keyword },
		{ label: "class", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "record", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "System.out.println", kind: KIND.Method, detail: "java.io.PrintStream" },
		{ label: "List", kind: KIND.Interface, detail: "java.util.List" },
		{ label: "ArrayList", kind: KIND.Class, detail: "java.util.ArrayList" },
		{ label: "Map", kind: KIND.Interface, detail: "java.util.Map" },
		{ label: "HashMap", kind: KIND.Class, detail: "java.util.HashMap" },
		{ label: "Optional", kind: KIND.Class, detail: "java.util.Optional" },
		{
			label: "CompletableFuture",
			kind: KIND.Class,
			detail: "java.util.concurrent.CompletableFuture",
		},
		{ label: "Override", kind: KIND.Interface, detail: "@Override" },
		{ label: "@SpringBootApplication", kind: KIND.Interface, detail: "Spring Boot entry" },
		{ label: "@RestController", kind: KIND.Interface, detail: "Spring Web REST controller" },
		{ label: "@Service", kind: KIND.Interface, detail: "Spring Service bean" },
		{ label: "@Repository", kind: KIND.Interface, detail: "Spring Data repository" },
		{ label: "@Autowired", kind: KIND.Interface, detail: "Spring DI" },
		{
			label: "ResponseEntity",
			kind: KIND.Class,
			detail: "org.springframework.http.ResponseEntity",
		},
	],
	php: [
		{ label: "function", kind: KIND.Keyword },
		{ label: "public function", kind: KIND.Snippet },
		{ label: "namespace", kind: KIND.Keyword },
		{ label: "use", kind: KIND.Keyword },
		{ label: "class", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "Route::get", kind: KIND.Method, detail: "Laravel Router" },
		{ label: "Route::post", kind: KIND.Method, detail: "Laravel Router" },
		{ label: "Eloquent\\Model", kind: KIND.Class, detail: "Laravel Eloquent Model" },
		{ label: "Request", kind: KIND.Class, detail: "Illuminate\\Http\\Request" },
		{ label: "response()->json", kind: KIND.Function, detail: "Laravel JSON response" },
		{ label: "Schema::create", kind: KIND.Method, detail: "Laravel Migration" },
		{ label: "Artisan::command", kind: KIND.Method, detail: "Laravel Console" },
		{ label: "collect", kind: KIND.Function, detail: "Laravel Collection helper" },
		{ label: "dd", kind: KIND.Function, detail: "Dump and die" },
	],
	blade: [
		{ label: "@extends", kind: KIND.Keyword, detail: "Blade layout inheritance" },
		{ label: "@section", kind: KIND.Keyword, detail: "Blade section" },
		{ label: "@endsection", kind: KIND.Keyword },
		{ label: "@yield", kind: KIND.Keyword, detail: "Blade yield" },
		{ label: "@if", kind: KIND.Keyword },
		{ label: "@foreach", kind: KIND.Keyword },
		{ label: "@csrf", kind: KIND.Keyword, detail: "Laravel CSRF token field" },
		{ label: "@vite", kind: KIND.Keyword, detail: "Laravel Vite asset directive" },
		{ label: "@include", kind: KIND.Keyword },
	],
	csharp: [
		{ label: "namespace", kind: KIND.Keyword },
		{ label: "public", kind: KIND.Keyword },
		{ label: "private", kind: KIND.Keyword },
		{ label: "internal", kind: KIND.Keyword },
		{ label: "class", kind: KIND.Keyword },
		{ label: "record", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "using", kind: KIND.Keyword },
		{ label: "foreach", kind: KIND.Keyword },
		{ label: "Console.WriteLine", kind: KIND.Method, detail: "System.Console" },
		{ label: "Task", kind: KIND.Class, detail: "System.Threading.Tasks.Task" },
		{ label: "List", kind: KIND.Class, detail: "System.Collections.Generic.List<T>" },
		{
			label: "Dictionary",
			kind: KIND.Class,
			detail: "System.Collections.Generic.Dictionary<K, V>",
		},
		{
			label: "IEnumerable",
			kind: KIND.Interface,
			detail: "System.Collections.Generic.IEnumerable<T>",
		},
		{ label: "CancellationToken", kind: KIND.Struct, detail: "System.Threading.CancellationToken" },
	],
	go: [
		{ label: "func", kind: KIND.Keyword },
		{ label: "type", kind: KIND.Keyword },
		{ label: "struct", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "defer", kind: KIND.Keyword },
		{ label: "context.Context", kind: KIND.Interface, detail: "context" },
		{ label: "fmt.Println", kind: KIND.Function, detail: "fmt" },
		{ label: "fmt.Errorf", kind: KIND.Function, detail: "fmt" },
		{ label: "errors.New", kind: KIND.Function, detail: "errors" },
		{ label: "http.HandlerFunc", kind: KIND.Interface, detail: "net/http" },
		{ label: "gin.Context", kind: KIND.Struct, detail: "github.com/gin-gonic/gin" },
		{ label: "fiber.Ctx", kind: KIND.Struct, detail: "github.com/gofiber/fiber/v2" },
		{ label: "echo.Context", kind: KIND.Interface, detail: "github.com/labstack/echo/v4" },
		{ label: "facades.Route", kind: KIND.Module, detail: "Goravel (Laravel-style Go)" },
	],
	typescript: [
		{ label: "export", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "type", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "Promise", kind: KIND.Class, detail: "ES2022" },
		{ label: "Record", kind: KIND.Interface, detail: "TypeScript utility" },
		{ label: "Partial", kind: KIND.Interface, detail: "TypeScript utility" },
		{ label: "@Component", kind: KIND.Interface, detail: "@angular/core" },
		{ label: "@Injectable", kind: KIND.Interface, detail: "@angular/core" },
		{ label: "signal", kind: KIND.Function, detail: "@angular/core" },
		{ label: "computed", kind: KIND.Function, detail: "@angular/core" },
		{ label: "effect", kind: KIND.Function, detail: "@angular/core" },
		{ label: "inject", kind: KIND.Function, detail: "@angular/core" },
		{ label: "process.env", kind: KIND.Property, detail: "Node.js" },
	],
	javascript: [
		{ label: "export", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "Promise", kind: KIND.Class, detail: "ES2022" },
		{ label: "console.log", kind: KIND.Method, detail: "Console" },
		{ label: "process.env", kind: KIND.Property, detail: "Node.js" },
	],
	html: [
		{ label: "div", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "section", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "main", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "header", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "footer", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "nav", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "button", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "input", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "form", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "script", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "link", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "*ngIf", kind: KIND.Property, detail: "Angular structural directive" },
		{ label: "*ngFor", kind: KIND.Property, detail: "Angular structural directive" },
		{ label: "@if", kind: KIND.Keyword, detail: "Angular control flow" },
		{ label: "@for", kind: KIND.Keyword, detail: "Angular control flow" },
	],
	css: [
		{ label: "display", kind: KIND.Property, detail: "CSS property" },
		{ label: "flex-direction", kind: KIND.Property, detail: "CSS property" },
		{ label: "grid-template-columns", kind: KIND.Property, detail: "CSS property" },
		{ label: "align-items", kind: KIND.Property, detail: "CSS property" },
		{ label: "justify-content", kind: KIND.Property, detail: "CSS property" },
		{ label: "gap", kind: KIND.Property, detail: "CSS property" },
		{ label: "border-radius", kind: KIND.Property, detail: "CSS property" },
		{ label: "background-color", kind: KIND.Property, detail: "CSS property" },
	],
	sql: [
		{ label: "SELECT", kind: KIND.Keyword },
		{ label: "FROM", kind: KIND.Keyword },
		{ label: "WHERE", kind: KIND.Keyword },
		{ label: "JOIN", kind: KIND.Keyword },
		{ label: "INSERT INTO", kind: KIND.Keyword },
		{ label: "UPDATE", kind: KIND.Keyword },
		{ label: "CREATE TABLE", kind: KIND.Keyword },
	],
};

LANGUAGE_DEFAULTS.typescriptreact = LANGUAGE_DEFAULTS.typescript ?? [];
LANGUAGE_DEFAULTS.javascriptreact = LANGUAGE_DEFAULTS.javascript ?? [];
LANGUAGE_DEFAULTS.scss = LANGUAGE_DEFAULTS.css ?? [];
LANGUAGE_DEFAULTS.less = LANGUAGE_DEFAULTS.css ?? [];

type CompletionMode = "member" | "attribute" | "import" | "identifier";

export interface ChainStep {
	name: string;
	isCall: boolean;
}

export interface CompletionContext {
	mode: CompletionMode;
	prefix: string;
	separator?: string;
	receiverRaw?: string;
	receiverChain: string[];
	receiverSteps?: ChainStep[] | undefined;
	newType?: string;
}

export interface LocalBinding {
	name: string;
	kind: "param" | "variable" | "field" | "property";
	typeName?: string | undefined;
	rawType?: string | undefined;
	/** Deferred call expression to resolve return type against workspace cache. */
	callExpr?: { receiverChain: string[]; funcName: string } | undefined;
	/** Deferred collection expression to infer element type (foreach/for-in/range). */
	iterableChain?: string[] | undefined;
	/** Deferred dictionary TryGetValue out var expression. */
	dictValueChain?: string[] | undefined;
	/** Deferred simple copy/member assignment (e.g. var x = a.b?.FirstOrDefault();). */
	assignChain?: string[] | undefined;
	/** True when the assignment ends with a collection element extractor (e.g. FirstOrDefault/find/first). */
	assignUnwrapElement?: boolean | undefined;
	/** True when the assignment ends with a dictionary value extractor (e.g. GetValueOrDefault). */
	assignUnwrapValue?: boolean | undefined;
	line: number;
}

export interface ScopeSnapshot {
	enclosingType: TypeDecl | null;
	locals: Map<string, LocalBinding>;
}

const NOT_LOCAL_NAMES = new Set([
	"if",
	"else",
	"for",
	"foreach",
	"while",
	"switch",
	"case",
	"return",
	"throw",
	"new",
	"await",
	"async",
	"using",
	"try",
	"catch",
	"finally",
	"var",
	"let",
	"const",
	"val",
	"null",
	"nil",
	"true",
	"false",
	"this",
	"self",
	"super",
	"base",
	"out",
	"ref",
	"in",
	"get",
	"set",
]);

const ELEMENT_EXTRACTORS = new Set([
	"FirstOrDefault",
	"First",
	"LastOrDefault",
	"Last",
	"SingleOrDefault",
	"Single",
	"ElementAt",
	"ElementAtOrDefault",
	"find",
	"at",
	"pop",
	"shift",
	"first",
	"last",
	"next",
	"firstOrNull",
	"lastOrNull",
	"single",
	"singleOrNull",
	"get",
]);

const VALUE_EXTRACTORS = new Set(["GetValueOrDefault", "getOrDefault"]);

export function splitChainWithCalls(expr: string): { name: string; isCall: boolean }[] {
	return expr
		.split(/(?:\?\.|\.|->|\?->|::)/)
		.map((raw) => raw.trim().replace(/^\$/, ""))
		.filter(Boolean)
		.map((seg) => {
			const callIdx = seg.indexOf("(");
			if (callIdx >= 0) {
				return { name: seg.slice(0, callIdx).trim(), isCall: true };
			}
			const bracketIdx = seg.indexOf("[");
			if (bracketIdx >= 0) {
				return { name: seg.slice(0, bracketIdx).trim(), isCall: false };
			}
			return { name: seg, isCall: false };
		})
		.filter((s) => s.name.length > 0);
}

export function splitChain(expr: string): string[] {
	return splitChainWithCalls(expr).map((s) => s.name);
}

export function parseCompletionContext(
	text: string,
	line: number,
	character: number,
): CompletionContext {
	const lines = text.split(/\r?\n/);
	const lineText = lines[line] ?? "";
	const before = lineText.slice(0, Math.max(0, character));

	// Inline instantiation: new PackageQuoteResponse().R
	const newMatch =
		/\bnew\s+(?:[A-Za-z_][\w.:\\]*\.)?([A-Za-z_]\w*)(?:<[^>]*>)?\s*\([^)]*\)\s*(\?\.|\.|->|\?->)\s*([A-Za-z0-9_]*)$/.exec(
			before,
		);
	if (newMatch?.[1] && newMatch[2]) {
		return {
			mode: "member",
			prefix: newMatch[3] ?? "",
			separator: newMatch[2],
			receiverRaw: newMatch[1],
			receiverChain: [],
			newType: newMatch[1],
		};
	}

	// Member access: response.R, this.service.find, $user->name, Route::get, tokio::, list.FirstOrDefault().
	const memberMatch =
		/((?:\$?[A-Za-z_][\w]*(?:\([^()]*\))?)(?:(?:\?\.|\.|->|\?->|::)\$?[A-Za-z_][\w]*(?:\([^()]*\))?)*)(\?\.|\.|->|\?->|::)([A-Za-z0-9_]*)$/.exec(
			before,
		);
	if (memberMatch?.[1] && memberMatch[2]) {
		const steps = splitChainWithCalls(memberMatch[1]);
		return {
			mode: "member",
			prefix: memberMatch[3] ?? "",
			separator: memberMatch[2],
			receiverRaw: memberMatch[1],
			receiverChain: steps.map((s) => s.name),
			receiverSteps: steps,
		};
	}

	// Attribute / decorator / directive: @Rest, @extends
	const attrMatch = /(@[A-Za-z0-9_]*)$/.exec(before);
	if (attrMatch?.[1]) {
		return {
			mode: "attribute",
			prefix: attrMatch[1],
			receiverChain: [],
		};
	}

	// Import / using / use / from lines
	if (/^\s*(?:import|using|from|use)\b/.test(before)) {
		const impPrefix = /([A-Za-z0-9_@./:-]*)$/.exec(before)?.[1] ?? "";
		return {
			mode: "import",
			prefix: impPrefix,
			receiverChain: [],
		};
	}

	// Bare identifier
	const wordMatch = /([A-Za-z0-9_$]*)$/.exec(before);
	return {
		mode: "identifier",
		prefix: wordMatch?.[1] ?? "",
		receiverChain: [],
	};
}

function splitParamsTopLevel(raw: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === "<" || ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ">" || ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
		else if (ch === "," && depth === 0) {
			out.push(raw.slice(start, i).trim());
			start = i + 1;
		}
	}
	const tail = raw.slice(start).trim();
	if (tail) out.push(tail);
	return out;
}

function parseParamBindings(
	paramsRaw: string,
	lineNo: number,
	locals: Map<string, LocalBinding>,
): void {
	for (const seg of splitParamsTopLevel(paramsRaw)) {
		const cleaned = seg
			.replace(/=.*$/, "")
			.replace(/^\s*(?:this|ref|out|in|params|readonly|final|mut|val|var)\s+/i, "")
			.replace(/^\s*\[[^\]]*\]\s*/, "")
			.trim();
		if (!cleaned || cleaned === "self" || cleaned === "&self" || cleaned === "&mut self") continue;

		// Colon style: name: Type (TS, Python, Kotlin, Rust, Swift)
		const colonMatch = /^\$?([A-Za-z_]\w*)\??\s*:\s*(.+)$/.exec(cleaned);
		if (colonMatch?.[1] && colonMatch[2]) {
			const name = colonMatch[1];
			if (NOT_LOCAL_NAMES.has(name)) continue;
			const rawType = colonMatch[2].trim();
			locals.set(name, {
				name,
				kind: "param",
				rawType,
				...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
				line: lineNo,
			});
			continue;
		}

		// C-style / Java / C# / PHP / Go: Type name (or Type $name)
		const cStyle = /^([A-Za-z_][\w.<>,?[\]*&\\]*(?:\s*<[^>]*>)?)\s+\$?([A-Za-z_]\w*)$/.exec(
			cleaned,
		);
		if (cStyle?.[1] && cStyle[2]) {
			const rawType = cStyle[1].trim();
			const name = cStyle[2];
			if (NOT_LOCAL_NAMES.has(name)) continue;
			// Go style is `name Type` when first token is lowercase and second starts uppercase/slice/star
			const looksLikeGo = /^[a-z]/.test(rawType) && (/^[*[\]]/.test(name) || /^[A-Z]/.test(name));
			if (!looksLikeGo) {
				locals.set(name, {
					name,
					kind: "param",
					rawType,
					...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
					line: lineNo,
				});
				continue;
			}
		}

		// Go style: name *Type / name []Type / name Type
		const goStyle = /^([A-Za-z_]\w*)\s+(\*?\[\]?\*?[A-Za-z_][\w.[\]*<>]*)$/.exec(cleaned);
		if (goStyle?.[1] && goStyle[2] && !NOT_LOCAL_NAMES.has(goStyle[1])) {
			const rawType = goStyle[2].trim();
			locals.set(goStyle[1], {
				name: goStyle[1],
				kind: "param",
				rawType,
				...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
				line: lineNo,
			});
			continue;
		}

		// Untyped param: $name or name
		const bare = /^\$?([A-Za-z_]\w*)$/.exec(cleaned);
		if (bare?.[1] && !NOT_LOCAL_NAMES.has(bare[1])) {
			locals.set(bare[1], { name: bare[1], kind: "param", line: lineNo });
		}
	}
}

function findEnclosingType(types: TypeDecl[], cursorLine1: number): TypeDecl | null {
	let best: TypeDecl | null = null;
	for (const t of types) {
		if (t.line <= cursorLine1) {
			if (!best || t.line >= best.line) best = t;
		}
	}
	return best;
}

function extractEnclosingMethodParams(
	lines: string[],
	cursorLine0: number,
	locals: Map<string, LocalBinding>,
): void {
	const limit = Math.max(0, cursorLine0 - 160);
	const sigRe =
		/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:public|private|protected|internal|static|final|abstract|sealed|virtual|override|async|extern|export|default|suspend|inline|operator)\s+)*(?:function|fn|fun|def|func(?:\s*\([^)]+\))?\s+|[A-Za-z_][\w.<>,?[\]\s]*?\s+)([A-Za-z_]\w*)(?:<[^>]*>)?\s*\(/;

	for (let i = cursorLine0; i >= limit; i--) {
		const line = lines[i] ?? "";
		const m = sigRe.exec(line);
		if (!m?.[1] || NOT_LOCAL_NAMES.has(m[1])) continue;
		// Accumulate multi-line signature until matching ')'
		const startCol = line.indexOf("(", m.index);
		if (startCol < 0) continue;
		let depth = 0;
		let buf = "";
		let closed = false;
		for (let j = i; j <= Math.min(lines.length - 1, i + 25); j++) {
			const seg = j === i ? (lines[j] ?? "").slice(startCol) : (lines[j] ?? "");
			for (let k = 0; k < seg.length; k++) {
				const ch = seg[k] ?? "";
				if (ch === "(") {
					depth++;
					if (depth === 1) continue;
				} else if (ch === ")") {
					depth--;
					if (depth === 0) {
						closed = true;
						break;
					}
				}
				if (depth >= 1) buf += ch;
			}
			if (closed) break;
			buf += " ";
		}
		if (closed) {
			parseParamBindings(buf, i + 1, locals);
			// Also handle Go receiver variable: func (s *OrderService) ...
			const goRecv = /^\s*func\s*\(\s*([A-Za-z_]\w*)\s+\*?([A-Za-z_]\w*)/.exec(line);
			if (goRecv?.[1] && goRecv[2]) {
				locals.set(goRecv[1], {
					name: goRecv[1],
					kind: "param",
					rawType: goRecv[2],
					typeName: goRecv[2],
					line: i + 1,
				});
			}
			break;
		}
	}
}

export function analyzeLocalScope(
	text: string,
	cursorLine0: number,
	activeTypes: TypeDecl[],
): ScopeSnapshot {
	const lines = text.split(/\r?\n/);
	const cursorLine1 = cursorLine0 + 1;
	const enclosingType = findEnclosingType(activeTypes, cursorLine1);
	const locals = new Map<string, LocalBinding>();

	// Enclosing method parameters (including multi-line signatures)
	extractEnclosingMethodParams(lines, cursorLine0, locals);

	// Scan lines up to cursor for local declarations & inferred types
	const startLine = Math.max(0, cursorLine0 - 250);
	for (let i = startLine; i <= Math.min(lines.length - 1, cursorLine0); i++) {
		const rawLine = lines[i] ?? "";
		const trimmed = rawLine.trim();
		if (
			!trimmed ||
			trimmed.startsWith("//") ||
			trimmed.startsWith("#") ||
			trimmed.startsWith("*")
		) {
			continue;
		}
		const lineNo = i + 1;

		// foreach (var room in hotel.Rooms) / foreach (Room room in ...)
		const foreachMatch =
			/\bforeach\s*\(\s*(?:var|([A-Za-z_][\w.<>,?[\]]*))\s+([A-Za-z_]\w*)\s+in\s+([^)]+)\)/.exec(
				trimmed,
			);
		if (foreachMatch?.[2] && foreachMatch[3]) {
			const explicitType = foreachMatch[1];
			const name = foreachMatch[2];
			const chain = splitChain(foreachMatch[3]);
			locals.set(name, {
				name,
				kind: "variable",
				...(explicitType
					? {
							rawType: explicitType,
							...(cleanTypeName(explicitType) ? { typeName: cleanTypeName(explicitType) } : {}),
						}
					: { iterableChain: chain }),
				line: lineNo,
			});
			continue;
		}

		// TryGetValue(..., out var existingRates)
		const tryGetMatch =
			/([A-Za-z_][\w.?>:-]*)\.TryGetValue\s*\([^,]+,\s*out\s+(?:var|([A-Za-z_][\w.<>,?[\]]*))\s+([A-Za-z_]\w*)\s*\)/.exec(
				trimmed,
			);
		if (tryGetMatch?.[1] && tryGetMatch[3]) {
			const explicitType = tryGetMatch[2];
			locals.set(tryGetMatch[3], {
				name: tryGetMatch[3],
				kind: "variable",
				...(explicitType
					? {
							rawType: explicitType,
							...(cleanTypeName(explicitType) ? { typeName: cleanTypeName(explicitType) } : {}),
						}
					: { dictValueChain: splitChain(tryGetMatch[1]) }),
				line: lineNo,
			});
		}

		// catch (HttpRequestException ex)
		const catchMatch = /\bcatch\s*\(\s*([A-Za-z_][\w.]*)\s+([A-Za-z_]\w*)\s*\)/.exec(trimmed);
		if (catchMatch?.[1] && catchMatch[2]) {
			locals.set(catchMatch[2], {
				name: catchMatch[2],
				kind: "variable",
				rawType: catchMatch[1],
				...(cleanTypeName(catchMatch[1]) ? { typeName: cleanTypeName(catchMatch[1]) } : {}),
				line: lineNo,
			});
			continue;
		}

		// Assignment with `new`: var x = new Foo(...), const x = new Foo(), $x = new Foo()
		const newAssign =
			/^(?:(?:using|const|let|var|val|final|mut|auto)\s+(?:mut\s+)?)?(?:([A-Za-z_][\w.<>,?[\]]*)\s+)?\$?([A-Za-z_]\w*)(?:\s*:\s*([^=]+))?\s*:?=\s*(?:await\s+)?(?:new\s+)?&?([A-Za-z_][\w.:\\<>]*)\s*(?:\(|\{)/.exec(
				trimmed,
			);
		if (newAssign?.[2] && newAssign[4] && !NOT_LOCAL_NAMES.has(newAssign[2])) {
			const explicit = newAssign[3] ?? newAssign[1];
			const rhsRaw = newAssign[4].trim();
			const hasNew = /\bnew\s+/.test(trimmed) || trimmed.includes(":= &") || /\{\s*$/.test(trimmed);
			const varName = newAssign[2];
			// Explicit type annotation wins
			const explicitType = explicit ? cleanTypeName(explicit) : undefined;
			if (explicit && explicitType) {
				locals.set(varName, {
					name: varName,
					kind: "variable",
					rawType: explicit.trim(),
					typeName: explicitType,
					line: lineNo,
				});
				continue;
			}
			// Direct constructor call (`new Type(...)`, `Type{...}`, `Type::new(...)`)
			if (hasNew || /^[A-Z]/.test(rhsRaw.split(/[.:]/).pop() ?? "")) {
				const rhsType = cleanTypeName(rhsRaw.replace(/::new$/, ""));
				if (rhsType) {
					locals.set(varName, {
						name: varName,
						kind: "variable",
						rawType: rhsRaw,
						typeName: rhsType,
						line: lineNo,
					});
					continue;
				}
			}
			// Otherwise defer return-type inference for method/function call!
			const callParts = splitChain(rhsRaw);
			const funcName = callParts.pop();
			if (funcName) {
				locals.set(varName, {
					name: varName,
					kind: "variable",
					callExpr: { receiverChain: callParts, funcName },
					line: lineNo,
				});
				continue;
			}
		}

		// Simple declaration with explicit colon type: let x: Foo, const x: Foo = ..., x: Foo = ...
		const colonDecl =
			/^(?:(?:const|let|var|val|final)\s+(?:mut\s+)?)?\$?([A-Za-z_]\w*)\s*:\s*([A-Za-z_][\w.<>,?[\]|&*\s]*?)(?:\s*=|;|$)/.exec(
				trimmed,
			);
		if (colonDecl?.[1] && colonDecl[2] && !NOT_LOCAL_NAMES.has(colonDecl[1])) {
			const rawType = colonDecl[2].trim();
			locals.set(colonDecl[1], {
				name: colonDecl[1],
				kind: "variable",
				rawType,
				...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
				line: lineNo,
			});
			continue;
		}

		// C-style local variable: List<Room> roomRates = ..., string token = ...
		const cLocal = /^([A-Za-z_][\w.<>,?[\]]*(?:\s*<[^>]*>)?)\s+([A-Za-z_]\w*)\s*(?:=|;)/.exec(
			trimmed,
		);
		if (
			cLocal?.[1] &&
			cLocal[2] &&
			!NOT_LOCAL_NAMES.has(cLocal[1]) &&
			!NOT_LOCAL_NAMES.has(cLocal[2]) &&
			cLocal[1] !== "return"
		) {
			const rawType = cLocal[1].trim();
			locals.set(cLocal[2], {
				name: cLocal[2],
				kind: "variable",
				rawType,
				...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
				line: lineNo,
			});
			continue;
		}

		// var x = a.b?.FirstOrDefault(); or var x = a.b; (member/call chain inference)
		const aliasMatch =
			/^(?:using|const|let|var|val|final|mut)?\s*\$?([A-Za-z_]\w*)\s*:?=\s*(?:await\s+)?(\$?[A-Za-z_]\w*(?:(?:\?\.|\.|->|\?->|::)[A-Za-z_]\w*(?:\([^)]*\))?)+)\s*;?$/.exec(
				trimmed,
			);
		if (aliasMatch?.[1] && aliasMatch[2] && !NOT_LOCAL_NAMES.has(aliasMatch[1])) {
			const steps = splitChainWithCalls(aliasMatch[2]);
			const last = steps.at(-1);
			if (last?.isCall && ELEMENT_EXTRACTORS.has(last.name) && steps.length >= 2) {
				locals.set(aliasMatch[1], {
					name: aliasMatch[1],
					kind: "variable",
					assignChain: steps.slice(0, -1).map((s) => s.name),
					assignUnwrapElement: true,
					line: lineNo,
				});
				continue;
			}
			if (last?.isCall && VALUE_EXTRACTORS.has(last.name) && steps.length >= 2) {
				locals.set(aliasMatch[1], {
					name: aliasMatch[1],
					kind: "variable",
					assignChain: steps.slice(0, -1).map((s) => s.name),
					assignUnwrapValue: true,
					line: lineNo,
				});
				continue;
			}
			if (!last?.isCall) {
				locals.set(aliasMatch[1], {
					name: aliasMatch[1],
					kind: "variable",
					assignChain: steps.map((s) => s.name),
					line: lineNo,
				});
				continue;
			}
		}

		// Generic fallback untyped var/const/let/val
		const bareDecl = /^(?:using|const|let|var|val|final|mut)\s+(?:mut\s+)?\$?([A-Za-z_]\w*)\b/.exec(
			trimmed,
		);
		if (bareDecl?.[1] && !NOT_LOCAL_NAMES.has(bareDecl[1]) && !locals.has(bareDecl[1])) {
			locals.set(bareDecl[1], {
				name: bareDecl[1],
				kind: "variable",
				line: lineNo,
			});
		}
	}

	return { enclosingType, locals };
}

export interface ResolvedType {
	typeName?: string;
	rawType?: string;
}

export function resolveBindingType(
	binding: LocalBinding,
	scope: ScopeSnapshot,
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>>,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	visiting: Set<string>,
): ResolvedType | null {
	if (binding.typeName || binding.rawType) {
		return {
			...(binding.typeName ? { typeName: binding.typeName } : {}),
			...(binding.rawType ? { rawType: binding.rawType } : {}),
		};
	}
	if (visiting.has(binding.name)) return null;
	visiting.add(binding.name);

	if (binding.callExpr) {
		let recvType: string | undefined;
		if (binding.callExpr.receiverChain.length > 0) {
			recvType = resolveChainType(
				binding.callExpr.receiverChain,
				scope,
				cache,
				activeSnapshot,
				visiting,
			)?.typeName;
		} else if (scope.enclosingType) {
			recvType = scope.enclosingType.name;
		}
		const ret = findMethodReturnType(cache, binding.callExpr.funcName, recvType, activeSnapshot);
		if (ret) return ret;
	}

	if (binding.iterableChain) {
		const target = resolveChainType(binding.iterableChain, scope, cache, activeSnapshot, visiting);
		const elem = unwrapCollectionElementType(target?.rawType ?? target?.typeName);
		if (elem) return { typeName: elem, rawType: elem };
	}

	if (binding.dictValueChain) {
		const target = resolveChainType(binding.dictValueChain, scope, cache, activeSnapshot, visiting);
		const valRaw = unwrapDictionaryValueType(target?.rawType);
		if (valRaw) {
			const valType = cleanTypeName(valRaw);
			return { rawType: valRaw, ...(valType ? { typeName: valType } : {}) };
		}
	}

	if (binding.assignChain) {
		const target = resolveChainType(binding.assignChain, scope, cache, activeSnapshot, visiting);
		if (!target) return null;
		if (binding.assignUnwrapElement) {
			const elem = unwrapCollectionElementType(target.rawType ?? target.typeName);
			return elem ? { typeName: elem, rawType: elem } : null;
		}
		if (binding.assignUnwrapValue) {
			const valRaw = unwrapDictionaryValueType(target.rawType);
			if (!valRaw) return null;
			const valType = cleanTypeName(valRaw);
			return { rawType: valRaw, ...(valType ? { typeName: valType } : {}) };
		}
		return target;
	}

	return null;
}

export function resolveStepUnwrap(current: ResolvedType, step: ChainStep): ResolvedType | null {
	if (!step.isCall) return null;
	if (ELEMENT_EXTRACTORS.has(step.name)) {
		const elem = unwrapCollectionElementType(current.rawType ?? current.typeName);
		return elem ? { typeName: elem, rawType: elem } : null;
	}
	if (VALUE_EXTRACTORS.has(step.name)) {
		const valRaw = unwrapDictionaryValueType(current.rawType);
		if (!valRaw) return null;
		const valType = cleanTypeName(valRaw);
		return { rawType: valRaw, ...(valType ? { typeName: valType } : {}) };
	}
	return null;
}

export function resolveChainType(
	chain: string[],
	scope: ScopeSnapshot,
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>>,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	visiting: Set<string>,
	steps?: ChainStep[],
): ResolvedType | null {
	if (chain.length === 0) return null;
	const head = chain[0];
	if (!head) return null;

	let current: ResolvedType | null = null;

	if (head === "this" || head === "self") {
		if (scope.enclosingType) {
			current = { typeName: scope.enclosingType.name, rawType: scope.enclosingType.name };
		}
	} else if (head === "super" || head === "base") {
		const parent = scope.enclosingType?.parents[0];
		if (parent) current = { typeName: parent, rawType: parent };
	} else {
		const local = scope.locals.get(head);
		if (local) {
			current = resolveBindingType(local, scope, cache, activeSnapshot, visiting);
		}
		if (!current && scope.enclosingType) {
			const selfMembers = resolveTypeMembers(cache, scope.enclosingType.name, activeSnapshot);
			const field = selfMembers.find((m) => m.name === head);
			if (field?.typeName || field?.rawType) {
				current = {
					...(field.typeName ? { typeName: field.typeName } : {}),
					...(field.rawType ? { rawType: field.rawType } : {}),
				};
			}
		}
		if (!current) {
			// Check if head is directly a Type / static class name
			const decls = resolveTypeDecls(cache, head, activeSnapshot);
			if (decls.length > 0) {
				current = { typeName: head, rawType: head };
			}
		}
	}

	if (!current?.typeName) return null;

	for (let i = 1; i < chain.length; i++) {
		const seg = chain[i];
		if (!seg || !current.typeName) return null;
		const step = steps?.[i];
		if (step) {
			const unwrapped = resolveStepUnwrap(current, step);
			if (unwrapped) {
				current = unwrapped;
				continue;
			}
		}
		const members = resolveTypeMembers(cache, current.typeName, activeSnapshot);
		const member = members.find((m) => m.name === seg);
		if (!member) return null;
		if (!member.typeName && !member.rawType) return null;
		current = {
			...(member.typeName ? { typeName: member.typeName } : {}),
			...(member.rawType ? { rawType: member.rawType } : {}),
		};
	}

	return current;
}

/**
 * Ranks a candidate label against a typed prefix:
 * 0 = exact prefix, 1 = case-insensitive prefix, 2 = camelCase/snake_case initials,
 * 3 = word boundary match, 4 = substring match, null = no match.
 */
export function matchScore(label: string, prefix: string): number | null {
	if (!prefix) return 0;
	if (label.startsWith(prefix)) return 0;
	const l = label.toLowerCase();
	const p = prefix.toLowerCase();
	if (l.startsWith(p)) return 1;

	// CamelCase / PascalCase / snake_case initials (e.g. pqm -> PackageQuoteMapper)
	if (p.length >= 2) {
		const initials: string[] = [];
		for (let i = 0; i < label.length; i++) {
			const ch = label[i] ?? "";
			const prev = label[i - 1] ?? "";
			if (
				i === 0 ||
				prev === "_" ||
				prev === "-" ||
				(ch >= "A" && ch <= "Z" && !(prev >= "A" && prev <= "Z"))
			) {
				initials.push(ch.toLowerCase());
			}
		}
		if (initials.join("").startsWith(p)) return 2;
	}

	const idx = l.indexOf(p);
	if (idx > 0) {
		const prev = label[idx - 1] ?? "";
		const cur = label[idx] ?? "";
		if (
			prev === "_" ||
			prev === "-" ||
			prev === "." ||
			prev === ":" ||
			(cur >= "A" && cur <= "Z")
		) {
			return 3;
		}
		return 4;
	}
	return null;
}

function makeSortText(bucket: string, score: number, rank: number, label: string): string {
	return `${bucket}_${score}_${String(Math.min(rank, 9999)).padStart(4, "0")}_${label.toLowerCase()}`;
}

export function memberKindLabel(kind: number): string {
	switch (kind) {
		case KIND.Method:
			return "Method";
		case KIND.Function:
			return "Function";
		case KIND.Property:
			return "Property";
		case KIND.Field:
			return "Field";
		case KIND.EnumMember:
			return "Enum member";
		case KIND.Event:
			return "Event";
		default:
			return "Member";
	}
}

function memberToItem(
	member: TypeMember & { namespace?: string },
	ownerType: string,
	bucket: string,
	score: number,
	rank: number,
	languageId?: string,
): EditorCompletionItem {
	const detailParts: string[] = [];
	if (member.rawType) detailParts.push(member.rawType);
	detailParts.push(member.inheritedFrom ? `${member.inheritedFrom} (inherited)` : ownerType);
	const qualifiedOwner = member.namespace ? `${member.namespace}.${ownerType}` : ownerType;
	const docSections: string[] = [];
	if (member.signature) {
		const fence = languageId ? `\`\`\`${languageId}` : "```";
		docSections.push(`${fence}\n${member.signature}\n\`\`\``);
	}
	docSections.push(`${memberKindLabel(member.kind)} in \`${qualifiedOwner}\``);
	if (member.doc && member.doc !== member.signature) {
		docSections.push(member.doc);
	}
	if (member.path) {
		docSections.push(`${member.path}:${member.line}`);
	}
	const docs = docSections.join("\n\n");
	return {
		label: member.name,
		kind: member.kind,
		detail: detailParts.join(" · "),
		...(docs ? { documentation: docs } : {}),
		filterText: member.name,
		sortText: makeSortText(bucket, score, rank, member.name),
	};
}

export async function fallbackCompletions(input: {
	workspaceRoot: string;
	languageId: string;
	path?: string;
	text: string;
	line: number;
	character: number;
}): Promise<EditorCompletionItem[]> {
	const activePath = input.path ?? `untitled.${extensionForLanguageId(input.languageId)}`;
	const context = parseCompletionContext(input.text, input.line, input.character);
	const activeDecl = extractFileDeclarations(activePath, input.text);
	const activeSnapshot = { path: activePath, ...activeDecl };
	const scope = analyzeLocalScope(input.text, input.line, activeDecl.types);

	// Kick off persistent incremental SQLite + shared library indexing in background (never blocks typing)
	ensureWorkspaceIndexed(input.workspaceRoot);
	const indexReady = getCodeIndexStatus(input.workspaceRoot).typesCount > 0;
	const [cache, libsByLang] = await Promise.all([
		indexReady ? Promise.resolve(null) : loadWorkspaceTypeCache(input.workspaceRoot),
		readWorkspaceLibraries(input.workspaceRoot),
	]);

	const results: EditorCompletionItem[] = [];
	const seen = new Set<string>();
	const push = (item: EditorCompletionItem) => {
		if (results.length >= MAX_RESULTS || seen.has(item.label)) return;
		seen.add(item.label);
		results.push(item);
	};

	const defaults = LANGUAGE_DEFAULTS[input.languageId] ?? [];
	const libs = libsByLang.get(input.languageId) ?? [];

	const resolveIndexedLocal = (
		name: string,
		visiting: Set<string>,
	): { typeName?: string | undefined; rawType?: string | undefined } | null => {
		if (visiting.has(name)) return null;
		visiting.add(name);
		const local = scope.locals.get(name);
		if (local) {
			if (local.typeName || local.rawType) {
				return {
					...(local.typeName ? { typeName: local.typeName } : {}),
					...(local.rawType ? { rawType: local.rawType } : {}),
				};
			}
			if (local.callExpr) {
				const recvName = local.callExpr.receiverChain[0];
				if (recvName) {
					const recvType = resolveIndexedLocal(recvName, visiting)?.typeName;
					if (recvType) {
						const member = queryIndexedTypeMembers(
							input.workspaceRoot,
							recvType,
							activeSnapshot,
						).find((m) => m.name === local.callExpr?.funcName);
						if (member?.typeName || member?.rawType) {
							return {
								...(member.typeName ? { typeName: member.typeName } : {}),
								...(member.rawType ? { rawType: member.rawType } : {}),
							};
						}
					}
				}
				return findIndexedReturnType(input.workspaceRoot, local.callExpr.funcName);
			}
			if (local.iterableChain?.[0]) {
				const target = resolveIndexedLocal(local.iterableChain[0], visiting);
				const elem = unwrapCollectionElementType(target?.rawType ?? target?.typeName);
				if (elem) return { typeName: elem, rawType: elem };
			}
			if (local.dictValueChain?.[0]) {
				const target = resolveIndexedLocal(local.dictValueChain[0], visiting);
				const valRaw = unwrapDictionaryValueType(target?.rawType);
				if (valRaw) {
					return {
						rawType: valRaw,
						...(cleanTypeName(valRaw) ? { typeName: cleanTypeName(valRaw) } : {}),
					};
				}
			}
			if (local.assignChain && local.assignChain.length > 0) {
				const headName = local.assignChain[0];
				if (!headName) return null;
				let cur = resolveIndexedLocal(headName, visiting);
				for (let i = 1; i < local.assignChain.length && cur?.typeName; i++) {
					const seg = local.assignChain[i];
					if (!seg) break;
					const next = queryIndexedTypeMembers(
						input.workspaceRoot,
						cur.typeName,
						activeSnapshot,
					).find((m) => m.name === seg);
					if (!next?.typeName && !next?.rawType) {
						cur = null;
						break;
					}
					cur = {
						...(next.typeName ? { typeName: next.typeName } : {}),
						...(next.rawType ? { rawType: next.rawType } : {}),
					};
				}
				if (!cur) return null;
				if (local.assignUnwrapElement) {
					const elem = unwrapCollectionElementType(cur.rawType ?? cur.typeName);
					return elem ? { typeName: elem, rawType: elem } : null;
				}
				if (local.assignUnwrapValue) {
					const valRaw = unwrapDictionaryValueType(cur.rawType);
					if (!valRaw) return null;
					return {
						rawType: valRaw,
						...(cleanTypeName(valRaw) ? { typeName: cleanTypeName(valRaw) } : {}),
					};
				}
				return cur;
			}
		}
		if (name === "this" || name === "self") {
			return scope.enclosingType
				? { typeName: scope.enclosingType.name, rawType: scope.enclosingType.name }
				: null;
		}
		if (scope.enclosingType) {
			const selfMembers = queryIndexedTypeMembers(
				input.workspaceRoot,
				scope.enclosingType.name,
				activeSnapshot,
			);
			const field = selfMembers.find((m) => m.name === name);
			if (field?.typeName || field?.rawType) {
				return {
					...(field.typeName ? { typeName: field.typeName } : {}),
					...(field.rawType ? { rawType: field.rawType } : {}),
				};
			}
		}
		if (hasIndexedType(input.workspaceRoot, name)) {
			return { typeName: name, rawType: name };
		}
		return null;
	};

	if (context.mode === "member") {
		const isStaticAccess = context.separator === "::";
		const targetType = context.newType
			? { typeName: context.newType, rawType: context.newType }
			: cache
				? resolveChainType(
						context.receiverChain,
						scope,
						cache,
						activeSnapshot,
						new Set(),
						context.receiverSteps,
					)
				: (() => {
						const head = context.receiverChain[0];
						if (!head) return null;
						const resolvedHead = resolveIndexedLocal(head, new Set());
						if (!resolvedHead?.typeName) return null;
						let current: ResolvedType = {
							...(resolvedHead.typeName ? { typeName: resolvedHead.typeName } : {}),
							...(resolvedHead.rawType ? { rawType: resolvedHead.rawType } : {}),
						};
						for (let i = 1; i < context.receiverChain.length; i++) {
							const seg = context.receiverChain[i];
							if (!seg || !current.typeName) break;
							const step = context.receiverSteps?.[i];
							if (step) {
								const unwrapped = resolveStepUnwrap(current, step);
								if (unwrapped) {
									current = unwrapped;
									continue;
								}
							}
							const members = queryIndexedTypeMembers(
								input.workspaceRoot,
								current.typeName,
								activeSnapshot,
							);
							const next = members.find((m) => m.name === seg);
							if (!next?.typeName) return null;
							current = {
								typeName: next.typeName,
								...(next.rawType ? { rawType: next.rawType } : {}),
							};
						}
						return current;
					})();

		const matches: { item: EditorCompletionItem; bucket: string; score: number }[] = [];

		// 1. Resolved type members (SQLite project + shared library DBs + active file + partials/impls + inheritance)
		if (targetType?.typeName) {
			const members =
				indexReady || !cache
					? queryIndexedTypeMembers(input.workspaceRoot, targetType.typeName, activeSnapshot)
					: resolveTypeMembers(cache, targetType.typeName, activeSnapshot);
			let idx = 0;
			for (const member of members) {
				const score = matchScore(member.name, context.prefix);
				if (score === null) continue;
				const bucket = member.inheritedFrom ? "01" : "00";
				const rank = isStaticAccess && !member.isStatic ? idx++ + 500 : idx++;
				const pkgLabel =
					"packageName" in member && typeof member.packageName === "string"
						? member.packageName
						: undefined;
				matches.push({
					item: memberToItem(
						member,
						pkgLabel ?? targetType.typeName,
						bucket,
						score,
						rank,
						input.languageId,
					),
					bucket,
					score,
				});
			}
		}

		// 2. Observed member usages on the exact same receiver in active document (external/dynamic fallback!)
		const lastReceiver = context.receiverChain[context.receiverChain.length - 1];
		if (lastReceiver) {
			const observed = collectObservedMembers(
				input.text,
				lastReceiver,
				input.line,
				input.character,
			);
			let idx = 0;
			for (const name of observed) {
				const score = matchScore(name, context.prefix);
				if (score === null) continue;
				matches.push({
					item: {
						label: name,
						kind: KIND.Property,
						detail: targetType?.typeName
							? `Observed on ${targetType.typeName}`
							: `Observed on ${lastReceiver}`,
						filterText: name,
						sortText: makeSortText("01", score, idx++, name),
					},
					bucket: "01",
					score,
				});
			}
		}

		// 3. Static defaults matching `<receiver><sep><prefix>` (e.g. Route::get, fmt.Println, System.out.println)
		if (context.receiverRaw && context.separator) {
			const fullPrefix =
				`${context.receiverRaw}${context.separator}${context.prefix}`.toLowerCase();
			let idx = 0;
			for (const def of defaults) {
				if (!def.label.toLowerCase().startsWith(fullPrefix)) continue;
				const suffix = def.label.slice(`${context.receiverRaw}${context.separator}`.length);
				matches.push({
					item: {
						label: def.label,
						insertText: suffix || def.label,
						kind: def.kind,
						...(def.detail ? { detail: def.detail } : {}),
						filterText: suffix || def.label,
						sortText: makeSortText("06", 1, idx++, def.label),
					},
					bucket: "06",
					score: 1,
				});
			}
		}

		// 4. If nothing resolved (e.g. namespace prefix or external type), query indexed project + library symbols
		if (matches.length === 0 && context.prefix.length >= 1) {
			if (indexReady) {
				const idxSymbols = queryIndexedSymbols(input.workspaceRoot, context.prefix, MAX_RESULTS);
				let idx = 0;
				for (const sym of idxSymbols) {
					const score = matchScore(sym.name, context.prefix);
					if (score === null) continue;
					matches.push({
						item: {
							label: sym.name,
							kind: sym.kind,
							detail: sym.detail,
							filterText: sym.name,
							sortText: makeSortText(sym.isExternal ? "06" : "05", score, idx++, sym.name),
						},
						bucket: sym.isExternal ? "06" : "05",
						score,
					});
					if (matches.length >= MAX_RESULTS) break;
				}
			} else if (cache) {
				const wsSymbols = collectWorkspaceSymbols(cache, activePath);
				let idx = 0;
				for (const sym of wsSymbols) {
					const score = matchScore(sym.name, context.prefix);
					if (score === null) continue;
					matches.push({
						item: {
							label: sym.name,
							kind: sym.kind,
							detail: sym.detail,
							filterText: sym.name,
							sortText: makeSortText("05", score, idx++, sym.name),
						},
						bucket: "05",
						score,
					});
					if (matches.length >= MAX_RESULTS) break;
				}
			}
		}

		matches.sort((a, b) => (a.item.sortText ?? "").localeCompare(b.item.sortText ?? ""));
		for (const m of matches) push(m.item);
		return results;
	}

	const family = languageFamilyOf(activePath);
	const ranked: EditorCompletionItem[] = [];

	// 1. Local variables & parameters in enclosing scope (closest line first!)
	if (context.mode === "identifier") {
		const localsSorted = [...scope.locals.values()].sort(
			(a, b) => Math.abs(input.line + 1 - a.line) - Math.abs(input.line + 1 - b.line),
		);
		let idx = 0;
		for (const local of localsSorted) {
			const score = matchScore(local.name, context.prefix);
			if (score === null) continue;
			const resolved = cache
				? resolveBindingType(local, scope, cache, activeSnapshot, new Set())
				: resolveIndexedLocal(local.name, new Set());
			const typeLabel = resolved?.rawType ?? resolved?.typeName;
			ranked.push({
				label: local.name,
				kind: KIND.Variable,
				detail: typeLabel
					? `${typeLabel} · ${local.kind === "param" ? "parameter" : "local"}`
					: local.kind === "param"
						? "Parameter"
						: "Local variable",
				filterText: local.name,
				sortText: makeSortText("02", score, idx++, local.name),
			});
		}
	}

	// 2. Enclosing class / struct / impl members
	if (scope.enclosingType && context.mode === "identifier") {
		const members =
			indexReady || !cache
				? queryIndexedTypeMembers(input.workspaceRoot, scope.enclosingType.name, activeSnapshot)
				: resolveTypeMembers(cache, scope.enclosingType.name, activeSnapshot);
		let idx = 0;
		for (const member of members) {
			const score = matchScore(member.name, context.prefix);
			if (score === null) continue;
			ranked.push(
				memberToItem(member, scope.enclosingType.name, "03", score, idx++, input.languageId),
			);
		}
	}

	// 3. Same-file declarations (types, functions, imports)
	{
		let idx = 0;
		for (const t of activeDecl.types) {
			const score = matchScore(t.name, context.prefix);
			if (score === null) continue;
			ranked.push({
				label: t.name,
				kind: t.kind,
				detail: `Current file (${family})`,
				filterText: t.name,
				sortText: makeSortText("04", score, idx++, t.name),
			});
		}
		for (const f of activeDecl.functions) {
			const score = matchScore(f.name, context.prefix);
			if (score === null) continue;
			ranked.push({
				label: f.name,
				kind: KIND.Function,
				detail: f.returnType ? `${f.returnType} · Current file` : "Current file",
				documentation: f.signature,
				filterText: f.name,
				sortText: makeSortText("04", score, idx++, f.name),
			});
		}
		for (const imp of activeDecl.imports) {
			const score = matchScore(imp, context.prefix);
			if (score === null) continue;
			ranked.push({
				label: imp,
				kind: KIND.Module,
				detail: "Import",
				filterText: imp,
				sortText: makeSortText("04", score, idx++, imp),
			});
		}
	}

	// 4. Workspace & installed library declarations (SQLite index when ready, else in-memory fallback)
	if (context.mode === "identifier" || context.mode === "import" || context.mode === "attribute") {
		if (indexReady) {
			const idxSymbols = queryIndexedSymbols(input.workspaceRoot, context.prefix, MAX_RESULTS);
			let idx = 0;
			for (const sym of idxSymbols) {
				const score = matchScore(sym.name, context.prefix);
				if (score === null) continue;
				const bucket = context.mode === "import" ? "02" : sym.isExternal ? "06" : "05";
				ranked.push({
					label: sym.name,
					kind: sym.kind,
					detail: sym.importHint ? `${sym.importHint} · ${sym.detail}` : sym.detail,
					filterText: sym.name,
					sortText: makeSortText(bucket, score, idx++, sym.name),
				});
			}
		} else if (cache) {
			const wsSymbols = collectWorkspaceSymbols(cache, activePath);
			let idx = 0;
			const bucket = context.mode === "import" ? "02" : "05";
			for (const sym of wsSymbols) {
				const score = matchScore(sym.name, context.prefix);
				if (score === null) continue;
				ranked.push({
					label: sym.name,
					kind: sym.kind,
					detail: sym.detail,
					filterText: sym.name,
					sortText: makeSortText(bucket, score, sym.sameDir ? idx++ : idx++ + 500, sym.name),
				});
			}
		}
	}

	// 5. Workspace manifest dependencies (root + subdirectories)
	{
		let idx = 0;
		const bucket = context.mode === "import" ? "03" : "06";
		for (const lib of libs) {
			const score = matchScore(lib, context.prefix);
			if (score === null) continue;
			ranked.push({
				label: lib,
				kind: KIND.Module,
				detail: "Workspace dependency",
				filterText: lib,
				sortText: makeSortText(bucket, score, idx++, lib),
			});
		}
	}

	// 6. Language defaults / keywords (lowest priority)
	{
		let idx = 0;
		for (const def of defaults) {
			const score = matchScore(def.label, context.prefix);
			if (score === null) continue;
			ranked.push({
				label: def.label,
				kind: def.kind,
				...(def.detail ? { detail: def.detail } : {}),
				filterText: def.label,
				sortText: makeSortText("07", score, idx++, def.label),
			});
		}
	}

	ranked.sort((a, b) => (a.sortText ?? "").localeCompare(b.sortText ?? ""));
	for (const item of ranked) push(item);
	return results;
}

function extensionForLanguageId(languageId: string): string {
	switch (languageId) {
		case "csharp":
			return "cs";
		case "typescript":
		case "typescriptreact":
			return "ts";
		case "javascript":
		case "javascriptreact":
			return "js";
		case "python":
			return "py";
		case "java":
			return "java";
		case "kotlin":
			return "kt";
		case "go":
			return "go";
		case "rust":
			return "rs";
		case "php":
		case "blade":
			return "php";
		case "ruby":
			return "rb";
		case "swift":
			return "swift";
		case "dart":
			return "dart";
		case "cpp":
			return "cpp";
		case "c":
			return "c";
		case "lua":
			return "lua";
		default:
			return "txt";
	}
}
