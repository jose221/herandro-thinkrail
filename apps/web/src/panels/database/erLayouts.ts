import { Graph, layout } from "@dagrejs/dagre";
import type { DbForeignKey, DbTableInfo } from "@thinkrail/contracts";
import type { Edge, Node } from "@xyflow/react";

export type ErLayoutMode = "lr" | "tb" | "hex" | "cols-asc" | "cols-desc" | "rels-desc";

export const ER_LAYOUT_MODES: readonly ErLayoutMode[] = [
	"lr",
	"tb",
	"hex",
	"cols-asc",
	"cols-desc",
	"rels-desc",
];

export const ER_CARD_WIDTH = 256;

export function erTableId(schema: string, name: string): string {
	return `${schema}.${name}`;
}

export function erCardHeight(table: DbTableInfo): number {
	return Math.min(280, 44 + Math.min(table.columns.length, 14) * 20);
}

export type ErSavedPositions = Record<string, { x: number; y: number }>;

function positionsKey(connectionId: string): string {
	return `thinkrail:db:er-pos:${connectionId}`;
}

export function loadErPositions(connectionId: string): ErSavedPositions {
	try {
		const raw = globalThis.localStorage?.getItem(positionsKey(connectionId));
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		return parsed as ErSavedPositions;
	} catch {
		return {};
	}
}

export function saveErPositions(connectionId: string, positions: ErSavedPositions): void {
	try {
		globalThis.localStorage?.setItem(positionsKey(connectionId), JSON.stringify(positions));
	} catch {
		// Storage unavailable — ignore.
	}
}

export function clearErPositions(connectionId: string): void {
	try {
		globalThis.localStorage?.removeItem(positionsKey(connectionId));
	} catch {
		// Storage unavailable — ignore.
	}
}

export function computeErPositions(
	tables: DbTableInfo[],
	edges: Edge[],
	foreignKeys: DbForeignKey[],
	mode: ErLayoutMode,
): ErSavedPositions {
	const result: ErSavedPositions = {};
	if (tables.length === 0) return result;

	if (mode === "lr" || mode === "tb") {
		const g = new Graph();
		g.setDefaultEdgeLabel(() => ({}));
		g.setGraph({ rankdir: mode === "lr" ? "LR" : "TB", nodesep: 48, ranksep: 96 });
		for (const table of tables) {
			g.setNode(erTableId(table.schema, table.name), {
				width: ER_CARD_WIDTH,
				height: erCardHeight(table),
			});
		}
		for (const edge of edges) {
			g.setEdge(edge.source, edge.target);
		}
		layout(g);
		for (const table of tables) {
			const id = erTableId(table.schema, table.name);
			const pos = g.node(id);
			const h = erCardHeight(table);
			result[id] = { x: (pos?.x ?? 0) - ER_CARD_WIDTH / 2, y: (pos?.y ?? 0) - h / 2 };
		}
		return result;
	}

	if (mode === "hex") {
		// Honeycomb / hexagonal ring placement centered around hub tables.
		const cols = Math.max(2, Math.ceil(Math.sqrt(tables.length)));
		const xStep = ER_CARD_WIDTH + 96;
		const yStep = 260;
		const relationDegree = new Map<string, number>();
		for (const fk of foreignKeys) {
			const from = erTableId(fk.fromSchema, fk.fromTable);
			const to = erTableId(fk.toSchema, fk.toTable);
			relationDegree.set(from, (relationDegree.get(from) ?? 0) + 1);
			relationDegree.set(to, (relationDegree.get(to) ?? 0) + 1);
		}
		const ordered = [...tables].sort((a, b) => {
			const da = relationDegree.get(erTableId(a.schema, a.name)) ?? 0;
			const db = relationDegree.get(erTableId(b.schema, b.name)) ?? 0;
			return db - da || a.name.localeCompare(b.name);
		});
		for (let i = 0; i < ordered.length; i += 1) {
			const table = ordered[i];
			if (!table) continue;
			const row = Math.floor(i / cols);
			const col = i % cols;
			const hexOffset = row % 2 === 1 ? xStep / 2 : 0;
			result[erTableId(table.schema, table.name)] = {
				x: col * xStep + hexOffset,
				y: row * yStep,
			};
		}
		return result;
	}

	// Sorted grid modes: fewest columns, most columns, or most relations.
	const relationDegree = new Map<string, number>();
	for (const fk of foreignKeys) {
		const from = erTableId(fk.fromSchema, fk.fromTable);
		const to = erTableId(fk.toSchema, fk.toTable);
		relationDegree.set(from, (relationDegree.get(from) ?? 0) + 1);
		relationDegree.set(to, (relationDegree.get(to) ?? 0) + 1);
	}

	const sorted = [...tables].sort((a, b) => {
		if (mode === "cols-asc") {
			return a.columns.length - b.columns.length || a.name.localeCompare(b.name);
		}
		if (mode === "cols-desc") {
			return b.columns.length - a.columns.length || a.name.localeCompare(b.name);
		}
		const da = relationDegree.get(erTableId(a.schema, a.name)) ?? 0;
		const db = relationDegree.get(erTableId(b.schema, b.name)) ?? 0;
		return db - da || a.name.localeCompare(b.name);
	});

	const cols = Math.max(2, Math.ceil(Math.sqrt(sorted.length)));
	const xStep = ER_CARD_WIDTH + 64;
	let rowY = 0;
	for (let rowStart = 0; rowStart < sorted.length; rowStart += cols) {
		const slice = sorted.slice(rowStart, rowStart + cols);
		let maxHeight = 0;
		for (let c = 0; c < slice.length; c += 1) {
			const table = slice[c];
			if (!table) continue;
			const h = erCardHeight(table);
			if (h > maxHeight) maxHeight = h;
			result[erTableId(table.schema, table.name)] = { x: c * xStep, y: rowY };
		}
		rowY += maxHeight + 56;
	}
	return result;
}

export function applySavedPositions<T extends Node>(nodes: T[], saved: ErSavedPositions): T[] {
	return nodes.map((node) => {
		const pos = saved[node.id];
		return pos ? { ...node, position: pos } : node;
	});
}
