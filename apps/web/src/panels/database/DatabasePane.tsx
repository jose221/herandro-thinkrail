import {
	RiAddLine,
	RiArrowDownSLine,
	RiArrowRightSLine,
	RiCodeSSlashLine,
	RiDatabase2Line,
	RiDeleteBinLine,
	RiEditLine,
	RiEyeLine,
	RiFileCopyLine,
	RiGitForkLine,
	RiGitMergeLine,
	RiKey2Line,
	RiLinkM,
	RiLockLine,
	RiPlugLine,
	RiRefreshLine,
	RiServerLine,
	RiShutDownLine,
	RiTableLine,
} from "@remixicon/react";
import type {
	DbConnectionListItem,
	DbConnectionProfile,
	DbEngine,
	DbSchemaInfo,
	DbTableInfo,
} from "@thinkrail/contracts";
import {
	DATABASE_PROTOCOL_VERSION,
	DB_ENVIRONMENT_LABELS,
	type DbEnvironment,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@thinkrail/ui/context-menu";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useState } from "react";
import { copyText } from "@/lib";
import { toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";
import { ConfirmDialog } from "../ConfirmDialog";
import { DbConnectionDialog } from "./DbConnectionDialog";
import { DbSchemaDiffDialog } from "./DbSchemaDiffDialog";
import { DbTableEditorDialog } from "./DbTableEditorDialog";
import { defaultCountSql, defaultJoinSql } from "./queryTools";
import { DB_ENGINE_SHORT, defaultSelectSql, openDbDiagramTab, openDbQueryTab } from "./shared";

const ENV_BADGE_CLASS: Record<DbEnvironment, string> = {
	local: "bg-control-bg text-text-muted",
	dev: "bg-primary-subtle text-primary",
	staging: "bg-feedback-warning-subtle text-feedback-warning",
	prod: "bg-feedback-error-subtle text-feedback-error",
};

export function DatabasePane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((s) => s.protocolVersion);
	const supported = protocolVersion !== null && protocolVersion >= DATABASE_PROTOCOL_VERSION;
	const [items, setItems] = useState<DbConnectionListItem[]>([]);
	const [schemas, setSchemas] = useState<Record<string, DbSchemaInfo>>({});
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
	const [loadingId, setLoadingId] = useState<string | null>(null);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [diffOpen, setDiffOpen] = useState(false);
	const [editing, setEditing] = useState<DbConnectionProfile | null>(null);
	const [deleting, setDeleting] = useState<DbConnectionProfile | null>(null);
	const [editingTable, setEditingTable] = useState<{
		connectionId: string;
		engine: DbEngine;
		table: DbTableInfo;
	} | null>(null);

	const loadList = useCallback(async () => {
		if (!supported) return;
		try {
			// Strict lazy mode: only list saved profiles, never auto-connect on mount.
			const list = await getTransport().request("db.connection.list", {});
			setItems(list);
		} catch (err) {
			toast.error(errorText(err));
		}
	}, [supported]);

	useEffect(() => {
		void loadList();
	}, [loadList]);

	const toggleConnection = async (item: DbConnectionListItem) => {
		const id = item.profile.id;
		if (expanded[id]) {
			setExpanded((prev) => ({ ...prev, [id]: false }));
			return;
		}
		setExpanded((prev) => ({ ...prev, [id]: true }));
		if (schemas[id]) return;

		setLoadingId(id);
		try {
			const info = await getTransport().request("db.schema.inspect", { id });
			setSchemas((prev) => ({ ...prev, [id]: info }));
			await loadList();
		} catch (err) {
			toast.error(errorText(err));
			setExpanded((prev) => ({ ...prev, [id]: false }));
		} finally {
			setLoadingId(null);
		}
	};

	const refreshSchema = async (id: string) => {
		setLoadingId(id);
		try {
			const info = await getTransport().request("db.schema.inspect", { id });
			setSchemas((prev) => ({ ...prev, [id]: info }));
			setExpanded((prev) => ({ ...prev, [id]: true }));
			await loadList();
		} catch (err) {
			toast.error(errorText(err));
		} finally {
			setLoadingId(null);
		}
	};

	const disconnectOne = async (id: string) => {
		try {
			await getTransport().request("db.connection.disconnect", { id });
			setExpanded((prev) => ({ ...prev, [id]: false }));
			await loadList();
		} catch (err) {
			toast.error(errorText(err));
		}
	};

	const disconnectAll = async () => {
		try {
			await getTransport().request("db.connection.disconnectAll", {});
			setExpanded({});
			await loadList();
		} catch (err) {
			toast.error(errorText(err));
		}
	};

	const confirmDelete = async () => {
		if (!deleting) return;
		try {
			await getTransport().request("db.connection.delete", { id: deleting.id });
			setSchemas((prev) => {
				const next = { ...prev };
				delete next[deleting.id];
				return next;
			});
			setDeleting(null);
			await loadList();
		} catch (err) {
			toast.error(errorText(err));
		}
	};

	if (!supported) {
		return (
			<div className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui">
				{t("db.unsupported")}
			</div>
		);
	}

	return (
		<div className="flex h-full min-h-0 flex-col bg-container-sidebar-bg">
			<div className="flex items-center justify-between gap-4 px-8 py-8">
				<div className="flex items-center gap-4">
					<IconButton
						variant="ghost"
						size="s"
						icon={RiAddLine}
						label={t("db.action.newConnection")}
						onClick={() => {
							setEditing(null);
							setDialogOpen(true);
						}}
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiRefreshLine}
						label={t("db.action.refresh")}
						onClick={() => void loadList()}
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiGitMergeLine}
						label={t("db.diff.title")}
						disabled={items.length < 2}
						onClick={() => setDiffOpen(true)}
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiShutDownLine}
						label={t("db.action.disconnectAll")}
						onClick={() => void disconnectAll()}
					/>
				</div>
				<span className="text-text-subtle tr-text-metadata">{t("db.globalBadge")}</span>
			</div>

			<div className="min-h-0 flex-1 overflow-y-auto p-8">
				{items.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-12 rounded-md border border-border-muted p-16 text-center">
						<RiDatabase2Line className="size-24 text-text-subtle" />
						<div className="flex flex-col gap-4">
							<span className="text-text-default tr-text-ui">{t("db.empty.title")}</span>
							<span className="text-text-subtle tr-text-metadata">{t("db.empty.description")}</span>
						</div>
						<Button
							variant="primary"
							size="s"
							onClick={() => {
								setEditing(null);
								setDialogOpen(true);
							}}
						>
							<RiAddLine className="size-14" />
							{t("db.action.newConnection")}
						</Button>
					</div>
				) : (
					<div className="flex flex-col gap-4">
						{items.map((item) => {
							const { profile, status } = item;
							const isExpanded = Boolean(expanded[profile.id]);
							const isLoading = loadingId === profile.id;
							const schemaInfo = schemas[profile.id];
							const isConnected = status.state === "connected";

							return (
								<div
									key={profile.id}
									className="overflow-hidden rounded-md bg-container-elevated-bg"
								>
									<div className="flex items-center gap-6 px-8 py-6 hover:bg-control-bg-hovered">
										<button
											type="button"
											onClick={() => void toggleConnection(item)}
											className="flex min-w-0 flex-1 items-center gap-6 text-left"
										>
											{isExpanded ? (
												<RiArrowDownSLine className="size-14 shrink-0 text-text-muted" />
											) : (
												<RiArrowRightSLine className="size-14 shrink-0 text-text-muted" />
											)}
											<span
												className={cn(
													"size-8 shrink-0 rounded-full",
													isConnected
														? "bg-feedback-success"
														: status.state === "error"
															? "bg-feedback-error"
															: "bg-text-subtle",
												)}
											/>
											<span className="shrink-0 rounded-sm bg-control-bg px-4 text-text-muted tr-text-metadata">
												{DB_ENGINE_SHORT[profile.engine]}
											</span>
											{profile.environment ? (
												<span
													className={cn(
														"shrink-0 rounded-sm px-4 tr-text-metadata",
														ENV_BADGE_CLASS[profile.environment],
													)}
												>
													{DB_ENVIRONMENT_LABELS[profile.environment]}
												</span>
											) : null}
											{profile.readOnly ? (
												<RiLockLine
													className="size-12 shrink-0 text-feedback-warning"
													aria-label={t("db.field.readOnly")}
												/>
											) : null}
											<span className="truncate text-text-default tr-text-ui">{profile.name}</span>
										</button>

										<div className="flex shrink-0 items-center gap-2">
											<IconButton
												variant="ghost"
												size="s"
												icon={RiCodeSSlashLine}
												label={t("db.action.openConsole")}
												onClick={() =>
													openDbQueryTab({
														workspaceId,
														connectionId: profile.id,
														connectionName: profile.name,
													})
												}
											/>
											<IconButton
												variant="ghost"
												size="s"
												icon={RiGitForkLine}
												label={t("db.action.openDiagram")}
												onClick={() =>
													openDbDiagramTab({
														workspaceId,
														connectionId: profile.id,
														connectionName: profile.name,
													})
												}
											/>
											<IconButton
												variant="ghost"
												size="s"
												icon={RiEditLine}
												label={t("db.action.edit")}
												onClick={() => {
													setEditing(profile);
													setDialogOpen(true);
												}}
											/>
											{isConnected && (
												<IconButton
													variant="ghost"
													size="s"
													icon={RiPlugLine}
													label={t("db.action.disconnect")}
													onClick={() => void disconnectOne(profile.id)}
												/>
											)}
											<IconButton
												variant="ghost"
												size="s"
												icon={RiDeleteBinLine}
												label={t("db.action.delete")}
												onClick={() => setDeleting(profile)}
											/>
										</div>
									</div>

									<div className="flex items-center gap-8 px-12 pb-6 text-text-subtle tr-text-metadata">
										<span className="flex items-center gap-4">
											{profile.mode === "ssh" && <RiServerLine className="size-12" />}
											{profile.mode === "ssh"
												? `SSH: ${profile.sshHostAlias ?? profile.sshHostId}`
												: profile.mode === "localhost"
													? t("db.mode.localhost")
													: `${profile.host}:${profile.port}`}
										</span>
										{isConnected && status.latencyMs !== undefined && (
											<span className="ml-auto text-feedback-success">{status.latencyMs} ms</span>
										)}
									</div>

									{isExpanded && (
										<div className="flex flex-col bg-container-workspace-bg px-8 py-8">
											{isLoading ? (
												<div className="px-8 py-4 text-text-subtle tr-text-metadata">
													{t("db.connecting")}
												</div>
											) : schemaInfo ? (
												schemaInfo.tables.length === 0 ? (
													<div className="px-8 py-4 text-text-subtle tr-text-metadata">
														{t("db.noTables")}
													</div>
												) : (
													<>
														<div className="mb-4 flex items-center justify-between px-4 text-text-subtle tr-text-metadata">
															<span>
																{t("db.tablesCount", { count: schemaInfo.tables.length })}
															</span>
															<button
																type="button"
																onClick={() => void refreshSchema(profile.id)}
																className="text-text-muted hover:text-text-default"
															>
																{t("db.action.refresh")}
															</button>
														</div>
														{schemaInfo.tables.map((table) => {
															const tableKey = `${profile.id}:${table.schema}.${table.name}`;
															const isTableExpanded = Boolean(expandedTables[tableKey]);
															const selectSql = defaultSelectSql(profile.engine, table);
															return (
																<div key={tableKey} className="flex flex-col">
																	<ContextMenu>
																		<ContextMenuTrigger asChild>
																			<div className="flex items-center gap-2 rounded-sm hover:bg-control-bg-hovered">
																				<button
																					type="button"
																					onClick={() =>
																						setExpandedTables((prev) => ({
																							...prev,
																							[tableKey]: !prev[tableKey],
																						}))
																					}
																					onDoubleClick={() =>
																						openDbQueryTab({
																							workspaceId,
																							connectionId: profile.id,
																							connectionName: table.name,
																							initialSql: selectSql,
																						})
																					}
																					className="flex min-w-0 flex-1 items-center gap-6 px-6 py-4 text-left tr-text-metadata"
																				>
																					{isTableExpanded ? (
																						<RiArrowDownSLine className="size-12 shrink-0 text-text-subtle" />
																					) : (
																						<RiArrowRightSLine className="size-12 shrink-0 text-text-subtle" />
																					)}
																					<RiTableLine className="size-14 shrink-0 text-text-muted" />
																					<span className="truncate text-text-default">
																						{table.name}
																					</span>
																					<span className="ml-auto shrink-0 rounded-sm bg-control-bg px-4 text-text-subtle">
																						{table.columns.length}
																					</span>
																				</button>
																				<IconButton
																					variant="ghost"
																					size="s"
																					icon={RiEyeLine}
																					label={t("db.action.viewData")}
																					onClick={() =>
																						openDbQueryTab({
																							workspaceId,
																							connectionId: profile.id,
																							connectionName: table.name,
																							initialSql: selectSql,
																						})
																					}
																				/>
																				{profile.engine !== "redis" && table.kind === "table" && (
																					<IconButton
																						variant="ghost"
																						size="s"
																						icon={RiEditLine}
																						label={t("db.action.modifyTable")}
																						onClick={() =>
																							setEditingTable({
																								connectionId: profile.id,
																								engine: profile.engine,
																								table,
																							})
																						}
																					/>
																				)}
																			</div>
																		</ContextMenuTrigger>
																		<ContextMenuContent>
																			<ContextMenuItem
																				onSelect={() =>
																					openDbQueryTab({
																						workspaceId,
																						connectionId: profile.id,
																						connectionName: table.name,
																						initialSql: selectSql,
																					})
																				}
																			>
																				<RiEyeLine className="size-14" />
																				{t("db.action.viewData")}
																			</ContextMenuItem>
																			{profile.engine !== "redis" && table.kind === "table" ? (
																				<ContextMenuItem
																					onSelect={() =>
																						setEditingTable({
																							connectionId: profile.id,
																							engine: profile.engine,
																							table,
																						})
																					}
																				>
																					<RiEditLine className="size-14" />
																					{t("db.action.modifyTable")}
																				</ContextMenuItem>
																			) : null}
																			<ContextMenuItem
																				onSelect={() =>
																					openDbQueryTab({
																						workspaceId,
																						connectionId: profile.id,
																						connectionName: `${table.name} JOIN`,
																						initialSql: defaultJoinSql(
																							profile.engine,
																							table,
																							schemaInfo.tables,
																						),
																					})
																				}
																			>
																				<RiGitMergeLine className="size-14" />
																				{t("db.action.buildJoin")}
																			</ContextMenuItem>
																			<ContextMenuItem
																				onSelect={() =>
																					openDbQueryTab({
																						workspaceId,
																						connectionId: profile.id,
																						connectionName: `COUNT ${table.name}`,
																						initialSql: defaultCountSql(profile.engine, table),
																					})
																				}
																			>
																				<RiDatabase2Line className="size-14" />
																				{t("db.action.countRows")}
																			</ContextMenuItem>
																			<ContextMenuSeparator />
																			<ContextMenuItem
																				onSelect={() =>
																					openDbQueryTab({
																						workspaceId,
																						connectionId: profile.id,
																						connectionName: profile.name,
																					})
																				}
																			>
																				<RiCodeSSlashLine className="size-14" />
																				{t("db.action.newScript")}
																			</ContextMenuItem>
																			<ContextMenuItem
																				onSelect={() =>
																					openDbDiagramTab({
																						workspaceId,
																						connectionId: profile.id,
																						connectionName: profile.name,
																						schema: table.schema,
																					})
																				}
																			>
																				<RiGitForkLine className="size-14" />
																				{t("db.action.openDiagram")}
																			</ContextMenuItem>
																			<ContextMenuSeparator />
																			<ContextMenuItem
																				onSelect={() => {
																					void copyText(`${table.schema}.${table.name}`);
																					toast.info(t("db.action.copiedTableName"));
																				}}
																			>
																				<RiFileCopyLine className="size-14" />
																				{t("db.action.copyTableName")}
																			</ContextMenuItem>
																			<ContextMenuItem
																				onSelect={() => {
																					void copyText(selectSql);
																					toast.info(t("db.action.copiedSql"));
																				}}
																			>
																				<RiFileCopyLine className="size-14" />
																				{t("db.action.copySelectSql")}
																			</ContextMenuItem>
																		</ContextMenuContent>
																	</ContextMenu>
																	{isTableExpanded ? (
																		<div className="mb-4 ml-16 flex flex-col rounded-sm bg-container-elevated-bg py-2">
																			{table.columns.map((col) => (
																				<div
																					key={col.name}
																					className="flex items-center justify-between gap-6 px-8 py-2 tr-text-metadata"
																				>
																					<span className="flex min-w-0 items-center gap-4 truncate text-text-muted">
																						{col.isPrimaryKey && (
																							<RiKey2Line className="size-12 shrink-0 text-feedback-warning" />
																						)}
																						{col.isForeignKey && (
																							<RiLinkM className="size-12 shrink-0 text-text-subtle" />
																						)}
																						<span className="truncate">{col.name}</span>
																					</span>
																					<span className="shrink-0 text-text-subtle tr-code-text">
																						{col.type}
																					</span>
																				</div>
																			))}
																		</div>
																	) : null}
																</div>
															);
														})}
													</>
												)
											) : null}
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</div>

			<DbConnectionDialog
				open={dialogOpen}
				editing={editing}
				onClose={() => setDialogOpen(false)}
				onSaved={() => void loadList()}
			/>

			<ConfirmDialog
				open={deleting !== null}
				title={t("db.delete.title")}
				description={deleting ? t("db.delete.description", { name: deleting.name }) : ""}
				confirmLabel={t("db.action.delete")}
				cancelLabel={t("db.action.cancel")}
				destructive
				onConfirm={() => void confirmDelete()}
				onOpenChange={(open) => {
					if (!open) setDeleting(null);
				}}
			/>

			<DbTableEditorDialog
				open={editingTable !== null}
				connectionId={editingTable?.connectionId ?? ""}
				engine={editingTable?.engine ?? "postgres"}
				table={editingTable?.table ?? null}
				onClose={() => setEditingTable(null)}
				onApplied={() => {
					if (editingTable) void refreshSchema(editingTable.connectionId);
				}}
			/>

			<DbSchemaDiffDialog
				open={diffOpen}
				workspaceId={workspaceId}
				connections={items}
				onClose={() => setDiffOpen(false)}
			/>
		</div>
	);
}
