import { RiAddLine, RiCloseLine, RiDeleteBinLine, RiTableLine } from "@remixicon/react";
import type { DbEngine, DbTableInfo } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Switch } from "@thinkrail/ui/switch";
import { cn } from "@thinkrail/ui/utils";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { buildModifyTableSql, type ColumnDraft, type IndexDraft } from "./ddlBuilder";
import { DB_INPUT_CLASS, DB_TEXTAREA_CLASS } from "./shared";

interface DbTableEditorDialogProps {
	open: boolean;
	connectionId: string;
	engine: DbEngine;
	table: DbTableInfo | null;
	onClose: () => void;
	onApplied: () => void;
}

type EditorTab = "columns" | "indexes" | "comment" | "sql";

export function DbTableEditorDialog({
	open,
	connectionId,
	engine,
	table,
	onClose,
	onApplied,
}: DbTableEditorDialogProps) {
	const t = useT();
	const [activeTab, setActiveTab] = useState<EditorTab>("columns");
	const [columns, setColumns] = useState<ColumnDraft[]>([]);
	const [indexesToAdd, setIndexesToAdd] = useState<IndexDraft[]>([]);
	const [indexesToDrop, setIndexesToDrop] = useState<string[]>([]);
	const [newIdxName, setNewIdxName] = useState("");
	const [newIdxCols, setNewIdxCols] = useState("");
	const [newIdxUnique, setNewIdxUnique] = useState(false);
	const [tableComment, setTableComment] = useState("");
	const [applying, setApplying] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open || !table) return;
		setActiveTab("columns");
		setColumns(
			table.columns.map((c) => ({
				originalName: c.name,
				name: c.name,
				type: c.type,
				nullable: c.nullable,
				defaultValue: c.defaultValue ?? "",
				comment: "",
			})),
		);
		setIndexesToAdd([]);
		setIndexesToDrop([]);
		setNewIdxName("");
		setNewIdxCols("");
		setNewIdxUnique(false);
		setTableComment("");
		setError(null);
	}, [open, table]);

	const statements = useMemo(() => {
		if (!table) return [];
		return buildModifyTableSql({
			engine,
			table,
			tableComment,
			columns,
			indexesToAdd,
			indexesToDrop,
		});
	}, [engine, table, tableComment, columns, indexesToAdd, indexesToDrop]);

	if (!open || !table) return null;

	const updateColumn = (idx: number, patch: Partial<ColumnDraft>) => {
		setColumns((prev) => prev.map((col, i) => (i === idx ? { ...col, ...patch } : col)));
	};

	const addColumn = () => {
		setColumns((prev) => [
			...prev,
			{
				name: "",
				type: engine === "postgres" ? "text" : "VARCHAR(255)",
				nullable: true,
				defaultValue: "",
				comment: "",
			},
		]);
	};

	const addIndex = () => {
		const cols = newIdxCols
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		if (!newIdxName.trim() || cols.length === 0) return;
		setIndexesToAdd((prev) => [
			...prev,
			{ name: newIdxName.trim(), columns: cols, unique: newIdxUnique },
		]);
		setNewIdxName("");
		setNewIdxCols("");
		setNewIdxUnique(false);
	};

	const handleApply = async () => {
		if (statements.length === 0) return;
		setApplying(true);
		setError(null);
		try {
			for (const sql of statements) {
				await getTransport().request("db.query.run", { id: connectionId, sql });
			}
			toast.success(t("db.tableEditor.applied", { count: statements.length }));
			onApplied();
			onClose();
		} catch (err) {
			setError(errorText(err));
		} finally {
			setApplying(false);
		}
	};

	return createPortal(
		<div
			data-testid="db-table-editor-dialog"
			className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-16"
		>
			<div className="flex max-h-[85vh] w-full max-w-[780px] flex-col overflow-hidden rounded-lg border border-border-default bg-container-elevated-bg">
				<div className="flex items-center justify-between border-b border-border-muted px-16 py-12">
					<div className="flex items-center gap-8">
						<RiTableLine className="size-16 text-text-muted" />
						<h2 className="text-text-default tr-text-ui">
							{t("db.tableEditor.title", { name: `${table.schema}.${table.name}` })}
						</h2>
					</div>
					<IconButton
						type="button"
						variant="ghost"
						size="s"
						icon={RiCloseLine}
						label={t("db.action.close")}
						onClick={onClose}
					/>
				</div>

				<div className="flex items-center gap-4 border-b border-border-muted px-16 py-6">
					{(["columns", "indexes", "comment", "sql"] as const).map((tab) => (
						<button
							key={tab}
							type="button"
							onClick={() => setActiveTab(tab)}
							className={cn(
								"rounded-sm px-8 py-4 tr-text-metadata transition-colors",
								activeTab === tab
									? "bg-control-bg-hovered text-text-default"
									: "text-text-muted hover:text-text-default",
							)}
						>
							{tab === "columns"
								? t("db.tableEditor.tabColumns")
								: tab === "indexes"
									? t("db.tableEditor.tabIndexes")
									: tab === "comment"
										? t("db.tableEditor.tabComment")
										: t("db.tableEditor.tabSql", { count: statements.length })}
						</button>
					))}
				</div>

				<div className="flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto p-16">
					{activeTab === "columns" && (
						<div className="flex flex-col gap-8">
							{engine === "sqlite" && (
								<div className="rounded-md border border-border-muted bg-container-workspace-bg px-12 py-8 text-text-muted tr-text-metadata">
									{t("db.tableEditor.sqliteHint")}
								</div>
							)}
							{columns.map((col, idx) => (
								<div
									key={col.originalName ?? `new-${idx}`}
									className={cn(
										"grid grid-cols-1 gap-6 rounded-md border border-border-muted bg-container-workspace-bg p-8 sm:grid-cols-[1fr_130px_1fr_auto_auto]",
										col.isDeleted && "opacity-50",
									)}
								>
									<input
										className={cn(DB_INPUT_CLASS, "h-control-s")}
										disabled={Boolean(col.isDeleted)}
										value={col.name}
										onChange={(e) => updateColumn(idx, { name: e.target.value })}
										placeholder={t("db.tableEditor.colName")}
									/>
									<input
										className={cn(DB_INPUT_CLASS, "h-control-s")}
										disabled={Boolean(col.isDeleted)}
										value={col.type}
										onChange={(e) => updateColumn(idx, { type: e.target.value })}
										placeholder={t("db.tableEditor.colType")}
									/>
									<input
										className={cn(DB_INPUT_CLASS, "h-control-s")}
										disabled={Boolean(col.isDeleted)}
										value={col.defaultValue}
										onChange={(e) => updateColumn(idx, { defaultValue: e.target.value })}
										placeholder={t("db.tableEditor.colDefault")}
									/>
									<div className="flex items-center gap-4 px-4">
										<Switch
											checked={col.nullable}
											label={t("db.tableEditor.colNullable")}
											disabled={Boolean(col.isDeleted)}
											onCheckedChange={(v) => updateColumn(idx, { nullable: v })}
										/>
										<span className="text-text-subtle tr-text-metadata">
											{t("db.tableEditor.colNullableShort")}
										</span>
									</div>
									<IconButton
										type="button"
										variant="ghost"
										size="s"
										icon={RiDeleteBinLine}
										label={t("db.action.delete")}
										onClick={() => {
											if (!col.originalName) {
												setColumns((prev) => prev.filter((_, i) => i !== idx));
											} else {
												updateColumn(idx, { isDeleted: !col.isDeleted });
											}
										}}
									/>
									{(engine === "postgres" || engine === "mysql") && !col.isDeleted && (
										<input
											className={cn(DB_INPUT_CLASS, "h-control-s sm:col-span-5")}
											value={col.comment}
											onChange={(e) => updateColumn(idx, { comment: e.target.value })}
											placeholder={t("db.tableEditor.colComment")}
										/>
									)}
								</div>
							))}
							<div>
								<Button type="button" variant="outline" size="s" onClick={addColumn}>
									<RiAddLine className="size-12" />
									{t("db.tableEditor.addColumn")}
								</Button>
							</div>
						</div>
					)}

					{activeTab === "indexes" && (
						<div className="flex flex-col gap-12">
							<div className="flex flex-col gap-6">
								{table.indexes.map((idx) => {
									const dropped = indexesToDrop.includes(idx.name);
									return (
										<div
											key={idx.name}
											className={cn(
												"flex items-center justify-between gap-8 rounded-md border border-border-muted bg-container-workspace-bg px-12 py-8 tr-text-metadata",
												dropped && "opacity-50",
											)}
										>
											<div className="min-w-0">
												<div className="truncate text-text-default tr-code-text">{idx.name}</div>
												<div className="text-text-subtle">
													{idx.columns.join(", ")}
													{idx.unique ? ` · ${t("db.tableEditor.unique")}` : ""}
												</div>
											</div>
											<Button
												type="button"
												variant="ghost"
												size="s"
												onClick={() =>
													setIndexesToDrop((prev) =>
														dropped ? prev.filter((n) => n !== idx.name) : [...prev, idx.name],
													)
												}
											>
												{dropped ? t("db.tableEditor.undo") : t("db.action.delete")}
											</Button>
										</div>
									);
								})}
								{indexesToAdd.map((idx, i) => (
									<div
										key={`add-${idx.name}-${i}`}
										className="flex items-center justify-between gap-8 rounded-md border border-feedback-success bg-container-workspace-bg px-12 py-8 tr-text-metadata"
									>
										<div className="min-w-0">
											<div className="truncate text-text-default tr-code-text">+ {idx.name}</div>
											<div className="text-text-subtle">
												{idx.columns.join(", ")}
												{idx.unique ? ` · ${t("db.tableEditor.unique")}` : ""}
											</div>
										</div>
										<Button
											type="button"
											variant="ghost"
											size="s"
											onClick={() => setIndexesToAdd((prev) => prev.filter((_, j) => j !== i))}
										>
											{t("db.action.delete")}
										</Button>
									</div>
								))}
							</div>

							<div className="grid grid-cols-1 gap-8 rounded-md border border-border-muted bg-container-workspace-bg p-12 sm:grid-cols-[1fr_1fr_auto_auto]">
								<input
									className={cn(DB_INPUT_CLASS, "h-control-s")}
									value={newIdxName}
									onChange={(e) => setNewIdxName(e.target.value)}
									placeholder={t("db.tableEditor.indexName")}
								/>
								<input
									className={cn(DB_INPUT_CLASS, "h-control-s")}
									value={newIdxCols}
									onChange={(e) => setNewIdxCols(e.target.value)}
									placeholder={t("db.tableEditor.indexColumns")}
								/>
								<div className="flex items-center gap-4">
									<Switch
										checked={newIdxUnique}
										label={t("db.tableEditor.unique")}
										onCheckedChange={setNewIdxUnique}
									/>
									<span className="text-text-subtle tr-text-metadata">
										{t("db.tableEditor.unique")}
									</span>
								</div>
								<Button type="button" variant="outline" size="s" onClick={addIndex}>
									<RiAddLine className="size-12" />
									{t("db.tableEditor.addIndex")}
								</Button>
							</div>
						</div>
					)}

					{activeTab === "comment" && (
						<div className="flex flex-col gap-8">
							<span className="text-text-muted tr-text-metadata">
								{t("db.tableEditor.tableCommentLabel")}
							</span>
							<textarea
								className={cn(DB_TEXTAREA_CLASS, "h-[120px] resize-y")}
								value={tableComment}
								onChange={(e) => setTableComment(e.target.value)}
								placeholder={t("db.tableEditor.tableCommentPlaceholder")}
							/>
						</div>
					)}

					{activeTab === "sql" && (
						<pre className="min-h-[160px] overflow-auto rounded-md border border-border-muted bg-container-workspace-bg p-12 text-text-default tr-code-text">
							{statements.length > 0 ? statements.join("\n\n") : t("db.tableEditor.noChanges")}
						</pre>
					)}

					{error && (
						<div className="rounded-md border border-feedback-error px-12 py-8 text-feedback-error tr-text-metadata">
							{error}
						</div>
					)}
				</div>

				<div className="flex items-center justify-between border-t border-border-muted px-16 py-12">
					<span className="text-text-subtle tr-text-metadata">
						{t("db.tableEditor.pendingStatements", { count: statements.length })}
					</span>
					<div className="flex items-center gap-8">
						<Button type="button" variant="ghost" size="m" onClick={onClose}>
							{t("db.action.cancel")}
						</Button>
						<Button
							type="button"
							variant="primary"
							size="m"
							disabled={applying || statements.length === 0}
							onClick={() => void handleApply()}
						>
							{applying ? t("db.tableEditor.applying") : t("db.tableEditor.apply")}
						</Button>
					</div>
				</div>
			</div>
		</div>,
		document.body,
	);
}
