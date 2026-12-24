import type { IdeHover, IdeLocation } from "@thinkrail/contracts";
import { getLibraryIndexStore, getProjectIndexStore } from "./codeIndexDb";
import {
	ensureWorkspaceIndexed,
	getCodeIndexStatus,
	hasIndexedType,
	queryIndexedTypeMembers,
} from "./codeIndexer";
import {
	analyzeLocalScope,
	type ChainStep,
	memberKindLabel,
	type ResolvedType,
	resolveBindingType,
	resolveChainType,
	resolveStepUnwrap,
	splitChainWithCalls,
} from "./fallback";
import {
	cleanTypeName,
	extractFileDeclarations,
	type FunctionDecl,
	LSP_KIND,
	loadWorkspaceTypeCache,
	resolveTypeDecls,
	resolveTypeMembers,
	type TypeDecl,
	type TypeMember,
	unwrapCollectionElementType,
	unwrapDictionaryValueType,
} from "./workspaceTypes";

const MAX_HOVER_MEMBERS = 12;
const WORD_CHAR = /[A-Za-z0-9_$]/;

export interface SymbolHoverInput {
	workspaceRoot: string;
	languageId: string;
	path: string;
	text: string;
	line: number;
	character: number;
}

export interface SymbolTargetAtPosition {
	symbol: string;
	startColumn: number;
	endColumn: number;
	receiverSteps: ChainStep[];
}

/**
 * Extracts the identifier under the cursor AND the receiver chain immediately
 * preceding it (works mid-chain, e.g. hovering `Rates` in `firstRoom?.Rates?.FirstOrDefault()`).
 */
export function extractSymbolTargetAtPosition(
	text: string,
	line0: number,
	character0: number,
): SymbolTargetAtPosition | null {
	const lines = text.split(/\r?\n/);
	const lineText = lines[line0] ?? "";
	if (!lineText) return null;

	let start = Math.max(0, Math.min(lineText.length, character0));
	let end = start;
	// If cursor rests right on punctuation before an identifier, step left once
	if (
		start > 0 &&
		!WORD_CHAR.test(lineText[start] ?? "") &&
		WORD_CHAR.test(lineText[start - 1] ?? "")
	) {
		start -= 1;
		end = start;
	}
	if (!WORD_CHAR.test(lineText[start] ?? "")) return null;
	while (start > 0 && WORD_CHAR.test(lineText[start - 1] ?? "")) start -= 1;
	while (end < lineText.length && WORD_CHAR.test(lineText[end] ?? "")) end += 1;

	const symbol = lineText.slice(start, end);
	if (!symbol) return null;

	const before = lineText.slice(0, start);
	const memberMatch =
		/((?:\$?[A-Za-z_][\w]*(?:\([^()]*\))?)(?:(?:\?\.|\.|->|\?->|::)\$?[A-Za-z_][\w]*(?:\([^()]*\))?)*)(\?\.|\.|->|\?->|::)$/.exec(
			before,
		);
	const receiverSteps = memberMatch?.[1] ? splitChainWithCalls(memberMatch[1]) : [];

	return {
		symbol,
		startColumn: start + 1,
		endColumn: end + 1,
		receiverSteps,
	};
}

function typeKindLabel(kind: number): string {
	switch (kind) {
		case LSP_KIND.Interface:
			return "interface";
		case LSP_KIND.Struct:
			return "struct";
		case LSP_KIND.Enum:
			return "enum";
		case LSP_KIND.Module:
			return "module";
		default:
			return "class";
	}
}

function formatMembersPreview(
	members: readonly TypeMember[],
	limit = MAX_HOVER_MEMBERS,
): string | null {
	if (members.length === 0) return null;
	const shown = members.slice(0, limit).map((m) => {
		const kindTag = m.kind === LSP_KIND.Method || m.kind === LSP_KIND.Function ? "()" : "";
		const typeSuffix = m.rawType ? `: \`${m.rawType}\`` : "";
		return `- \`${m.name}${kindTag}\`${typeSuffix}`;
	});
	if (members.length > limit) {
		shown.push(`- *+${members.length - limit} more*`);
	}
	return shown.join("\n");
}

function findTypeDeclMeta(
	workspaceRoot: string,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>> | null,
): { decl: TypeDecl; packageName?: string | undefined; isExternal: boolean } | null {
	for (const t of activeSnapshot.types) {
		if (t.name === typeName) return { decl: t, isExternal: false };
	}
	if (cache) {
		const decl = resolveTypeDecls(cache, typeName, activeSnapshot)[0];
		if (decl) return { decl, isExternal: false };
	}
	try {
		const projectStore = getProjectIndexStore(workspaceRoot);
		const hit = projectStore.getTypeDecls(typeName)[0];
		if (hit) return { decl: hit, isExternal: false };
		for (const dep of projectStore.listDeps()) {
			const ls = getLibraryIndexStore(dep.libKey, dep.packageName);
			const libHit = ls.getTypeDecls(typeName)[0];
			if (libHit) return { decl: libHit, packageName: dep.packageName, isExternal: true };
		}
	} catch {}
	return null;
}

function resolveIndexedLocalType(
	workspaceRoot: string,
	name: string,
	scope: ReturnType<typeof analyzeLocalScope>,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	visiting: Set<string>,
): ResolvedType | null {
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
				const recvType = resolveIndexedLocalType(
					workspaceRoot,
					recvName,
					scope,
					activeSnapshot,
					visiting,
				)?.typeName;
				if (recvType) {
					const m = queryIndexedTypeMembers(workspaceRoot, recvType, activeSnapshot).find(
						(entry) => entry.name === local.callExpr?.funcName,
					);
					if (m?.typeName || m?.rawType) {
						return {
							...(m.typeName ? { typeName: m.typeName } : {}),
							...(m.rawType ? { rawType: m.rawType } : {}),
						};
					}
				}
			}
		}
		if (local.iterableChain?.[0]) {
			const target = resolveIndexedLocalType(
				workspaceRoot,
				local.iterableChain[0],
				scope,
				activeSnapshot,
				visiting,
			);
			const elem = unwrapCollectionElementType(target?.rawType ?? target?.typeName);
			if (elem) return { typeName: elem, rawType: elem };
		}
		if (local.dictValueChain?.[0]) {
			const target = resolveIndexedLocalType(
				workspaceRoot,
				local.dictValueChain[0],
				scope,
				activeSnapshot,
				visiting,
			);
			const valRaw = unwrapDictionaryValueType(target?.rawType);
			if (valRaw) {
				const valType = cleanTypeName(valRaw);
				return { rawType: valRaw, ...(valType ? { typeName: valType } : {}) };
			}
		}
		if (local.assignChain && local.assignChain.length > 0) {
			const headName = local.assignChain[0];
			if (!headName) return null;
			let cur = resolveIndexedLocalType(workspaceRoot, headName, scope, activeSnapshot, visiting);
			for (let i = 1; i < local.assignChain.length && cur?.typeName; i++) {
				const seg = local.assignChain[i];
				if (!seg) break;
				const next = queryIndexedTypeMembers(workspaceRoot, cur.typeName, activeSnapshot).find(
					(m) => m.name === seg,
				);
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
				const valType = cleanTypeName(valRaw);
				return { rawType: valRaw, ...(valType ? { typeName: valType } : {}) };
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
		const field = queryIndexedTypeMembers(
			workspaceRoot,
			scope.enclosingType.name,
			activeSnapshot,
		).find((m) => m.name === name);
		if (field?.typeName || field?.rawType) {
			return {
				...(field.typeName ? { typeName: field.typeName } : {}),
				...(field.rawType ? { rawType: field.rawType } : {}),
			};
		}
	}
	if (hasIndexedType(workspaceRoot, name)) {
		return { typeName: name, rawType: name };
	}
	return null;
}

function resolveReceiverType(
	steps: ChainStep[],
	workspaceRoot: string,
	scope: ReturnType<typeof analyzeLocalScope>,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>> | null,
): ResolvedType | null {
	if (steps.length === 0) return null;
	if (cache) {
		return resolveChainType(
			steps.map((s) => s.name),
			scope,
			cache,
			activeSnapshot,
			new Set(),
			steps,
		);
	}
	const head = steps[0];
	if (!head) return null;
	let current = resolveIndexedLocalType(workspaceRoot, head.name, scope, activeSnapshot, new Set());
	for (let i = 1; i < steps.length && current?.typeName; i++) {
		const step = steps[i];
		if (!step) break;
		const unwrapped = resolveStepUnwrap(current, step);
		if (unwrapped) {
			current = unwrapped;
			continue;
		}
		const member = queryIndexedTypeMembers(workspaceRoot, current.typeName, activeSnapshot).find(
			(m) => m.name === step.name,
		);
		if (!member?.typeName && !member?.rawType) return null;
		current = {
			...(member.typeName ? { typeName: member.typeName } : {}),
			...(member.rawType ? { rawType: member.rawType } : {}),
		};
	}
	return current;
}

function memberListOf(
	workspaceRoot: string,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>> | null,
): (TypeMember & { namespace?: string; packageName?: string; isExternal?: boolean })[] {
	return cache
		? resolveTypeMembers(cache, typeName, activeSnapshot)
		: queryIndexedTypeMembers(workspaceRoot, typeName, activeSnapshot);
}

function locFromDecl(
	path: string | undefined,
	line: number,
	isExternal?: boolean,
): IdeLocation | undefined {
	if (!path || isExternal) return undefined;
	return { path, line: Math.max(1, line), column: 1 };
}

function renderTypeAttributesSection(
	workspaceRoot: string,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[]; functions: FunctionDecl[] },
	cache: Awaited<ReturnType<typeof loadWorkspaceTypeCache>> | null,
): string | null {
	const members = memberListOf(workspaceRoot, typeName, activeSnapshot, cache);
	const preview = formatMembersPreview(members);
	if (!preview) return null;
	return `**${typeName} members**\n${preview}`;
}

export async function resolveSymbolHover(input: SymbolHoverInput): Promise<IdeHover | null> {
	const target = extractSymbolTargetAtPosition(input.text, input.line, input.character);
	if (!target) return null;

	const activeDecl = extractFileDeclarations(input.path, input.text);
	const activeSnapshot = { path: input.path, ...activeDecl };
	const scope = analyzeLocalScope(input.text, input.line, activeDecl.types);

	ensureWorkspaceIndexed(input.workspaceRoot);
	const indexReady = getCodeIndexStatus(input.workspaceRoot).typesCount > 0;
	const cache = indexReady ? null : await loadWorkspaceTypeCache(input.workspaceRoot);
	const range = {
		startLine: input.line + 1,
		startColumn: target.startColumn,
		endLine: input.line + 1,
		endColumn: target.endColumn,
	};

	// 1. Member access hover (e.g. hovering `Rates` in `firstRoom?.Rates?.FirstOrDefault()`)
	if (target.receiverSteps.length > 0) {
		const recvType = resolveReceiverType(
			target.receiverSteps,
			input.workspaceRoot,
			scope,
			activeSnapshot,
			cache,
		);
		if (recvType?.typeName) {
			const members = memberListOf(input.workspaceRoot, recvType.typeName, activeSnapshot, cache);
			const member = members.find((m) => m.name === target.symbol);
			if (member) {
				const ownerQual = member.namespace
					? `${member.namespace}.${recvType.typeName}`
					: recvType.typeName;
				const sections = [
					`\`\`\`${input.languageId}\n${member.signature}\n\`\`\``,
					`${memberKindLabel(member.kind)} in \`${ownerQual}\``,
				];
				if (member.doc && member.doc !== member.signature) {
					sections.push(member.doc);
				}
				const relatedType =
					unwrapCollectionElementType(member.rawType) ??
					member.typeName ??
					cleanTypeName(member.rawType);
				if (relatedType && relatedType !== recvType.typeName) {
					const attrs = renderTypeAttributesSection(
						input.workspaceRoot,
						relatedType,
						activeSnapshot,
						cache,
					);
					if (attrs) sections.push(attrs);
				}
				const location = locFromDecl(member.path, member.line, member.isExternal);
				return {
					markdown: sections.join("\n\n"),
					range,
					source: "index",
					...(location ? { location } : {}),
				};
			}
		}
	}

	// 2. Local variable or parameter hover (with inferred type + target type attributes!)
	const local = scope.locals.get(target.symbol);
	if (local && target.receiverSteps.length === 0) {
		const resolved = cache
			? resolveBindingType(local, scope, cache, activeSnapshot, new Set())
			: resolveIndexedLocalType(input.workspaceRoot, local.name, scope, activeSnapshot, new Set());
		const typeLabel = resolved?.rawType ?? resolved?.typeName;
		const roleLabel = local.kind === "param" ? "Parameter" : "Local variable";
		const header = typeLabel
			? `${roleLabel}: ${typeLabel} ${local.name}`
			: `${roleLabel}: ${local.name}`;
		const sections = [`\`\`\`${input.languageId}\n${header}\n\`\`\``];

		let location: IdeLocation | undefined;
		const inspectType = unwrapCollectionElementType(resolved?.rawType) ?? resolved?.typeName;
		if (inspectType) {
			const meta = findTypeDeclMeta(input.workspaceRoot, inspectType, activeSnapshot, cache);
			if (meta) {
				const kindWord = typeKindLabel(meta.decl.kind);
				const ns = meta.decl.namespace ? `in namespace \`${meta.decl.namespace}\`` : undefined;
				const pkg = meta.packageName ? `(${meta.packageName})` : undefined;
				sections.push([`\`${kindWord} ${meta.decl.name}\``, ns, pkg].filter(Boolean).join(" "));
				location = locFromDecl(meta.decl.path, meta.decl.line, meta.isExternal);
			}
			const attrs = renderTypeAttributesSection(
				input.workspaceRoot,
				inspectType,
				activeSnapshot,
				cache,
			);
			if (attrs) sections.push(attrs);
		}
		if (!location) {
			location = { path: input.path, line: Math.max(1, local.line), column: 1 };
		}
		return {
			markdown: sections.join("\n\n"),
			range,
			source: "index",
			location,
		};
	}

	// 3. Direct type / class / interface / struct / enum hover
	const typeMeta = findTypeDeclMeta(input.workspaceRoot, target.symbol, activeSnapshot, cache);
	if (typeMeta) {
		const kindWord = typeKindLabel(typeMeta.decl.kind);
		const sections = [`\`\`\`${input.languageId}\n${kindWord} ${typeMeta.decl.name}\n\`\`\``];
		if (typeMeta.decl.namespace) {
			sections.push(`in namespace \`${typeMeta.decl.namespace}\``);
		} else if (typeMeta.packageName) {
			sections.push(`from \`${typeMeta.packageName}\``);
		}
		const attrs = renderTypeAttributesSection(
			input.workspaceRoot,
			typeMeta.decl.name,
			activeSnapshot,
			cache,
		);
		if (attrs) sections.push(attrs);
		const location = locFromDecl(typeMeta.decl.path, typeMeta.decl.line, typeMeta.isExternal);
		return {
			markdown: sections.join("\n\n"),
			range,
			source: "index",
			...(location ? { location } : {}),
		};
	}

	// 4. Same-file function declaration
	const fn = activeDecl.functions.find((f) => f.name === target.symbol);
	if (fn) {
		return {
			markdown: `\`\`\`${input.languageId}\n${fn.signature}\n\`\`\``,
			range,
			source: "index",
			location: { path: input.path, line: Math.max(1, fn.line), column: 1 },
		};
	}

	return null;
}

export async function resolveSymbolDefinition(input: SymbolHoverInput): Promise<IdeLocation[]> {
	const target = extractSymbolTargetAtPosition(input.text, input.line, input.character);
	if (!target) return [];

	const activeDecl = extractFileDeclarations(input.path, input.text);
	const activeSnapshot = { path: input.path, ...activeDecl };
	const scope = analyzeLocalScope(input.text, input.line, activeDecl.types);

	ensureWorkspaceIndexed(input.workspaceRoot);
	const indexReady = getCodeIndexStatus(input.workspaceRoot).typesCount > 0;
	const cache = indexReady ? null : await loadWorkspaceTypeCache(input.workspaceRoot);

	// 1. Member definition (exact class/struct/interface member, e.g. `firstRoom?.Rates` -> `Room.Rates`)
	if (target.receiverSteps.length > 0) {
		const recvType = resolveReceiverType(
			target.receiverSteps,
			input.workspaceRoot,
			scope,
			activeSnapshot,
			cache,
		);
		if (recvType?.typeName) {
			const member = memberListOf(
				input.workspaceRoot,
				recvType.typeName,
				activeSnapshot,
				cache,
			).find((m) => m.name === target.symbol);
			const loc = member ? locFromDecl(member.path, member.line, member.isExternal) : undefined;
			if (loc) return [loc];
		}
	}

	// 2. Local variable: jump to declaration from usages; on declaration line, jump to its inferred type!
	const local = scope.locals.get(target.symbol);
	if (local && target.receiverSteps.length === 0) {
		if (input.line + 1 === local.line) {
			const resolved = cache
				? resolveBindingType(local, scope, cache, activeSnapshot, new Set())
				: resolveIndexedLocalType(
						input.workspaceRoot,
						local.name,
						scope,
						activeSnapshot,
						new Set(),
					);
			const typeName = unwrapCollectionElementType(resolved?.rawType) ?? resolved?.typeName;
			if (typeName) {
				const meta = findTypeDeclMeta(input.workspaceRoot, typeName, activeSnapshot, cache);
				const loc = meta ? locFromDecl(meta.decl.path, meta.decl.line, meta.isExternal) : undefined;
				if (loc) return [loc];
			}
		}
		return [{ path: input.path, line: Math.max(1, local.line), column: 1 }];
	}

	// 3. Direct type definition
	const typeMeta = findTypeDeclMeta(input.workspaceRoot, target.symbol, activeSnapshot, cache);
	const typeLoc = typeMeta
		? locFromDecl(typeMeta.decl.path, typeMeta.decl.line, typeMeta.isExternal)
		: undefined;
	if (typeLoc) return [typeLoc];

	// 4. Same-file function definition
	const fn = activeDecl.functions.find((f) => f.name === target.symbol);
	if (fn) {
		return [{ path: input.path, line: Math.max(1, fn.line), column: 1 }];
	}

	return [];
}
