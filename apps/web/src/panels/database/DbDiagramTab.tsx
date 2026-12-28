import "@xyflow/react/dist/style.css";
import "./diagram.css";
import {
	RiEditLine,
	RiKey2Line,
	RiLayoutGridLine,
	RiLinkM,
	RiPlayFill,
	RiRefreshLine,
	RiSearchLine,
	RiTableLine,
} from "@remixicon/react";
import type { DbConnectionListItem, DbSchemaInfo, DbTableInfo } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import {
	Background,
	Controls,
	type Edge,
	Handle,
	MiniMap,
	type Node,
	type NodeProps,
	Position,
	ReactFlow,
	useNodesState,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, getTransport } from "@/transport";
import { DbTableEditorDialog } from "./DbTableEditorDialog";
import {
	applySavedPositions,
	clearErPositions,
	computeErPositions,
	ER_LAYOUT_MODES,
	type ErLayoutMode,
	erTableId,
	loadErPositions,
	saveErPositions,
} from "./erLayouts";
import { DB_INPUT_CLASS, defaultSelectSql, openDbQueryTab } from "./shared";

interface TableNodeData extends Record<string, unknown> {
	table: DbTableInfo;
	selected: boolean;
}

type DbTableNode = Node<TableNodeData, "dbTable">;

function DbTableCardNode({ data }: NodeProps<DbTableNode>) {
	const { table, selected } = data;
	return (
		<div
			className={cn(
				"db-er-table-card w-[256px] overflow-hidden rounded-md",
				selected && "db-er-table-card--selected",
			)}
		>
			<Handle type="target" position={Position.Left} className="bg-control-border-active" />
			<div className="db-er-table-card__header flex items-center gap-6 px-12 py-6">
				<RiTableLine className="size-14 shrink-0 text-text-muted" />
				<span className="truncate text-text-default tr-text-ui">{table.name}</span>
				<span className="ml-auto text-text-subtle tr-text-metadata">{table.schema}</span>
			</div>
			<div className="flex max-h-[240px] flex-col overflow-y-auto py-4">
				{table.columns.slice(0, 14).map((col) => (
					<div
						key={col.name}
						className="flex items-center justify-between gap-8 px-12 py-2 tr-text-metadata"
					>
						<span className="flex min-w-0 items-center gap-4 truncate text-text-default">
							{col.isPrimaryKey ? (
								<RiKey2Line className="size-12 shrink-0 text-feedback-warning" />
							) : col.isForeignKey ? (
								<RiLinkM className="size-12 shrink-0 text-text-muted" />
							) : null}
							<span className="truncate">{col.name}</span>
						</span>
						<span className="shrink-0 text-text-subtle tr-code-text">{col.type}</span>
					</div>
				))}
				{table.columns.length > 14 && (
					<div className="px-12 py-2 text-text-subtle tr-text-metadata">
						+{table.columns.length - 14}
					</div>
				)}
			</div>
			<Handle type="source" position={Position.Right} className="bg-control-border-active" />
		</div>
	);
}

const NODE_TYPES = { dbTable: DbTableCardNode };

export function DbDiagramTab({
	workspaceId,
	connectionId: initialConnectionId,
	schema: initialSchema,
}: {
	workspaceId: string;
	tabId: string;
	connectionId: string;
	schema?: string;
}) {
	const t = useT();
	const [connections, setConnections] = useState<DbConnectionListItem[]>([]);
	const [connectionId, setConnectionId] = useState(initialConnectionId);
	const [schemaInfo, setSchemaInfo] = useState<DbSchemaInfo | null>(null);
	const [schemaFilter, setSchemaFilter] = useState(initialSchema ?? "");
	const [search, setSearch] = useState("");
	const [connectedOnly, setConnectedOnly] = useState(false);
	const [layoutMode, setLayoutMode] = useState<ErLayoutMode>("lr");
	const [layoutVersion, setLayoutVersion] = useState(0);
	const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
	const [editingTable, setEditingTable] = useState<DbTableInfo | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [nodes, setNodes, onNodesChange] = useNodesState<DbTableNode>([]);
	const positionsRef = useRef<Record<string, { x: number; y: number }>>({});

	const activeConnection = useMemo(
		() => connections.find((c) => c.profile.id === connectionId),
		[connections, connectionId],
	);

	const load = useCallback(async () => {
		if (!connectionId) return;
		setLoading(true);
		setError(null);
		try {
			const [list, info] = await Promise.all([
				getTransport().request("db.connection.list", {}),
				getTransport().request("db.schema.inspect", {
					id: connectionId,
					...(schemaFilter ? { schema: schemaFilter } : {}),
				}),
			]);
			setConnections(list);
			setSchemaInfo(info);
			positionsRef.current = loadErPositions(connectionId);
		} catch (err) {
			setError(errorText(err));
		} finally {
			setLoading(false);
		}
	}, [connectionId, schemaFilter]);

	useEffect(() => {
		void load();
	}, [load]);

	const visibleTables = useMemo(() => {
		if (!schemaInfo) return [];
		const q = search.trim().toLowerCase();
		let tables = schemaInfo.tables;
		if (schemaFilter) tables = tables.filter((tbl) => tbl.schema === schemaFilter);
		if (q) tables = tables.filter((tbl) => tbl.name.toLowerCase().includes(q));
		if (connectedOnly && selectedTableId) {
			const neighbors = new Set<string>([selectedTableId]);
			for (const fk of schemaInfo.foreignKeys) {
				const from = erTableId(fk.fromSchema, fk.fromTable);
				const to = erTableId(fk.toSchema, fk.toTable);
				if (from === selectedTableId) neighbors.add(to);
				if (to === selectedTableId) neighbors.add(from);
			}
			tables = tables.filter((tbl) => neighbors.has(erTableId(tbl.schema, tbl.name)));
		}
		return tables;
	}, [schemaInfo, schemaFilter, search, connectedOnly, selectedTableId]);

	const visibleIds = useMemo(
		() => new Set(visibleTables.map((tbl) => erTableId(tbl.schema, tbl.name))),
		[visibleTables],
	);

	const edges = useMemo<Edge[]>(() => {
		if (!schemaInfo) return [];
		return schemaInfo.foreignKeys
			.filter(
				(fk) =>
					visibleIds.has(erTableId(fk.fromSchema, fk.fromTable)) &&
					visibleIds.has(erTableId(fk.toSchema, fk.toTable)),
			)
			.map((fk, idx) => {
				const source = erTableId(fk.fromSchema, fk.fromTable);
				const target = erTableId(fk.toSchema, fk.toTable);
				const highlighted = selectedTableId === source || selectedTableId === target;
				return {
					id: `${fk.name}-${idx}`,
					source,
					target,
					type: "smoothstep",
					label: fk.fromColumn,
					animated: highlighted,
				};
			});
	}, [schemaInfo, visibleIds, selectedTableId]);

	// Recompute node positions whenever schema, filter, or layout mode changes.
	useEffect(() => {
		if (!schemaInfo) {
			setNodes([]);
			return;
		}
		const computed = computeErPositions(visibleTables, edges, schemaInfo.foreignKeys, layoutMode);
		const baseNodes: DbTableNode[] = visibleTables.map((table) => {
			const id = erTableId(table.schema, table.name);
			return {
				id,
				type: "dbTable",
				position: computed[id] ?? { x: 0, y: 0 },
				draggable: true,
				data: { table, selected: selectedTableId === id },
			};
		});
		setNodes(applySavedPositions(baseNodes, positionsRef.current));
	}, [schemaInfo, visibleTables, edges, layoutMode, layoutVersion, selectedTableId, setNodes]);

	// Keep selection styling in sync without resetting dragged positions.
	const applyLayoutMode = (next: ErLayoutMode) => {
		setLayoutMode(next);
		clearErPositions(connectionId);
		positionsRef.current = {};
		setLayoutVersion((v) => v + 1);
	};

	const handleNodeDragStop = useCallback(
		(_event: unknown, node: DbTableNode) => {
			const next = { ...positionsRef.current, [node.id]: node.position };
			positionsRef.current = next;
			saveErPositions(connectionId, next);
		},
		[connectionId],
	);

	const selectedTable = useMemo(
		() => visibleTables.find((tbl) => erTableId(tbl.schema, tbl.name) === selectedTableId) ?? null,
		[visibleTables, selectedTableId],
	);

	const layoutLabel = (mode: ErLayoutMode) => {
		switch (mode) {
			case "lr":
				return t("db.diagram.layoutLr");
			case "tb":
				return t("db.diagram.layoutTb");
			case "hex":
				return t("db.diagram.layoutHex");
			case "cols-asc":
				return t("db.diagram.layoutColsAsc");
			case "cols-desc":
				return t("db.diagram.layoutColsDesc");
			case "rels-desc":
				return t("db.diagram.layoutRelsDesc");
		}
	};

	return (
		<div className="flex h-full min-h-0 flex-col bg-container-workspace-bg">
			<div className="flex flex-wrap items-center gap-6 border-b border-border-muted px-12 py-8">
				<select
					className={cn(DB_INPUT_CLASS, "w-[170px] shrink-0")}
					value={connectionId}
					onChange={(e) => {
						setConnectionId(e.target.value);
						setSelectedTableId(null);
					}}
				>
					{connections.map(({ profile }) => (
						<option key={profile.id} value={profile.id}>
							{profile.name}
						</option>
					))}
				</select>
				{schemaInfo && schemaInfo.schemas.length > 1 && (
					<select
						className={cn(DB_INPUT_CLASS, "h-control-s w-auto")}
						value={schemaFilter}
						onChange={(e) => setSchemaFilter(e.target.value)}
					>
						<option value="">{t("db.diagram.allSchemas")}</option>
						{schemaInfo.schemas.map((s) => (
							<option key={s} value={s}>
								{s}
							</option>
						))}
					</select>
				)}
				<div className="relative flex items-center">
					<RiSearchLine className="pointer-events-none absolute left-8 size-12 text-text-subtle" />
					<input
						className={cn(DB_INPUT_CLASS, "h-control-s w-[140px] pl-24")}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						placeholder={t("db.diagram.filterTables")}
					/>
				</div>
				<Button
					variant={connectedOnly ? "primary" : "outline"}
					size="s"
					disabled={!selectedTableId}
					onClick={() => setConnectedOnly((v) => !v)}
				>
					{t("db.diagram.connectedOnly")}
				</Button>
				<select
					className={cn(DB_INPUT_CLASS, "h-control-s w-auto")}
					value={layoutMode}
					onChange={(e) => applyLayoutMode(e.target.value as ErLayoutMode)}
				>
					{ER_LAYOUT_MODES.map((mode) => (
						<option key={mode} value={mode}>
							{layoutLabel(mode)}
						</option>
					))}
				</select>
				<IconButton
					variant="ghost"
					size="s"
					icon={RiLayoutGridLine}
					label={t("db.diagram.resetLayout")}
					onClick={() => applyLayoutMode(layoutMode)}
				/>
				<IconButton
					variant="ghost"
					size="s"
					icon={RiRefreshLine}
					label={t("db.action.refresh")}
					disabled={loading}
					onClick={() => void load()}
				/>
				<span className="ml-auto text-text-subtle tr-text-metadata">
					{t("db.diagram.counts", {
						tables: visibleTables.length,
						relations: edges.length,
					})}
				</span>
			</div>

			{error && (
				<div className="border-b border-feedback-error px-12 py-8 text-feedback-error tr-text-metadata">
					{error}
				</div>
			)}

			<div className="flex min-h-0 flex-1 overflow-hidden">
				<div className="thinkrail-db-flow relative min-h-0 flex-1">
					<ReactFlow
						nodes={nodes}
						edges={edges}
						nodeTypes={NODE_TYPES}
						nodesDraggable
						onNodesChange={onNodesChange}
						onNodeDragStop={handleNodeDragStop}
						fitView
						onNodeClick={(_event, node) => setSelectedTableId(node.id)}
						onPaneClick={() => setSelectedTableId(null)}
					>
						<Background color="var(--border-default)" gap={20} size={1.2} />
						<Controls />
						<MiniMap
							nodeColor="var(--control-border-active)"
							nodeStrokeColor="var(--text-subtle)"
							maskColor="color-mix(in srgb, var(--db-er-canvas-bg) 72%, transparent)"
						/>
					</ReactFlow>
				</div>

				{selectedTable && activeConnection && (
					<div className="flex w-[280px] shrink-0 flex-col gap-12 overflow-y-auto border-l border-border-muted bg-container-elevated-bg p-12">
						<div className="flex flex-col gap-8">
							<div className="min-w-0">
								<div className="truncate text-text-default tr-text-ui">{selectedTable.name}</div>
								<div className="text-text-subtle tr-text-metadata">{selectedTable.schema}</div>
							</div>
							<div className="flex items-center gap-6">
								<Button
									variant="primary"
									size="s"
									onClick={() =>
										openDbQueryTab({
											workspaceId,
											connectionId: activeConnection.profile.id,
											connectionName: selectedTable.name,
											initialSql: defaultSelectSql(activeConnection.profile.engine, selectedTable),
										})
									}
								>
									<RiPlayFill className="size-12" />
									{t("db.action.query")}
								</Button>
								{activeConnection.profile.engine !== "redis" && selectedTable.kind === "table" && (
									<Button variant="outline" size="s" onClick={() => setEditingTable(selectedTable)}>
										<RiEditLine className="size-12" />
										{t("db.action.modifyTable")}
									</Button>
								)}
							</div>
						</div>

						<div className="flex flex-col gap-4">
							<div className="text-text-muted tr-text-metadata">{t("db.diagram.columns")}</div>
							{selectedTable.columns.map((col) => (
								<div
									key={col.name}
									className="flex items-center justify-between gap-8 rounded-sm px-6 py-4 tr-text-metadata hover:bg-control-bg-hovered"
								>
									<span className="flex min-w-0 items-center gap-4 truncate text-text-default">
										{col.isPrimaryKey && (
											<RiKey2Line className="size-12 shrink-0 text-feedback-warning" />
										)}
										{col.isForeignKey && <RiLinkM className="size-12 shrink-0 text-text-muted" />}
										<span className="truncate">{col.name}</span>
									</span>
									<span className="shrink-0 text-text-subtle tr-code-text">{col.type}</span>
								</div>
							))}
						</div>

						{selectedTable.foreignKeys.length > 0 && (
							<div className="flex flex-col gap-4">
								<div className="text-text-muted tr-text-metadata">{t("db.diagram.relations")}</div>
								{selectedTable.foreignKeys.map((fk) => (
									<button
										key={fk.name}
										type="button"
										onClick={() => setSelectedTableId(erTableId(fk.toSchema, fk.toTable))}
										className="flex flex-col rounded-sm border border-border-muted p-6 text-left tr-text-metadata hover:bg-control-bg-hovered"
									>
										<span className="text-text-default tr-code-text">{fk.fromColumn}</span>
										<span className="text-text-subtle">
											→ {fk.toSchema}.{fk.toTable}.{fk.toColumn}
										</span>
									</button>
								))}
							</div>
						)}
					</div>
				)}
			</div>

			{activeConnection && (
				<DbTableEditorDialog
					open={editingTable !== null}
					connectionId={activeConnection.profile.id}
					engine={activeConnection.profile.engine}
					table={editingTable}
					onClose={() => setEditingTable(null)}
					onApplied={() => void load()}
				/>
			)}
		</div>
	);
}
