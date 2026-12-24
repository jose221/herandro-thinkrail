import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { gitAsync } from "../git";

export const LSP_KIND = {
	Text: 1,
	Method: 2,
	Function: 3,
	Constructor: 4,
	Field: 5,
	Variable: 6,
	Class: 7,
	Interface: 8,
	Module: 9,
	Property: 10,
	Enum: 13,
	Keyword: 14,
	Snippet: 15,
	EnumMember: 20,
	Constant: 21,
	Struct: 22,
	Event: 23,
	TypeParameter: 25,
} as const;

export type LanguageFamily =
	| "csharp"
	| "jvm"
	| "ts"
	| "python"
	| "go"
	| "rust"
	| "php"
	| "ruby"
	| "swift"
	| "dart"
	| "c"
	| "lua"
	| "other";

export interface TypeMember {
	name: string;
	kind: number;
	typeName?: string | undefined;
	rawType?: string | undefined;
	signature: string;
	doc?: string | undefined;
	isStatic?: boolean | undefined;
	inheritedFrom?: string | undefined;
	line: number;
	path?: string | undefined;
}

export interface TypeDecl {
	name: string;
	kind: number;
	namespace?: string | undefined;
	parents: string[];
	members: TypeMember[];
	path: string;
	line: number;
}

export interface FunctionDecl {
	name: string;
	returnType?: string | undefined;
	rawReturnType?: string | undefined;
	signature: string;
	path: string;
	line: number;
	isStatic?: boolean | undefined;
}

export interface FileTypeSnapshot {
	mtimeMs: number;
	types: TypeDecl[];
	functions: FunctionDecl[];
	imports: string[];
}

interface WorkspaceTypeCache {
	listedAt: number;
	files: string[];
	byPath: Map<string, FileTypeSnapshot>;
	byTypeName: Map<string, Set<string>>;
	byFuncName: Map<string, Set<string>>;
}

const FILE_LIST_TTL_MS = 15_000;
const MANIFEST_TTL_MS = 15_000;
const MAX_INDEXED_FILES = 3500;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_INHERITANCE_DEPTH = 3;

const SKIP_DIRS = new Set([
	".git",
	"node_modules",
	"target",
	"dist",
	"build",
	".next",
	".nuxt",
	".svelte-kit",
	".venv",
	"venv",
	"__pycache__",
	"bin",
	"obj",
	"vendor",
	"coverage",
	".gradle",
	".idea",
	".vscode",
	".thinkrail",
]);

const SOURCE_EXTS = new Set([
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".cs",
	".csx",
	".cake",
	".razor",
	".cshtml",
	".java",
	".kt",
	".kts",
	".scala",
	".py",
	".go",
	".rs",
	".php",
	".rb",
	".swift",
	".dart",
	".lua",
	".c",
	".h",
	".cpp",
	".cc",
	".cxx",
	".hpp",
	".hxx",
	".zig",
	".ex",
	".exs",
	".vue",
	".svelte",
	".astro",
]);

const KEYWORDS_NOT_MEMBER = new Set([
	"if",
	"else",
	"for",
	"foreach",
	"while",
	"do",
	"switch",
	"case",
	"return",
	"throw",
	"new",
	"await",
	"async",
	"typeof",
	"sizeof",
	"nameof",
	"is",
	"as",
	"in",
	"out",
	"ref",
	"var",
	"let",
	"const",
	"val",
	"fn",
	"fun",
	"func",
	"def",
	"class",
	"struct",
	"enum",
	"interface",
	"record",
	"namespace",
	"using",
	"import",
	"from",
	"public",
	"private",
	"protected",
	"internal",
	"static",
	"readonly",
	"virtual",
	"override",
	"abstract",
	"sealed",
	"partial",
	"final",
	"get",
	"set",
	"init",
	"value",
	"null",
	"nil",
	"None",
	"true",
	"false",
	"True",
	"False",
	"this",
	"self",
	"super",
	"base",
	"try",
	"catch",
	"finally",
	"yield",
	"break",
	"continue",
	"lock",
	"checked",
	"unchecked",
	"fixed",
	"default",
]);

const PRIMITIVE_TYPES = new Set([
	"void",
	"bool",
	"boolean",
	"byte",
	"sbyte",
	"char",
	"short",
	"ushort",
	"int",
	"uint",
	"long",
	"ulong",
	"float",
	"double",
	"decimal",
	"string",
	"object",
	"dynamic",
	"var",
	"let",
	"const",
	"val",
	"auto",
	"any",
	"unknown",
	"never",
	"number",
	"symbol",
	"bigint",
	"undefined",
	"null",
	"nil",
	"None",
	"str",
	"bytes",
	"i8",
	"i16",
	"i32",
	"i64",
	"i128",
	"isize",
	"u8",
	"u16",
	"u32",
	"u64",
	"u128",
	"usize",
	"f32",
	"f64",
	"rune",
	"error",
	"self",
	"Self",
	"Unit",
	"Nothing",
	"Any",
]);

const workspaceCaches = new Map<string, WorkspaceTypeCache>();
const manifestCaches = new Map<string, { at: number; libsByLang: Map<string, string[]> }>();

export function languageFamilyOf(filePath: string): LanguageFamily {
	const ext = extname(filePath).toLowerCase();
	switch (ext) {
		case ".cs":
		case ".csx":
		case ".cake":
		case ".razor":
		case ".cshtml":
			return "csharp";
		case ".java":
		case ".kt":
		case ".kts":
		case ".gradle":
		case ".scala":
			return "jvm";
		case ".ts":
		case ".tsx":
		case ".mts":
		case ".cts":
		case ".js":
		case ".jsx":
		case ".mjs":
		case ".cjs":
		case ".vue":
		case ".svelte":
		case ".astro":
			return "ts";
		case ".py":
			return "python";
		case ".go":
			return "go";
		case ".rs":
			return "rust";
		case ".php":
			return "php";
		case ".rb":
			return "ruby";
		case ".swift":
			return "swift";
		case ".dart":
			return "dart";
		case ".c":
		case ".h":
		case ".cpp":
		case ".cc":
		case ".cxx":
		case ".hpp":
		case ".hxx":
			return "c";
		case ".lua":
			return "lua";
		default:
			return "other";
	}
}

export function cleanTypeName(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	let s = raw.trim();
	if (!s) return undefined;
	s = s.replace(/^(?:readonly|ref|out|in|mut|const|final|global::|new|await|async)\s+/i, "");
	s = s.replace(/[&*?![\]()]+$/g, "").replace(/^[&*]+/, "");
	const taskMatch =
		/^(?:Task|ValueTask|Promise|Option|Result|Nullable|Arc|Rc|Box|Ref|Mutex|RwLock|VecDeque)<\s*([^,>]+)/.exec(
			s,
		);
	if (taskMatch?.[1]) {
		return cleanTypeName(taskMatch[1]);
	}
	const genericIdx = s.indexOf("<");
	if (genericIdx > 0) s = s.slice(0, genericIdx);
	const pipeIdx = s.indexOf("|");
	if (pipeIdx > 0) {
		const parts = s
			.split("|")
			.map((p) => p.trim())
			.filter((p) => p && p !== "null" && p !== "undefined" && p !== "None");
		s = parts[0] ?? s;
	}
	const segments = s.split(/[.:/\\]+/).filter(Boolean);
	const last = segments[segments.length - 1]?.replace(/[?![\]]+$/g, "").trim();
	if (!last || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(last)) return undefined;
	if (PRIMITIVE_TYPES.has(last) || KEYWORDS_NOT_MEMBER.has(last)) return undefined;
	return last;
}

export function unwrapCollectionElementType(rawType: string | undefined): string | undefined {
	if (!rawType) return undefined;
	const s = rawType.trim();
	if (!s) return undefined;
	// Array syntax: Foo[] or []Foo
	const trailingArr = /^(.+?)\[\s*\]\??$/.exec(s);
	if (trailingArr?.[1]) return cleanTypeName(trailingArr[1]);
	const goSlice = /^\[\]\*?(.+)$/.exec(s);
	if (goSlice?.[1]) return cleanTypeName(goSlice[1]);
	// Generic collections: List<T>, IEnumerable<T>, Vec<T>, Set<T>, Sequence[T], etc.
	const dictMatch =
		/^(?:Dictionary|IDictionary|IReadOnlyDictionary|Map|HashMap|BTreeMap|Record|dict)<\s*[^,]+,\s*(.+)\s*>\??$/i.exec(
			s,
		);
	if (dictMatch?.[1]) return cleanTypeName(dictMatch[1]);
	const genericMatch =
		/^(?:List|IList|IReadOnlyList|Collection|ICollection|IEnumerable|IReadOnlyCollection|HashSet|ISet|Queue|Stack|Array|ReadonlyArray|ArrayList|Set|Vec|VecDeque|Slice|Optional|list|set|Iterable|Sequence|MutableList|MutableSet)<\s*(.+)\s*>\??$/i.exec(
			s,
		);
	if (genericMatch?.[1]) return cleanTypeName(genericMatch[1]);
	const pyGeneric =
		/^(?:list|set|tuple|Sequence|Iterable|MutableSequence|Optional)\[\s*([^\],]+)/.exec(s);
	if (pyGeneric?.[1]) return cleanTypeName(pyGeneric[1]);
	return undefined;
}

export function unwrapDictionaryValueType(rawType: string | undefined): string | undefined {
	if (!rawType) return undefined;
	const s = rawType.trim();
	const match =
		/^(?:Dictionary|IDictionary|IReadOnlyDictionary|Map|HashMap|BTreeMap|ConcurrentDictionary|Record|Dict|dict)[<[]\s*[^,]+,\s*(.+)\s*[>\]]\??$/.exec(
			s,
		);
	if (match?.[1]) return match[1].trim();
	const goMap = /^map\[[^\]]+\](.+)$/.exec(s);
	if (goMap?.[1]) return goMap[1].trim();
	return undefined;
}

function splitTopLevelCommas(input: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < input.length; i++) {
		const ch = input[i];
		if (ch === "<" || ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ">" || ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
		else if (ch === "," && depth === 0) {
			parts.push(input.slice(start, i).trim());
			start = i + 1;
		}
	}
	const tail = input.slice(start).trim();
	if (tail) parts.push(tail);
	return parts;
}

function parseParents(raw: string | undefined): string[] {
	if (!raw) return [];
	const out: string[] = [];
	for (const seg of splitTopLevelCommas(raw)) {
		const cleaned = seg
			.replace(/\bwhere\b.*$/i, "")
			.replace(/^(?:public|private|protected|virtual|extends|implements|with)\s+/i, "")
			.trim();
		const name = cleanTypeName(cleaned);
		if (name && !out.includes(name)) out.push(name);
	}
	return out;
}

function stripInlineComment(line: string): string {
	let inSingle = false;
	let inDouble = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		const prev = line[i - 1];
		if (ch === "'" && !inDouble && prev !== "\\") inSingle = !inSingle;
		else if (ch === '"' && !inSingle && prev !== "\\") inDouble = !inDouble;
		else if (!inSingle && !inDouble) {
			if (ch === "/" && line[i + 1] === "/") return line.slice(0, i);
			if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
				return line.slice(0, i);
			}
		}
	}
	return line;
}

function countBracesDelta(code: string): number {
	let delta = 0;
	let inSingle = false;
	let inDouble = false;
	let inTick = false;
	for (let i = 0; i < code.length; i++) {
		const ch = code[i];
		const prev = code[i - 1];
		if (ch === "'" && !inDouble && !inTick && prev !== "\\") inSingle = !inSingle;
		else if (ch === '"' && !inSingle && !inTick && prev !== "\\") inDouble = !inDouble;
		else if (ch === "`" && !inSingle && !inDouble && prev !== "\\") inTick = !inTick;
		else if (!inSingle && !inDouble && !inTick) {
			if (ch === "{") delta++;
			else if (ch === "}") delta--;
		}
	}
	return delta;
}

function leadingIndent(line: string): number {
	let n = 0;
	for (let i = 0; i < line.length; i++) {
		if (line[i] === " ") n++;
		else if (line[i] === "\t") n += 4;
		else break;
	}
	return n;
}

function kindFromTypeKeyword(kw: string): number {
	const k = kw.toLowerCase();
	if (k.includes("interface") || k.includes("trait") || k.includes("protocol")) {
		return LSP_KIND.Interface;
	}
	if (k.includes("struct")) return LSP_KIND.Struct;
	if (k.includes("enum")) return LSP_KIND.Enum;
	if (k.includes("module") || k.includes("object")) return LSP_KIND.Module;
	return LSP_KIND.Class;
}

function parseRecordPrimaryParams(
	paramsRaw: string,
	family: LanguageFamily,
	lineNo: number,
	path: string,
): TypeMember[] {
	const members: TypeMember[] = [];
	for (const raw of splitTopLevelCommas(paramsRaw)) {
		const param = raw.replace(/=.*$/, "").trim();
		if (!param) continue;
		if (family === "jvm" || family === "ts" || family === "swift" || family === "rust") {
			const m =
				/(?:(?:public|private|protected|internal|readonly|override|val|var|let|mut)\s+)*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^=]+)$/.exec(
					param,
				);
			if (m?.[1] && m[2]) {
				const rawType = m[2].trim();
				members.push({
					name: m[1],
					kind: LSP_KIND.Property,
					rawType,
					...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
					signature: param,
					line: lineNo,
					path,
				});
			}
		} else {
			const m = /^(?:[A-Za-z_][A-Za-z0-9_.<>,?[\]\s]*?)\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(param);
			if (m?.[1]) {
				const rawType = param.slice(0, param.lastIndexOf(m[1])).trim();
				members.push({
					name: m[1],
					kind: LSP_KIND.Property,
					rawType,
					...(cleanTypeName(rawType) ? { typeName: cleanTypeName(rawType) } : {}),
					signature: param,
					line: lineNo,
					path,
				});
			}
		}
	}
	return members;
}

function pushMember(type: TypeDecl, member: TypeMember): void {
	if (!member.name || member.name.length < 1 || KEYWORDS_NOT_MEMBER.has(member.name)) return;
	const existing = type.members.find((m) => m.name === member.name);
	if (existing) {
		if (!existing.typeName && member.typeName) {
			existing.typeName = member.typeName;
			existing.rawType = member.rawType;
		}
		return;
	}
	type.members.push(member);
}

function extractBraceDeclarations(
	relPath: string,
	text: string,
	family: LanguageFamily,
): { types: TypeDecl[]; functions: FunctionDecl[]; imports: string[] } {
	const types: TypeDecl[] = [];
	const functions: FunctionDecl[] = [];
	const imports: string[] = [];
	const lines = text.split(/\r?\n/);

	interface Frame {
		type: TypeDecl | null;
		openDepth: number;
	}
	const frames: Frame[] = [];
	let braceDepth = 0;

	const currentType = (): { type: TypeDecl; memberDepth: number } | null => {
		for (let i = frames.length - 1; i >= 0; i--) {
			const frame = frames[i];
			if (frame?.type) return { type: frame.type, memberDepth: frame.openDepth };
		}
		return null;
	};

	let pendingType: TypeDecl | null = null;

	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i] ?? "";
		const trimmed = rawLine.trim();
		if (
			!trimmed ||
			trimmed.startsWith("//") ||
			trimmed.startsWith("/*") ||
			trimmed.startsWith("*")
		) {
			continue;
		}
		const code = stripInlineComment(rawLine).trim();
		if (!code) continue;
		const lineNo = i + 1;

		// Imports / usings / namespaces
		const importMatch = /^(?:using|import|use)\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.:\\]*)/.exec(
			code,
		);
		if (importMatch?.[1]) {
			imports.push(importMatch[1]);
		}

		// Go receiver method: func (r *OrderService) Create(req Req) (*Res, error) {
		if (family === "go") {
			const goMethod =
				/^func\s*\(\s*[A-Za-z_]\w*\s+\*?([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*\)\s*([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:\(([^)]*)\)|([^{]+))?/.exec(
					code,
				);
			if (goMethod?.[1] && goMethod[2]) {
				const receiverType = goMethod[1];
				const methodName = goMethod[2];
				const rawRet = (goMethod[4]?.split(",")[0] ?? goMethod[5] ?? "").trim();
				let target = types.find((t) => t.name === receiverType);
				if (!target) {
					target = {
						name: receiverType,
						kind: LSP_KIND.Struct,
						parents: [],
						members: [],
						path: relPath,
						line: lineNo,
					};
					types.push(target);
				}
				const retType = cleanTypeName(rawRet);
				pushMember(target, {
					name: methodName,
					kind: LSP_KIND.Method,
					...(retType ? { typeName: retType, rawType: rawRet } : {}),
					signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
					line: lineNo,
					path: relPath,
				});
				braceDepth += countBracesDelta(code);
				continue;
			}
			const goFunc = /^func\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:\(([^)]*)\)|([^{]+))?/.exec(code);
			if (goFunc?.[1]) {
				const rawRet = (goFunc[3]?.split(",")[0] ?? goFunc[4] ?? "").trim();
				const retType = cleanTypeName(rawRet);
				functions.push({
					name: goFunc[1],
					...(retType ? { returnType: retType, rawReturnType: rawRet } : {}),
					signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
					path: relPath,
					line: lineNo,
				});
				braceDepth += countBracesDelta(code);
				continue;
			}
			const goType = /^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/.exec(code);
			if (goType?.[1] && goType[2]) {
				const decl: TypeDecl = {
					name: goType[1],
					kind: kindFromTypeKeyword(goType[2]),
					parents: [],
					members: [],
					path: relPath,
					line: lineNo,
				};
				types.push(decl);
				if (code.includes("{")) {
					const delta = countBracesDelta(code);
					braceDepth += delta;
					if (delta > 0) frames.push({ type: decl, openDepth: braceDepth });
				} else {
					pendingType = decl;
				}
				continue;
			}
		}

		// Rust impl blocks: impl Foo { or impl<T> Trait for Foo {
		if (family === "rust") {
			const implFor =
				/^impl(?:<[^>]*>)?\s+([A-Za-z_][A-Za-z0-9_<>:,\s]*?)\s+for\s+([A-Za-z_]\w*)/.exec(code);
			const implDirect = /^impl(?:<[^>]*>)?\s+([A-Za-z_]\w*)/.exec(code);
			const targetName = implFor?.[2] ?? implDirect?.[1];
			if (targetName && !KEYWORDS_NOT_MEMBER.has(targetName)) {
				const traitName = implFor?.[1] ? cleanTypeName(implFor[1]) : undefined;
				let decl = types.find((t) => t.name === targetName);
				if (!decl) {
					decl = {
						name: targetName,
						kind: LSP_KIND.Struct,
						parents: traitName ? [traitName] : [],
						members: [],
						path: relPath,
						line: lineNo,
					};
					types.push(decl);
				} else if (traitName && !decl.parents.includes(traitName)) {
					decl.parents.push(traitName);
				}
				if (code.includes("{")) {
					const delta = countBracesDelta(code);
					braceDepth += delta;
					if (delta > 0) frames.push({ type: decl, openDepth: braceDepth });
				} else {
					pendingType = decl;
				}
				continue;
			}
		}

		// Swift extension Foo: Protocol
		if (family === "swift") {
			const extMatch = /^extension\s+([A-Za-z_]\w*)(?:\s*:\s*([^{]+))?/.exec(code);
			if (extMatch?.[1]) {
				const decl: TypeDecl = {
					name: extMatch[1],
					kind: LSP_KIND.Struct,
					parents: parseParents(extMatch[2]),
					members: [],
					path: relPath,
					line: lineNo,
				};
				types.push(decl);
				if (code.includes("{")) {
					const delta = countBracesDelta(code);
					braceDepth += delta;
					if (delta > 0) frames.push({ type: decl, openDepth: braceDepth });
				} else {
					pendingType = decl;
				}
				continue;
			}
		}

		// Generic class/struct/interface/enum/record/trait declaration
		const typeRe =
			family === "ts"
				? /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface|type|enum)\s+([A-Za-z_$][\w$]*)(?:<[^>]*>)?(?:\s+(?:extends|implements)\s+([^{=;]+))?/
				: /^(?:pub(?:\([^)]*\))?\s+)?(?:(?:public|private|protected|internal|fileprivate|open|static|final|abstract|sealed|partial|data|inner|readonly|unsafe|ref|export)\s+)*(class|struct|interface|enum|record|trait|protocol)\s+(?:class\s+|struct\s+)?([A-Za-z_]\w*)(?:<[^>]*>|\([^)]*\))?(?:\s*(?::|extends|implements)\s*([^{;=]+))?/;

		const typeMatch = typeRe.exec(code);
		if (typeMatch?.[1] && typeMatch[2]) {
			const kw = typeMatch[1];
			const typeName = typeMatch[2];
			// Skip TS type aliases that are not object literals
			if (family === "ts" && kw === "type" && !code.includes("{")) {
				braceDepth += countBracesDelta(code);
				continue;
			}
			const parents = parseParents(typeMatch[3]);
			// Handle "implements" after "extends" on TS/Java/PHP lines
			const secondInherit = /\bimplements\s+([^{;=]+)/.exec(code);
			if (secondInherit?.[1]) {
				for (const p of parseParents(secondInherit[1])) {
					if (!parents.includes(p)) parents.push(p);
				}
			}
			const decl: TypeDecl = {
				name: typeName,
				kind: kindFromTypeKeyword(kw),
				parents,
				members: [],
				path: relPath,
				line: lineNo,
			};
			// Record/data class primary constructor parameters: public record Foo(string Id, int Count);
			if (kw === "record" || /\bdata\s+class\b/.test(code)) {
				const primary = /\(([^)]+)\)/.exec(code.slice(code.indexOf(typeName)));
				if (primary?.[1]) {
					for (const m of parseRecordPrimaryParams(primary[1], family, lineNo, relPath)) {
						pushMember(decl, m);
					}
				}
			}
			types.push(decl);

			// Single-line enum body: enum Status { Pending, Active }
			if (kw === "enum" && code.includes("{") && code.includes("}")) {
				const body = code.slice(code.indexOf("{") + 1, code.lastIndexOf("}"));
				for (const part of splitTopLevelCommas(body)) {
					const m = /^([A-Za-z_]\w*)/.exec(part.trim());
					if (m?.[1]) {
						pushMember(decl, {
							name: m[1],
							kind: LSP_KIND.EnumMember,
							typeName: decl.name,
							signature: part.trim(),
							isStatic: true,
							line: lineNo,
							path: relPath,
						});
					}
				}
			} else if (code.includes("{")) {
				const delta = countBracesDelta(code);
				braceDepth += delta;
				if (delta > 0) frames.push({ type: decl, openDepth: braceDepth });
			} else if (!code.endsWith(";")) {
				pendingType = decl;
			}
			continue;
		}

		// Opening brace on next line for a pending type (Allman style: C#, C++, etc.)
		if (pendingType && code.startsWith("{")) {
			const delta = countBracesDelta(code);
			braceDepth += delta;
			if (delta > 0) frames.push({ type: pendingType, openDepth: braceDepth });
			pendingType = null;
			continue;
		}

		const active = currentType();
		const atMemberLevel = active !== null && braceDepth === active.memberDepth;
		const isEnum = atMemberLevel && active.type.kind === LSP_KIND.Enum;

		if (isEnum && active) {
			const enumMember = /^([A-Za-z_]\w*)\s*(?:=|,|$)/.exec(code);
			if (enumMember?.[1] && !KEYWORDS_NOT_MEMBER.has(enumMember[1])) {
				pushMember(active.type, {
					name: enumMember[1],
					kind: LSP_KIND.EnumMember,
					typeName: active.type.name,
					signature: code.replace(/,$/, "").trim().slice(0, 100),
					isStatic: true,
					line: lineNo,
					path: relPath,
				});
			}
		} else if (atMemberLevel && active) {
			const isStatic = /\bstatic\b/.test(code);
			let matched = false;

			if (family === "csharp" || family === "jvm" || family === "c" || family === "dart") {
				// Method: [mods] ReturnType MethodName(<params>)?
				const methodRe =
					/^(?:(?:public|private|protected|internal|static|final|abstract|sealed|virtual|override|async|new|extern|inline|constexpr|suspend|operator|required|readonly|partial)\s+)*([A-Za-z_][A-Za-z0-9_.<>?,[\]\s]*?)\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\(/;
				const mm = methodRe.exec(code);
				if (mm?.[1] && mm[2] && !KEYWORDS_NOT_MEMBER.has(mm[2])) {
					const rawRet = mm[1].trim();
					const retName = cleanTypeName(rawRet);
					pushMember(active.type, {
						name: mm[2],
						kind: mm[2] === active.type.name ? LSP_KIND.Constructor : LSP_KIND.Method,
						...(retName ? { typeName: retName, rawType: rawRet } : {}),
						signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
						isStatic,
						line: lineNo,
						path: relPath,
					});
					functions.push({
						name: mm[2],
						...(retName ? { returnType: retName, rawReturnType: rawRet } : {}),
						signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
						path: relPath,
						line: lineNo,
						isStatic,
					});
					matched = true;
				}
				// C# / Java / Dart property or field: [mods] Type Name { get; set; } or = ...; or => ...;
				if (!matched && !code.startsWith("[") && !code.startsWith("@")) {
					const propRe =
						/^(?:(?:public|private|protected|internal|static|final|readonly|required|virtual|override|abstract|new|const|late|volatile|transient)\s+)*([A-Za-z_][A-Za-z0-9_.]*(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>)?(?:\[\])*\??)\s+([A-Za-z_]\w*)\s*(?:\{|;|=|=>)/;
					const pm = propRe.exec(code);
					if (
						pm?.[1] &&
						pm[2] &&
						!KEYWORDS_NOT_MEMBER.has(pm[2]) &&
						!KEYWORDS_NOT_MEMBER.has(pm[1])
					) {
						const rawType = pm[1].trim();
						const typeName = cleanTypeName(rawType);
						const isProp = code.includes("{") || code.includes("=>");
						pushMember(active.type, {
							name: pm[2],
							kind: isProp
								? LSP_KIND.Property
								: /\bconst\b/.test(code)
									? LSP_KIND.Constant
									: LSP_KIND.Field,
							rawType,
							...(typeName ? { typeName } : {}),
							signature: code
								.replace(/\s*\{.*$/, " { ... }")
								.trim()
								.slice(0, 120),
							isStatic,
							line: lineNo,
							path: relPath,
						});
						matched = true;
					}
				}
				// Kotlin val/var/fun
				if (!matched && family === "jvm") {
					const ktFun =
						/^(?:(?:public|private|protected|internal|open|override|suspend|inline|operator|abstract|final)\s+)*fun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\([^)]*\)(?:\s*:\s*([^{=]+))?/.exec(
							code,
						);
					if (ktFun?.[1]) {
						const rawRet = ktFun[2]?.trim();
						const retName = cleanTypeName(rawRet);
						pushMember(active.type, {
							name: ktFun[1],
							kind: LSP_KIND.Method,
							...(retName ? { typeName: retName, rawType: rawRet } : {}),
							signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
							isStatic,
							line: lineNo,
							path: relPath,
						});
						matched = true;
					}
					const ktProp =
						/^(?:(?:public|private|protected|internal|open|override|const|lateinit|abstract|final)\s+)*(val|var)\s+([A-Za-z_]\w*)(?:\s*:\s*([^=]+))?/.exec(
							code,
						);
					if (!matched && ktProp?.[2]) {
						const rawType = ktProp[3]?.trim();
						const typeName = cleanTypeName(rawType);
						pushMember(active.type, {
							name: ktProp[2],
							kind: ktProp[1] === "val" ? LSP_KIND.Property : LSP_KIND.Field,
							...(rawType ? { rawType } : {}),
							...(typeName ? { typeName } : {}),
							signature: code.slice(0, 120),
							isStatic,
							line: lineNo,
							path: relPath,
						});
					}
				}
			} else if (family === "ts") {
				// Method signature: [public|private|async|static] name(<params>): ReturnType
				const tsMethod =
					/^(?:(?:public|private|protected|static|readonly|override|abstract|async|get|set)\s+)*([A-Za-z_$][\w$]*)(?:<[^>]*>)?\s*\([^)]*\)(?:\s*:\s*([^{;]+))?/.exec(
						code,
					);
				if (tsMethod?.[1] && !KEYWORDS_NOT_MEMBER.has(tsMethod[1])) {
					const rawRet = tsMethod[2]?.trim();
					const retName = cleanTypeName(rawRet);
					pushMember(active.type, {
						name: tsMethod[1],
						kind: tsMethod[1] === "constructor" ? LSP_KIND.Constructor : LSP_KIND.Method,
						...(retName ? { typeName: retName, rawType: rawRet } : {}),
						signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
						isStatic,
						line: lineNo,
						path: relPath,
					});
					matched = true;
				}
				if (!matched) {
					const tsField =
						/^(?:(?:public|private|protected|static|readonly|override|abstract)\s+)*([A-Za-z_$][\w$]*)\??\s*(?::\s*([^=;]+)|=\s*new\s+([A-Za-z_$][\w$.]*))/.exec(
							code,
						);
					if (tsField?.[1] && !KEYWORDS_NOT_MEMBER.has(tsField[1])) {
						const rawType = (tsField[2] ?? tsField[3])?.trim();
						const typeName = cleanTypeName(rawType);
						pushMember(active.type, {
							name: tsField[1],
							kind: active.type.kind === LSP_KIND.Interface ? LSP_KIND.Property : LSP_KIND.Field,
							...(rawType ? { rawType } : {}),
							...(typeName ? { typeName } : {}),
							signature: code.replace(/;$/, "").trim().slice(0, 120),
							isStatic,
							line: lineNo,
							path: relPath,
						});
					}
				}
			} else if (family === "go") {
				// Struct field: Name Type `tag` or embedded Type
				const goField = /^([A-Za-z_]\w*)\s+(\*?\[\]?\*?[A-Za-z_][\w.[\]*<>]*)/.exec(code);
				if (goField?.[1] && goField[2]) {
					const rawType = goField[2].trim();
					const typeName = cleanTypeName(rawType);
					pushMember(active.type, {
						name: goField[1],
						kind: LSP_KIND.Field,
						rawType,
						...(typeName ? { typeName } : {}),
						signature: code.slice(0, 120),
						line: lineNo,
						path: relPath,
					});
				} else {
					const embedded = /^\*?([A-Za-z_]\w*)$/.exec(code);
					if (embedded?.[1] && !active.type.parents.includes(embedded[1])) {
						active.type.parents.push(embedded[1]);
					}
				}
			} else if (family === "rust") {
				const rsFn =
					/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?fn\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\([^)]*\)(?:\s*->\s*([^{;]+))?/.exec(
						code,
					);
				if (rsFn?.[1]) {
					const rawRet = rsFn[2]?.trim();
					const retName = rawRet === "Self" ? active.type.name : cleanTypeName(rawRet);
					pushMember(active.type, {
						name: rsFn[1],
						kind: LSP_KIND.Method,
						...(retName ? { typeName: retName, rawType: rawRet } : {}),
						signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
						isStatic: !code.includes("self"),
						line: lineNo,
						path: relPath,
					});
				} else {
					const rsField = /^(?:pub(?:\([^)]*\))?\s+)?([A-Za-z_]\w*)\s*:\s*([^,]+),?$/.exec(code);
					if (rsField?.[1] && rsField[2]) {
						const rawType = rsField[2].trim();
						const typeName = cleanTypeName(rawType);
						pushMember(active.type, {
							name: rsField[1],
							kind: LSP_KIND.Field,
							rawType,
							...(typeName ? { typeName } : {}),
							signature: code.replace(/,$/, "").slice(0, 120),
							line: lineNo,
							path: relPath,
						});
					}
				}
			} else if (family === "php") {
				const phpFn =
					/^(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+([A-Za-z_]\w*)\s*\([^)]*\)(?:\s*:\s*\??([A-Za-z_\\][\w\\|]*))?/.exec(
						code,
					);
				if (phpFn?.[1]) {
					const rawRet = phpFn[2]?.trim();
					const retName = cleanTypeName(rawRet);
					pushMember(active.type, {
						name: phpFn[1],
						kind: LSP_KIND.Method,
						...(retName ? { typeName: retName, rawType: rawRet } : {}),
						signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
						isStatic,
						line: lineNo,
						path: relPath,
					});
				} else {
					const phpProp =
						/^(?:(?:public|private|protected|static|readonly)\s+)+(?:(\??[A-Za-z_\\][\w\\|]*)\s+)?\$([A-Za-z_]\w*)/.exec(
							code,
						);
					if (phpProp?.[2]) {
						const rawType = phpProp[1]?.trim();
						const typeName = cleanTypeName(rawType);
						pushMember(active.type, {
							name: phpProp[2],
							kind: LSP_KIND.Property,
							...(rawType ? { rawType } : {}),
							...(typeName ? { typeName } : {}),
							signature: code.replace(/;$/, "").slice(0, 120),
							isStatic,
							line: lineNo,
							path: relPath,
						});
					}
				}
			} else if (family === "swift") {
				const swFn =
					/^(?:(?:public|private|fileprivate|internal|open|static|class|override|mutating)\s+)*func\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\([^)]*\)(?:\s*(?:async|throws))*\s*(?:->\s*([^{]+))?/.exec(
						code,
					);
				if (swFn?.[1]) {
					const rawRet = swFn[2]?.trim();
					const retName = cleanTypeName(rawRet);
					pushMember(active.type, {
						name: swFn[1],
						kind: LSP_KIND.Method,
						...(retName ? { typeName: retName, rawType: rawRet } : {}),
						signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
						isStatic,
						line: lineNo,
						path: relPath,
					});
				} else {
					const swProp =
						/^(?:(?:public|private|fileprivate|internal|open|static|lazy)\s+)*(let|var)\s+([A-Za-z_]\w*)(?:\s*:\s*([^={]+))?/.exec(
							code,
						);
					if (swProp?.[2]) {
						const rawType = swProp[3]?.trim();
						const typeName = cleanTypeName(rawType);
						pushMember(active.type, {
							name: swProp[2],
							kind: LSP_KIND.Property,
							...(rawType ? { rawType } : {}),
							...(typeName ? { typeName } : {}),
							signature: code.slice(0, 120),
							isStatic,
							line: lineNo,
							path: relPath,
						});
					}
				}
			}
		} else {
			// Top-level free functions
			const freeFn =
				family === "ts"
					? /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)(?:<[^>]*>)?\s*\([^)]*\)(?:\s*:\s*([^{;]+))?/.exec(
							code,
						)
					: family === "rust"
						? /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\([^)]*\)(?:\s*->\s*([^{;]+))?/.exec(
								code,
							)
						: family === "php"
							? /^function\s+([A-Za-z_]\w*)\s*\([^)]*\)(?:\s*:\s*\??([A-Za-z_\\][\w\\|]*))?/.exec(
									code,
								)
							: family === "jvm"
								? /^(?:(?:public|private|internal|suspend|inline)\s+)*fun\s+([A-Za-z_]\w*)\s*\([^)]*\)(?:\s*:\s*([^{=]+))?/.exec(
										code,
									)
								: null;
			if (freeFn?.[1]) {
				const rawRet = freeFn[2]?.trim();
				const retName = cleanTypeName(rawRet);
				functions.push({
					name: freeFn[1],
					...(retName ? { returnType: retName, rawReturnType: rawRet } : {}),
					signature: code.replace(/\{.*$/, "").trim().slice(0, 140),
					path: relPath,
					line: lineNo,
				});
			}
		}

		// Update brace depth and pop closed frames
		const delta = countBracesDelta(code);
		braceDepth = Math.max(0, braceDepth + delta);
		while (frames.length > 0) {
			const top = frames[frames.length - 1];
			if (top && braceDepth < top.openDepth) frames.pop();
			else break;
		}
		if (pendingType && code.endsWith(";")) pendingType = null;
	}

	return { types, functions, imports };
}

function extractIndentDeclarations(
	relPath: string,
	text: string,
	family: LanguageFamily,
): { types: TypeDecl[]; functions: FunctionDecl[]; imports: string[] } {
	const types: TypeDecl[] = [];
	const functions: FunctionDecl[] = [];
	const imports: string[] = [];
	const lines = text.split(/\r?\n/);

	const frames: { type: TypeDecl; indent: number }[] = [];

	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i] ?? "";
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const indent = leadingIndent(rawLine);
		const lineNo = i + 1;

		while (frames.length > 0) {
			const top = frames[frames.length - 1];
			if (top && indent <= top.indent) frames.pop();
			else break;
		}

		if (family === "python") {
			const imp = /^(?:from\s+([A-Za-z_][\w.]*)\s+)?import\s+([A-Za-z_][\w.,\s]*)/.exec(trimmed);
			if (imp?.[1]) imports.push(imp[1]);
			else if (imp?.[2]) imports.push(imp[2].split(",")[0]?.trim() ?? "");

			const cls = /^class\s+([A-Za-z_]\w*)(?:\(([^)]*)\))?\s*:/.exec(trimmed);
			if (cls?.[1]) {
				const decl: TypeDecl = {
					name: cls[1],
					kind: LSP_KIND.Class,
					parents: parseParents(cls[2]),
					members: [],
					path: relPath,
					line: lineNo,
				};
				types.push(decl);
				frames.push({ type: decl, indent });
				continue;
			}
			const fn = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\([^)]*\)(?:\s*->\s*([^:]+))?\s*:/.exec(
				trimmed,
			);
			if (fn?.[1]) {
				const rawRet = fn[2]?.trim();
				const retName = cleanTypeName(rawRet);
				const active = frames[frames.length - 1]?.type;
				if (active) {
					pushMember(active, {
						name: fn[1],
						kind: fn[1] === "__init__" ? LSP_KIND.Constructor : LSP_KIND.Method,
						...(retName ? { typeName: retName, rawType: rawRet } : {}),
						signature: trimmed.replace(/:$/, "").slice(0, 140),
						line: lineNo,
						path: relPath,
					});
				} else {
					functions.push({
						name: fn[1],
						...(retName ? { returnType: retName, rawReturnType: rawRet } : {}),
						signature: trimmed.replace(/:$/, "").slice(0, 140),
						path: relPath,
						line: lineNo,
					});
				}
				continue;
			}
			const active = frames[frames.length - 1]?.type;
			if (active) {
				const selfAssign =
					/^self\.([A-Za-z_]\w*)(?:\s*:\s*([^=]+))?(?:\s*=\s*([A-Za-z_][\w.]*)\()/.exec(trimmed);
				if (selfAssign?.[1]) {
					const rawType = (selfAssign[2] ?? selfAssign[3])?.trim();
					const typeName = cleanTypeName(rawType);
					pushMember(active, {
						name: selfAssign[1],
						kind: LSP_KIND.Field,
						...(rawType ? { rawType } : {}),
						...(typeName ? { typeName } : {}),
						signature: trimmed.slice(0, 120),
						line: lineNo,
						path: relPath,
					});
					continue;
				}
				const clsAttr = /^([A-Za-z_]\w*)\s*:\s*([^=]+)(?:=.*)?$/.exec(trimmed);
				if (clsAttr?.[1] && clsAttr[2] && !KEYWORDS_NOT_MEMBER.has(clsAttr[1])) {
					const rawType = clsAttr[2].trim();
					const typeName = cleanTypeName(rawType);
					pushMember(active, {
						name: clsAttr[1],
						kind: LSP_KIND.Property,
						rawType,
						...(typeName ? { typeName } : {}),
						signature: trimmed.slice(0, 120),
						line: lineNo,
						path: relPath,
					});
				}
			}
		} else if (family === "ruby") {
			const cls = /^(class|module)\s+([A-Za-z_][\w:]*)(?:\s*<\s*([A-Za-z_][\w:]*))?/.exec(trimmed);
			if (cls?.[1] && cls[2]) {
				const decl: TypeDecl = {
					name: cleanTypeName(cls[2]) ?? cls[2],
					kind: kindFromTypeKeyword(cls[1]),
					parents: parseParents(cls[3]),
					members: [],
					path: relPath,
					line: lineNo,
				};
				types.push(decl);
				frames.push({ type: decl, indent });
				continue;
			}
			const fn = /^def\s+(?:self\.)?([A-Za-z_][\w?!]*)/.exec(trimmed);
			if (fn?.[1]) {
				const active = frames[frames.length - 1]?.type;
				if (active) {
					pushMember(active, {
						name: fn[1],
						kind: LSP_KIND.Method,
						signature: trimmed.slice(0, 120),
						isStatic: trimmed.startsWith("def self."),
						line: lineNo,
						path: relPath,
					});
				} else {
					functions.push({
						name: fn[1],
						signature: trimmed.slice(0, 120),
						path: relPath,
						line: lineNo,
					});
				}
				continue;
			}
			const active = frames[frames.length - 1]?.type;
			if (active) {
				const attrMatch = /^attr_(?:reader|writer|accessor)\s+(.+)$/.exec(trimmed);
				if (attrMatch?.[1]) {
					for (const sym of attrMatch[1].matchAll(/:([A-Za-z_]\w*)/g)) {
						if (sym[1]) {
							pushMember(active, {
								name: sym[1],
								kind: LSP_KIND.Property,
								signature: trimmed.slice(0, 120),
								line: lineNo,
								path: relPath,
							});
						}
					}
				}
			}
		} else if (family === "lua") {
			const luaFn = /^(?:local\s+)?function\s+([A-Za-z_]\w*)([.:])([A-Za-z_]\w*)/.exec(trimmed);
			if (luaFn?.[1] && luaFn[3]) {
				let decl = types.find((t) => t.name === luaFn[1]);
				if (!decl) {
					decl = {
						name: luaFn[1],
						kind: LSP_KIND.Module,
						parents: [],
						members: [],
						path: relPath,
						line: lineNo,
					};
					types.push(decl);
				}
				pushMember(decl, {
					name: luaFn[3],
					kind: LSP_KIND.Method,
					signature: trimmed.slice(0, 120),
					isStatic: luaFn[2] === ".",
					line: lineNo,
					path: relPath,
				});
			}
		}
	}

	return { types, functions, imports };
}

export function extractFileDeclarations(
	relPath: string,
	text: string,
): { types: TypeDecl[]; functions: FunctionDecl[]; imports: string[] } {
	const family = languageFamilyOf(relPath);
	if (family === "python" || family === "ruby" || family === "lua") {
		return extractIndentDeclarations(relPath, text, family);
	}
	return extractBraceDeclarations(relPath, text, family);
}

async function listSourceFiles(root: string): Promise<string[]> {
	const resolved = resolve(root);
	if (!existsSync(resolved)) return [];
	try {
		const res = await gitAsync(resolved, [
			"ls-files",
			"--cached",
			"--others",
			"--exclude-standard",
		]);
		if (res.ok && res.out.trim()) {
			const out: string[] = [];
			for (const rel of res.out.split(/\r?\n/)) {
				const trimmed = rel.trim();
				if (!trimmed || !SOURCE_EXTS.has(extname(trimmed).toLowerCase())) continue;
				out.push(trimmed);
				if (out.length >= MAX_INDEXED_FILES) break;
			}
			return out;
		}
	} catch {}

	const out: string[] = [];
	const walk = (dir: string) => {
		if (out.length >= MAX_INDEXED_FILES) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= MAX_INDEXED_FILES) return;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
			} else if (entry.isFile() && SOURCE_EXTS.has(extname(entry.name).toLowerCase())) {
				out.push(relative(resolved, join(dir, entry.name)).replace(/\\/g, "/"));
			}
		}
	};
	walk(resolved);
	return out;
}

function indexFileIntoCache(
	cache: WorkspaceTypeCache,
	relPath: string,
	snapshot: FileTypeSnapshot,
): void {
	cache.byPath.set(relPath, snapshot);
	for (const t of snapshot.types) {
		let paths = cache.byTypeName.get(t.name);
		if (!paths) {
			paths = new Set();
			cache.byTypeName.set(t.name, paths);
		}
		paths.add(relPath);
	}
	for (const f of snapshot.functions) {
		let paths = cache.byFuncName.get(f.name);
		if (!paths) {
			paths = new Set();
			cache.byFuncName.set(f.name, paths);
		}
		paths.add(relPath);
	}
}

function removePathFromReverseMaps(
	cache: WorkspaceTypeCache,
	relPath: string,
	prev: FileTypeSnapshot,
): void {
	for (const t of prev.types) {
		const paths = cache.byTypeName.get(t.name);
		if (paths) {
			paths.delete(relPath);
			if (paths.size === 0) cache.byTypeName.delete(t.name);
		}
	}
	for (const f of prev.functions) {
		const paths = cache.byFuncName.get(f.name);
		if (paths) {
			paths.delete(relPath);
			if (paths.size === 0) cache.byFuncName.delete(f.name);
		}
	}
}

export async function loadWorkspaceTypeCache(workspaceRoot: string): Promise<WorkspaceTypeCache> {
	const root = resolve(workspaceRoot);
	let cache = workspaceCaches.get(root);
	if (!cache) {
		cache = {
			listedAt: 0,
			files: [],
			byPath: new Map(),
			byTypeName: new Map(),
			byFuncName: new Map(),
		};
		workspaceCaches.set(root, cache);
	}
	if (Date.now() - cache.listedAt > FILE_LIST_TTL_MS || cache.files.length === 0) {
		cache.files = await listSourceFiles(root);
		cache.listedAt = Date.now();
		const live = new Set(cache.files);
		for (const [path, prev] of cache.byPath.entries()) {
			if (!live.has(path)) {
				removePathFromReverseMaps(cache, path, prev);
				cache.byPath.delete(path);
			}
		}
	}

	for (const relPath of cache.files) {
		try {
			const full = join(root, relPath);
			const st = statSync(full);
			if (!st.isFile() || st.size > MAX_FILE_BYTES) continue;
			const prev = cache.byPath.get(relPath);
			if (prev && prev.mtimeMs === st.mtimeMs) continue;
			if (prev) removePathFromReverseMaps(cache, relPath, prev);
			const text = readFileSync(full, "utf8");
			const parsed = extractFileDeclarations(relPath, text);
			indexFileIntoCache(cache, relPath, {
				mtimeMs: st.mtimeMs,
				...parsed,
			});
		} catch {}
	}

	return cache;
}

export function resolveTypeMembers(
	cache: WorkspaceTypeCache,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[] },
): TypeMember[] {
	const visited = new Set<string>();
	const result: TypeMember[] = [];
	const seenMembers = new Set<string>();

	const visit = (currentName: string, depth: number, inheritedFrom?: string) => {
		if (depth > MAX_INHERITANCE_DEPTH || visited.has(currentName)) return;
		visited.add(currentName);

		const decls: TypeDecl[] = [];
		for (const t of activeSnapshot.types) {
			if (t.name === currentName) decls.push(t);
		}
		const indexedPaths = cache.byTypeName.get(currentName);
		if (indexedPaths) {
			for (const relPath of indexedPaths) {
				if (relPath === activeSnapshot.path) continue;
				const snap = cache.byPath.get(relPath);
				if (!snap) continue;
				for (const t of snap.types) {
					if (t.name === currentName) decls.push(t);
				}
			}
		}

		// Direct members first
		const parents: string[] = [];
		for (const decl of decls) {
			for (const member of decl.members) {
				if (seenMembers.has(member.name)) continue;
				seenMembers.add(member.name);
				result.push(inheritedFrom ? { ...member, inheritedFrom } : member);
			}
			for (const parent of decl.parents) {
				if (!parents.includes(parent)) parents.push(parent);
			}
		}
		// Walk base classes / interfaces / traits
		for (const parent of parents) {
			visit(parent, depth + 1, parent);
		}
	};

	visit(typeName, 0);
	return result;
}

export function resolveTypeDecls(
	cache: WorkspaceTypeCache,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[] },
): TypeDecl[] {
	const decls: TypeDecl[] = [];
	for (const t of activeSnapshot.types) {
		if (t.name === typeName) decls.push(t);
	}
	const paths = cache.byTypeName.get(typeName);
	if (paths) {
		for (const relPath of paths) {
			if (relPath === activeSnapshot.path) continue;
			const snap = cache.byPath.get(relPath);
			if (!snap) continue;
			for (const t of snap.types) {
				if (t.name === typeName) decls.push(t);
			}
		}
	}
	return decls;
}

export function findMethodReturnType(
	cache: WorkspaceTypeCache,
	funcName: string,
	receiverType: string | undefined,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
): { typeName?: string; rawType?: string } | null {
	if (receiverType) {
		const members = resolveTypeMembers(cache, receiverType, activeSnapshot);
		const member = members.find((m) => m.name === funcName);
		if (member?.typeName || member?.rawType) {
			return {
				...(member.typeName ? { typeName: member.typeName } : {}),
				...(member.rawType ? { rawType: member.rawType } : {}),
			};
		}
	}
	for (const fn of activeSnapshot.functions) {
		if (fn.name === funcName && (fn.returnType || fn.rawReturnType)) {
			return {
				...(fn.returnType ? { typeName: fn.returnType } : {}),
				...(fn.rawReturnType ? { rawType: fn.rawReturnType } : {}),
			};
		}
	}
	const paths = cache.byFuncName.get(funcName);
	if (paths) {
		for (const relPath of paths) {
			const snap = cache.byPath.get(relPath);
			if (!snap) continue;
			const fn = snap.functions.find(
				(f) => f.name === funcName && (f.returnType || f.rawReturnType),
			);
			if (fn) {
				return {
					...(fn.returnType ? { typeName: fn.returnType } : {}),
					...(fn.rawReturnType ? { rawType: fn.rawReturnType } : {}),
				};
			}
		}
	}
	return null;
}

export function collectWorkspaceSymbols(
	cache: WorkspaceTypeCache,
	activePath: string,
): { name: string; kind: number; detail: string; path: string; sameDir: boolean }[] {
	const activeDir = dirname(activePath);
	const out: { name: string; kind: number; detail: string; path: string; sameDir: boolean }[] = [];
	const seen = new Set<string>();
	for (const [relPath, snap] of cache.byPath.entries()) {
		if (relPath === activePath) continue;
		const sameDir = dirname(relPath) === activeDir;
		for (const t of snap.types) {
			if (seen.has(t.name)) continue;
			seen.add(t.name);
			out.push({
				name: t.name,
				kind: t.kind,
				detail: relPath,
				path: relPath,
				sameDir,
			});
		}
		for (const f of snap.functions) {
			if (seen.has(f.name)) continue;
			seen.add(f.name);
			out.push({
				name: f.name,
				kind: LSP_KIND.Function,
				detail: f.returnType ? `${f.returnType} · ${relPath}` : relPath,
				path: relPath,
				sameDir,
			});
		}
	}
	return out;
}

export function collectObservedMembers(
	text: string,
	receiver: string,
	cursorLine: number,
	cursorChar: number,
): string[] {
	const escaped = receiver.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`\\b${escaped}(?:\\?\\.|\\.|->|\\?->|::)([A-Za-z_][A-Za-z0-9_]*)`, "g");
	const lines = text.split(/\r?\n/);
	const counts = new Map<string, number>();

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const trimmed = line.trim();
		if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*")) continue;
		re.lastIndex = 0;
		for (const match of line.matchAll(re)) {
			const member = match[1];
			if (!member || member.length < 2 || KEYWORDS_NOT_MEMBER.has(member)) continue;
			const start = match.index ?? 0;
			const end = start + match[0].length;
			// Skip the incomplete token currently being typed at the cursor
			if (i === cursorLine && cursorChar >= start && cursorChar <= end) continue;
			counts.set(member, (counts.get(member) ?? 0) + 1);
		}
	}

	return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

async function readIfExists(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return null;
	}
}

function parseCargoDeps(toml: string): string[] {
	const deps: string[] = [];
	let inDeps = false;
	for (const rawLine of toml.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.startsWith("[")) {
			inDeps = /^\[(dependencies|dev-dependencies|build-dependencies)\]/i.test(line);
			continue;
		}
		if (!inDeps || line.startsWith("#") || !line) continue;
		const match = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
		if (match?.[1]) deps.push(match[1].replace(/-/g, "_"));
	}
	return deps;
}

function parsePythonDeps(content: string): string[] {
	const deps: string[] = [];
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#") || line.startsWith("[")) continue;
		const match = /^["']?([A-Za-z0-9_.-]+)(?:\s*[>=<~!]|["']|$)/.exec(line);
		if (match?.[1]) deps.push(match[1].replace(/-/g, "_"));
	}
	return deps;
}

function parseGoModDeps(content: string): string[] {
	const deps: string[] = [];
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		const match = /^([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+v/i.exec(line);
		if (match?.[1]) deps.push(match[1]);
	}
	return deps;
}

function parseXmlTagValues(content: string, regex: RegExp): string[] {
	const out: string[] = [];
	for (const match of content.matchAll(regex)) {
		if (match[1]) out.push(match[1].trim());
	}
	return out;
}

async function listManifestDirs(root: string, maxDepth = 2): Promise<string[]> {
	const dirs: string[] = [root];
	const walk = async (dir: string, depth: number) => {
		if (depth >= maxDepth) return;
		const entries = await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[]);
		for (const entry of entries) {
			if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
			const child = join(dir, entry.name);
			dirs.push(child);
			await walk(child, depth + 1);
		}
	};
	await walk(root, 0);
	return dirs;
}

export async function readWorkspaceLibraries(
	workspaceRoot: string,
): Promise<Map<string, string[]>> {
	const cached = manifestCaches.get(workspaceRoot);
	if (cached && Date.now() - cached.at < MANIFEST_TTL_MS) {
		return cached.libsByLang;
	}
	const libsByLang = new Map<string, Set<string>>();
	const addLibs = (lang: string, items: readonly string[]) => {
		if (items.length === 0) return;
		let set = libsByLang.get(lang);
		if (!set) {
			set = new Set();
			libsByLang.set(lang, set);
		}
		for (const item of items) {
			if (item) set.add(item);
		}
	};

	const dirs = await listManifestDirs(workspaceRoot, 2);
	await Promise.all(
		dirs.map(async (dir) => {
			const [
				pkgRaw,
				cargoRaw,
				pyprojectRaw,
				reqRaw,
				envYmlRaw,
				goModRaw,
				pomRaw,
				composerRaw,
				gradleRaw,
				gradleKtsRaw,
				entries,
			] = await Promise.all([
				readIfExists(join(dir, "package.json")),
				readIfExists(join(dir, "Cargo.toml")),
				readIfExists(join(dir, "pyproject.toml")),
				readIfExists(join(dir, "requirements.txt")),
				readIfExists(join(dir, "environment.yml")),
				readIfExists(join(dir, "go.mod")),
				readIfExists(join(dir, "pom.xml")),
				readIfExists(join(dir, "composer.json")),
				readIfExists(join(dir, "build.gradle")),
				readIfExists(join(dir, "build.gradle.kts")),
				readdir(dir).catch(() => [] as string[]),
			]);

			if (pkgRaw) {
				try {
					const pkg = JSON.parse(pkgRaw) as {
						dependencies?: Record<string, string>;
						devDependencies?: Record<string, string>;
					};
					const jsDeps = [
						...Object.keys(pkg.dependencies ?? {}),
						...Object.keys(pkg.devDependencies ?? {}),
					];
					addLibs("typescript", jsDeps);
					addLibs("typescriptreact", jsDeps);
					addLibs("javascript", jsDeps);
					addLibs("javascriptreact", jsDeps);
				} catch {}
			}
			if (cargoRaw) addLibs("rust", parseCargoDeps(cargoRaw));
			const pyDeps = [
				...(pyprojectRaw ? parsePythonDeps(pyprojectRaw) : []),
				...(reqRaw ? parsePythonDeps(reqRaw) : []),
				...(envYmlRaw
					? [...envYmlRaw.matchAll(/^\s*-\s*([A-Za-z0-9_.-]+)/gm)]
							.map((m) => m[1] ?? "")
							.filter((name) => name && name !== "pip")
					: []),
			];
			if (pyDeps.length > 0) addLibs("python", pyDeps);
			if (goModRaw) addLibs("go", parseGoModDeps(goModRaw));
			if (pomRaw) addLibs("java", parseXmlTagValues(pomRaw, /<artifactId>([^<]+)<\/artifactId>/g));
			if (composerRaw) {
				try {
					const composer = JSON.parse(composerRaw) as {
						require?: Record<string, string>;
						"require-dev"?: Record<string, string>;
					};
					const phpDeps = [
						...Object.keys(composer.require ?? {}),
						...Object.keys(composer["require-dev"] ?? {}),
					];
					addLibs("php", phpDeps);
					addLibs("blade", phpDeps);
				} catch {}
			}
			const gradleText = gradleKtsRaw ?? gradleRaw;
			if (gradleText) {
				const gradleDeps = [
					...gradleText.matchAll(/["']([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+)(?::[^"']*)?["']/g),
				]
					.map((m) => m[1] ?? "")
					.filter(Boolean);
				if (gradleDeps.length > 0) {
					addLibs("kotlin", gradleDeps);
					addLibs("java", gradleDeps);
				}
			}
			for (const name of entries) {
				if (extname(name).toLowerCase() === ".csproj") {
					const csproj = await readIfExists(join(dir, name));
					if (csproj) {
						addLibs("csharp", parseXmlTagValues(csproj, /<PackageReference\s+Include="([^"]+)"/g));
					}
				}
			}
		}),
	);

	const result = new Map<string, string[]>();
	for (const [lang, set] of libsByLang.entries()) {
		result.set(lang, [...set]);
	}
	manifestCaches.set(workspaceRoot, { at: Date.now(), libsByLang: result });
	return result;
}
