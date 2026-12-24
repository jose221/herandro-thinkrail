import type { EditorDiagnostic } from "@thinkrail/contracts";
import { analyzeLocalScope, resolveChainType } from "./fallback";
import {
	extractFileDeclarations,
	type FunctionDecl,
	loadWorkspaceTypeCache,
	resolveTypeDecls,
	resolveTypeMembers,
	type TypeDecl,
	type TypeMember,
} from "./workspaceTypes";

const MAX_SEMANTIC_DIAGNOSTICS = 30;

const STANDARD_OBJECT_METHODS = new Set([
	"ToString",
	"GetType",
	"Equals",
	"GetHashCode",
	"MemberwiseClone",
	"ReferenceEquals",
	"toString",
	"valueOf",
	"hasOwnProperty",
	"equals",
	"hashCode",
	"getClass",
	"notify",
	"notifyAll",
	"wait",
	"clone",
	"String",
	"Error",
	"fmt",
	"__class__",
	"__dict__",
	"__str__",
	"__repr__",
	"__eq__",
]);

const SKIP_RECEIVERS = new Set([
	"console",
	"Math",
	"JSON",
	"Object",
	"Array",
	"Promise",
	"Number",
	"String",
	"Boolean",
	"Date",
	"RegExp",
	"Error",
	"Map",
	"Set",
	"Symbol",
	"process",
	"window",
	"document",
	"globalThis",
	"Console",
	"System",
	"Enumerable",
	"Queryable",
	"Task",
	"Guid",
	"Convert",
	"Encoding",
	"JsonConvert",
	"JsonSerializer",
	"Path",
	"File",
	"Directory",
	"Environment",
	"DateTime",
	"TimeSpan",
	"Assert",
	"fmt",
	"http",
	"errors",
	"strings",
	"strconv",
	"time",
	"os",
	"io",
	"json",
	"re",
	"sys",
	"logging",
]);

function maskCommentsAndStrings(line: string): string {
	const chars = line.split("");
	let inSingle = false;
	let inDouble = false;
	let inTick = false;
	for (let i = 0; i < chars.length; i++) {
		const ch = chars[i];
		const prev = chars[i - 1];
		const next = chars[i + 1];
		if (!inSingle && !inDouble && !inTick) {
			if (ch === "/" && next === "/") {
				for (let j = i; j < chars.length; j++) chars[j] = " ";
				break;
			}
			if (ch === "#" && (i === 0 || prev === " " || prev === "\t")) {
				for (let j = i; j < chars.length; j++) chars[j] = " ";
				break;
			}
			if (ch === '"') {
				inDouble = true;
				chars[i] = " ";
			} else if (ch === "'") {
				inSingle = true;
				chars[i] = " ";
			} else if (ch === "`") {
				inTick = true;
				chars[i] = " ";
			}
		} else {
			chars[i] = " ";
			if (inDouble && ch === '"' && prev !== "\\") inDouble = false;
			else if (inSingle && ch === "'" && prev !== "\\") inSingle = false;
			else if (inTick && ch === "`" && prev !== "\\") inTick = false;
		}
	}
	return chars.join("");
}

function levenshtein(a: string, b: string): number {
	const m = a.length;
	const n = b.length;
	if (m === 0) return n;
	if (n === 0) return m;
	const prev = new Array<number>(n + 1);
	const curr = new Array<number>(n + 1);
	for (let j = 0; j <= n; j++) prev[j] = j;
	for (let i = 1; i <= m; i++) {
		curr[0] = i;
		const ai = a[i - 1];
		for (let j = 1; j <= n; j++) {
			const cost = ai === b[j - 1] ? 0 : 1;
			const del = (prev[j] ?? 0) + 1;
			const ins = (curr[j - 1] ?? 0) + 1;
			const sub = (prev[j - 1] ?? 0) + cost;
			curr[j] = Math.min(del, ins, sub);
		}
		for (let j = 0; j <= n; j++) prev[j] = curr[j] ?? 0;
	}
	return prev[n] ?? m + n;
}

function findClosestMember(name: string, members: readonly TypeMember[]): string | null {
	const lower = name.toLowerCase();
	for (const m of members) {
		if (m.name.toLowerCase() === lower) return m.name;
	}
	let best: string | null = null;
	let bestDist = Number.POSITIVE_INFINITY;
	const maxDist = Math.max(2, Math.floor(name.length * 0.45));
	for (const m of members) {
		const d = levenshtein(lower, m.name.toLowerCase());
		if (d < bestDist && d <= maxDist) {
			bestDist = d;
			best = m.name;
		}
	}
	return best;
}

function isClosedWorkspaceType(
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>>,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[] },
): boolean {
	const visited = new Set<string>();
	let hasAnyDecl = false;

	const visit = (name: string, depth: number): boolean => {
		if (depth > 3 || visited.has(name)) return true;
		visited.add(name);
		const decls = resolveTypeDecls(cache, name, activeSnapshot);
		if (decls.length === 0) return false;
		hasAnyDecl = true;
		for (const decl of decls) {
			for (const parent of decl.parents) {
				if (!visit(parent, depth + 1)) return false;
			}
		}
		return true;
	};

	if (!visit(typeName, 0) || !hasAnyDecl) return false;
	const members = resolveTypeMembers(cache, typeName, activeSnapshot);
	return members.length > 0;
}

function splitTopLevelArgs(raw: string): string[] | null {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	const parts: string[] = [];
	let paren = 0;
	let bracket = 0;
	let brace = 0;
	let angle = 0;
	let start = 0;
	let inSingle = false;
	let inDouble = false;

	for (let i = 0; i < trimmed.length; i++) {
		const ch = trimmed[i] ?? "";
		const prev = trimmed[i - 1] ?? "";
		if (ch === '"' && !inSingle && prev !== "\\") {
			inDouble = !inDouble;
			continue;
		}
		if (ch === "'" && !inDouble && prev !== "\\") {
			inSingle = !inSingle;
			continue;
		}
		if (inSingle || inDouble) continue;
		if (ch === "(") paren++;
		else if (ch === ")") paren--;
		else if (ch === "[") bracket++;
		else if (ch === "]") bracket--;
		else if (ch === "{") brace++;
		else if (ch === "}") brace--;
		else if (ch === "<") angle++;
		else if (ch === ">") angle = Math.max(0, angle - 1);
		else if (ch === "," && paren === 0 && bracket === 0 && brace === 0 && angle === 0) {
			parts.push(trimmed.slice(start, i).trim());
			start = i + 1;
		}
	}
	if (paren !== 0 || bracket !== 0 || brace !== 0 || inSingle || inDouble) return null;
	const last = trimmed.slice(start).trim();
	if (!last) return null; // Trailing comma -> user still typing
	parts.push(last);
	return parts;
}

function fixedParamCountOf(signature: string): number | null {
	const open = signature.indexOf("(");
	if (open < 0) return null;
	let depth = 0;
	let close = -1;
	for (let i = open; i < signature.length; i++) {
		const ch = signature[i];
		if (ch === "(") depth++;
		else if (ch === ")") {
			depth--;
			if (depth === 0) {
				close = i;
				break;
			}
		}
	}
	if (close < 0) return null;
	const inner = signature.slice(open + 1, close).trim();
	if (!inner) return 0;
	const params = splitTopLevelArgs(inner);
	if (!params) return null;
	let count = 0;
	for (let i = 0; i < params.length; i++) {
		const p = params[i]?.trim() ?? "";
		if (!p) continue;
		// Skip optional, variadic, Python self/cls, Rust &self, C# extension `this`
		if (
			p.includes("=") ||
			p.includes("...") ||
			/\bparams\b/.test(p) ||
			p.startsWith("*") ||
			p.endsWith("?")
		) {
			return null;
		}
		if (i === 0 && (/^(?:&(?:mut\s+)?)?self\b/.test(p) || p === "cls" || /^this\s+/.test(p))) {
			continue;
		}
		count++;
	}
	return count;
}

function extractCallArgText(line: string, openParenIdx: number): string | null {
	let depth = 0;
	let inSingle = false;
	let inDouble = false;
	for (let i = openParenIdx; i < line.length; i++) {
		const ch = line[i] ?? "";
		const prev = line[i - 1] ?? "";
		if (ch === '"' && !inSingle && prev !== "\\") inDouble = !inDouble;
		else if (ch === "'" && !inDouble && prev !== "\\") inSingle = !inSingle;
		else if (!inSingle && !inDouble) {
			if (ch === "(") depth++;
			else if (ch === ")") {
				depth--;
				if (depth === 0) return line.slice(openParenIdx + 1, i);
			}
		}
	}
	return null;
}

function countOverloadsInType(members: readonly TypeMember[], name: string): number {
	let count = 0;
	for (const m of members) {
		if (m.name === name) count++;
	}
	return count;
}

function countOverloadsInFunctions(fns: readonly FunctionDecl[], name: string): number {
	let count = 0;
	for (const f of fns) {
		if (f.name === name) count++;
	}
	return count;
}

export async function semanticFallbackDiagnostics(input: {
	workspaceRoot: string;
	path: string;
	text: string;
}): Promise<EditorDiagnostic[]> {
	const activeDecl = extractFileDeclarations(input.path, input.text);
	const activeSnapshot = { path: input.path, ...activeDecl };
	const cache = await loadWorkspaceTypeCache(input.workspaceRoot);

	const lines = input.text.split(/\r?\n/);
	const diagnostics: EditorDiagnostic[] = [];
	const closedTypeCache = new Map<string, boolean>();
	const isClosed = (typeName: string): boolean => {
		const cached = closedTypeCache.get(typeName);
		if (cached !== undefined) return cached;
		const value = isClosedWorkspaceType(cache, typeName, activeSnapshot);
		closedTypeCache.set(typeName, value);
		return value;
	};

	const chainExprRe = /\$?[A-Za-z_]\w*(?:(?:\?\.|\.|->|\?->|::)\$?[A-Za-z_]\w*)+/g;
	const segSepRe = /(\?\.|\.|->|\?->|::)(\$?[A-Za-z_]\w*)/g;

	for (let i = 0; i < lines.length && diagnostics.length < MAX_SEMANTIC_DIAGNOSTICS; i++) {
		const rawLine = lines[i] ?? "";
		const trimmed = rawLine.trim();
		if (
			!trimmed ||
			trimmed.startsWith("//") ||
			trimmed.startsWith("/*") ||
			trimmed.startsWith("*") ||
			trimmed.startsWith("#") ||
			/^(?:using|import|package|namespace|from)\b/.test(trimmed)
		) {
			continue;
		}
		const codeLine = maskCommentsAndStrings(rawLine);
		const lineNo = i + 1;
		const scope = analyzeLocalScope(input.text, i, activeDecl.types);

		chainExprRe.lastIndex = 0;
		for (const chainMatch of codeLine.matchAll(chainExprRe)) {
			if (diagnostics.length >= MAX_SEMANTIC_DIAGNOSTICS) break;
			const fullExpr = chainMatch[0];
			const exprStart = chainMatch.index ?? 0;
			const headSepMatch = /^(\$?[A-Za-z_]\w*)/.exec(fullExpr);
			const headRaw = headSepMatch?.[1];
			if (!headRaw) continue;
			const headName = headRaw.replace(/^\$/, "");
			if (SKIP_RECEIVERS.has(headName)) continue;

			let currentType = resolveChainType([headName], scope, cache, activeSnapshot, new Set());
			if (!currentType?.typeName) continue;

			segSepRe.lastIndex = headRaw.length;
			for (const segMatch of fullExpr.matchAll(segSepRe)) {
				if (diagnostics.length >= MAX_SEMANTIC_DIAGNOSTICS) break;
				const sep = segMatch[1];
				const memberRaw = segMatch[2];
				if (!sep || !memberRaw || !currentType?.typeName) break;
				const memberName = memberRaw.replace(/^\$/, "");
				const memberOffset = exprStart + (segMatch.index ?? 0) + sep.length;

				if (!isClosed(currentType.typeName)) break;
				if (STANDARD_OBJECT_METHODS.has(memberName)) break;

				const members = resolveTypeMembers(cache, currentType.typeName, activeSnapshot);
				const memberMatch = members.find((m) => m.name === memberName);
				if (!memberMatch) {
					const suggestion = findClosestMember(memberName, members);
					const message = suggestion
						? `Member '${memberName}' does not exist on type '${currentType.typeName}'. Did you mean '${suggestion}'?`
						: `Member '${memberName}' does not exist on type '${currentType.typeName}'.`;
					diagnostics.push({
						startLine: lineNo,
						startColumn: memberOffset + 1,
						endLine: lineNo,
						endColumn: memberOffset + 1 + memberRaw.length,
						message,
						severity: "error",
						source: "thinkrail-semantic",
						code: "UNKNOWN_MEMBER",
					});
					break;
				}

				const afterMemberIdx = memberOffset + memberRaw.length;
				if (
					rawLine[afterMemberIdx] === "(" &&
					countOverloadsInType(members, memberName) === 1 &&
					memberMatch.signature.includes("(")
				) {
					const argText = extractCallArgText(rawLine, afterMemberIdx);
					const expected = fixedParamCountOf(memberMatch.signature);
					const args = argText !== null ? splitTopLevelArgs(argText) : null;
					if (expected !== null && args !== null && args.length !== expected) {
						diagnostics.push({
							startLine: lineNo,
							startColumn: memberOffset + 1,
							endLine: lineNo,
							endColumn: memberOffset + 1 + memberRaw.length,
							message: `Method '${memberName}' expects ${expected} argument(s), got ${args.length}.`,
							severity: "error",
							source: "thinkrail-semantic",
							code: "WRONG_ARG_COUNT",
						});
					}
				}

				if (!memberMatch.typeName) break;
				currentType = {
					typeName: memberMatch.typeName,
					...(memberMatch.rawType ? { rawType: memberMatch.rawType } : {}),
				};
			}
		}

		// Also check bare same-file method/function calls with wrong arg count
		const bareCallRe = /(?:^|[^.\w$>:])([A-Za-z_]\w*)\s*\(/g;
		for (const match of codeLine.matchAll(bareCallRe)) {
			if (diagnostics.length >= MAX_SEMANTIC_DIAGNOSTICS) break;
			const fnName = match[1];
			if (!fnName) continue;
			// Skip declarations themselves
			if (
				activeDecl.functions.some((f) => f.line === lineNo && f.name === fnName) ||
				activeDecl.types.some((t) => t.members.some((m) => m.line === lineNo && m.name === fnName))
			) {
				continue;
			}
			// Check enclosing class methods or same-file free functions (must have exactly 1 overload)
			const ownerMembers = scope.enclosingType
				? resolveTypeMembers(cache, scope.enclosingType.name, activeSnapshot).filter(
						(m) => m.name === fnName && m.signature.includes("("),
					)
				: [];
			const fileFns = activeDecl.functions.filter(
				(f) => f.name === fnName && f.signature.includes("("),
			);
			const sig =
				ownerMembers.length === 1
					? ownerMembers[0]?.signature
					: fileFns.length === 1 && countOverloadsInFunctions(activeDecl.functions, fnName) === 1
						? fileFns[0]?.signature
						: undefined;
			if (!sig) continue;
			const parenIdx = (match.index ?? 0) + match[0].length - 1;
			const argText = extractCallArgText(rawLine, parenIdx);
			const expected = fixedParamCountOf(sig);
			const args = argText !== null ? splitTopLevelArgs(argText) : null;
			if (expected !== null && args !== null && args.length !== expected) {
				const nameOffset = rawLine.indexOf(fnName, match.index ?? 0);
				if (nameOffset < 0) continue;
				diagnostics.push({
					startLine: lineNo,
					startColumn: nameOffset + 1,
					endLine: lineNo,
					endColumn: nameOffset + 1 + fnName.length,
					message: `'${fnName}' expects ${expected} argument(s), got ${args.length}.`,
					severity: "error",
					source: "thinkrail-semantic",
					code: "WRONG_ARG_COUNT",
				});
			}
		}
	}

	return diagnostics;
}
