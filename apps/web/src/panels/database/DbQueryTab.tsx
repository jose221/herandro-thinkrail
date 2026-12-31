import {
	RiArrowLeftSLine,
	RiArrowRightSLine,
	RiBarChartLine,
	RiBookmarkLine,
	RiBracesLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiFileCopyLine,
	RiFileTextLine,
	RiFilter3Line,
	RiHistoryLine,
	RiLockLine,
	RiPlayFill,
	RiSaveLine,
	RiSearchLine,
	RiSparklingLine,
	RiSpeedLine,
	RiTimeLine,
} from "@remixicon/react";
import {
	DB_ENVIRONMENT_LABELS,
	type DbConnectionListItem,
	type DbExplainResult,
	type DbHistoryEntry,
	type DbQueryResult,
	type DbSavedQuery,
	type DbTableInfo,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import { copyText } from "@/lib";
import { selectWorkspaceById, toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";
import { openReportTab } from "../studio/shared";
import { DbAiPromptBar } from "./DbAiPromptBar";
import { DbChartView } from "./DbChartView";
import {
	buildStructuredQuery,
	checkQuerySyntax,
	getQueryCompletions,
	type QuerySuggestion,
	tokenizeQuery,
} from "./queryTools";
import { DB_ENGINE_SHORT, DB_INPUT_CLASS } from "./shared";

const PAGE_SIZES = [50, 100, 250, 500] as const;

function formatCellValue(value: unknown): string {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "object") {
		try {
			return JSON.stringify(value);
		} catch {
			return String(value);
		}
	}
	return String(value);
}

function toCsv(result: DbQueryResult): string {
	const escapeCsv = (val: string) => (/[",\n\r]/.test(val) ? `"${val.replace(/"/g, '""')}"` : val);
	const header = result.columns.map((c) => escapeCsv(c.name)).join(",");
	const lines = result.rows.map((row) =>
		result.columns
			.map((c) => escapeCsv(row[c.name] == null ? "" : formatCellValue(row[c.name])))
			.join(","),
	);
	return [header, ...lines].join("\n");
}

function downloadFile(filename: string, content: string, mime: string): void {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	URL.revokeObjectURL(url);
}

export function DbQueryTab({
	workspaceId,
	connectionId: initialConnectionId,
	initialSql,
}: {
	workspaceId: string;
	tabId: string;
	connectionId: string;
	initialSql?: string;
}) {
	const t = useT();
	const [connections, setConnections] = useState<DbConnectionListItem[]>([]);
	const [connectionId, setConnectionId] = useState(initialConnectionId);
	const [sql, setSql] = useState(initialSql ?? "");
	const [limit, setLimit] = useState<number>(100);
	const [offset, setOffset] = useState(0);
	const [running, setRunning] = useState(false);
	const [explaining, setExplaining] = useState(false);
	const [result, setResult] = useState<DbQueryResult | null>(null);
	const [explain, setExplain] = useState<DbExplainResult | null>(null);
	const [activeView, setActiveView] = useState<"results" | "json" | "chart" | "plan" | "console">(
		"results",
	);
	const [error, setError] = useState<string | null>(null);
	const [history, setHistory] = useState<DbHistoryEntry[]>([]);
	const [tables, setTables] = useState<DbTableInfo[]>([]);
	const [showHistory, setShowHistory] = useState(false);
	const [showSaved, setShowSaved] = useState(false);
	const [savedQueries, setSavedQueries] = useState<DbSavedQuery[]>([]);
	const [savingQueryName, setSavingQueryName] = useState("");
	const [showSavePrompt, setShowSavePrompt] = useState(false);
	const [dryRun, setDryRun] = useState(false);
	const [rowFilter, setRowFilter] = useState("");
	const [showAi, setShowAi] = useState(false);
	const [showBuilder, setShowBuilder] = useState(false);
	const [builderTable, setBuilderTable] = useState("");
	const [builderJoinType, setBuilderJoinType] = useState<
		"none" | "INNER JOIN" | "LEFT JOIN" | "RIGHT JOIN"
	>("none");
	const [builderJoinTable, setBuilderJoinTable] = useState("");
	const [builderGroupBy, setBuilderGroupBy] = useState("");
	const [builderAgg, setBuilderAgg] = useState<"none" | "COUNT(*)" | "SUM" | "AVG" | "MIN" | "MAX">(
		"none",
	);
	const [builderAggCol, setBuilderAggCol] = useState("");
	const [builderWhere, setBuilderWhere] = useState("");
	const [cursorPos, setCursorPos] = useState(0);
	const [showCompletions, setShowCompletions] = useState(false);
	const [completionIndex, setCompletionIndex] = useState(0);
	const [sortCol, setSortCol] = useState<string | null>(null);
	const [sortAsc, setSortAsc] = useState(true);

	const activeConnection = useMemo(
		() => connections.find((c) => c.profile.id === connectionId),
		[connections, connectionId],
	);

	const loadMeta = useCallback(async () => {
		try {
			const [list, hist, saved] = await Promise.all([
				getTransport().request("db.connection.list", {}),
				getTransport().request("db.history.list", { connectionId, limit: 30 }),
				getTransport().request("db.saved.list", { connectionId }),
			]);
			setConnections(list);
			setHistory(hist);
			setSavedQueries(saved);
		} catch {
			// Ignore initial meta error.
		}
	}, [connectionId]);

	const handleSaveQuery = () => {
		const name = savingQueryName.trim();
		const text = sql.trim();
		if (!name || !text) return;
		const projectId = selectWorkspaceById(useAppStore.getState(), workspaceId)?.projectId;
		const run = async () => {
			const saved = await getTransport().request("db.saved.save", {
				input: {
					name,
					sql: text,
					connectionId,
					...(projectId ? { projectId } : {}),
				},
			});
			setSavedQueries((prev) => [saved, ...prev.filter((q) => q.id !== saved.id)]);
			setSavingQueryName("");
			setShowSavePrompt(false);
			toast.success(t("db.saved.savedToast"));
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	const handleDeleteSavedQuery = (id: string) => {
		const run = async () => {
			await getTransport().request("db.saved.delete", { id });
			setSavedQueries((prev) => prev.filter((q) => q.id !== id));
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	const sendResultToReport = () => {
		if (!result || result.columns.length === 0) return;
		const projectId = selectWorkspaceById(useAppStore.getState(), workspaceId)?.projectId;
		if (!projectId) return;
		const header = `| ${result.columns.map((c) => c.name).join(" | ")} |`;
		const sep = `| ${result.columns.map(() => "---").join(" | ")} |`;
		const body = result.rows
			.slice(0, 50)
			.map(
				(row) =>
					`| ${result.columns.map((c) => formatCellValue(row[c.name]).replace(/\|/g, "\\|").replace(/\n/g, " ")).join(" | ")} |`,
			)
			.join("\n");
		const title = `Query Report · ${activeConnection?.profile.name ?? "DB"}`;
		const content = `# ${title}\n\n\`\`\`sql\n${result.sql}\n\`\`\`\n\n**Rows:** ${result.rowCount} · **Duration:** ${result.durationMs} ms\n\n${header}\n${sep}\n${body}\n`;
		const run = async () => {
			const created = await getTransport().request("studio.report.create", {
				projectId,
				workspaceId,
				scope: "project",
				title,
				tags: ["database", activeConnection?.profile.engine ?? "sql"],
				content,
				createdBy: "user",
			});
			openReportTab({ workspaceId, projectId, reportId: created.id, title: created.title });
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	useEffect(() => {
		void loadMeta();
	}, [loadMeta]);

	const openAiBar = () => {
		setShowAi((prev) => {
			const next = !prev;
			if (next && tables.length === 0 && connectionId) {
				void getTransport()
					.request("db.schema.inspect", { id: connectionId })
					.then((info) => setTables(info.tables))
					.catch(() => {});
			}
			return next;
		});
	};

	const clearConsoleHistory = async () => {
		try {
			await getTransport().request("db.history.clear", { connectionId });
			setHistory([]);
		} catch (err) {
			toast.error(errorText(err));
		}
	};

	const formatConsoleOutput = () =>
		history
			.map((item) => {
				const ts = new Date(item.executedAt).toLocaleTimeString();
				const status = item.ok
					? `OK ${item.durationMs}ms · ${item.rowCount} rows`
					: `ERROR ${item.durationMs}ms · ${item.error ?? "failed"}`;
				return `[${ts}] [${item.source}] ${status}\n${item.sql}`;
			})
			.join("\n\n");

	const executeQuery = useCallback(
		async (nextOffset = 0, queryOverride?: string) => {
			const text = (queryOverride ?? sql).trim();
			if (!text || !connectionId) return;
			setRunning(true);
			setError(null);
			setActiveView("results");
			setSortCol(null);
			try {
				const res = await getTransport().request("db.query.run", {
					id: connectionId,
					sql: text,
					limit,
					offset: nextOffset,
					...(dryRun ? { dryRun: true } : {}),
				});
				setResult(res);
				setOffset(nextOffset);
				void getTransport()
					.request("db.history.list", { connectionId, limit: 30 })
					.then(setHistory)
					.catch(() => {});
			} catch (err) {
				setError(errorText(err));
			} finally {
				setRunning(false);
			}
		},
		[connectionId, dryRun, limit, sql],
	);

	const runExplain = useCallback(
		async (analyze = false) => {
			const text = sql.trim();
			if (!text || !connectionId) return;
			setExplaining(true);
			setError(null);
			setActiveView("plan");
			try {
				const res = await getTransport().request("db.query.explain", {
					id: connectionId,
					sql: text,
					analyze,
				});
				setExplain(res);
			} catch (err) {
				setError(errorText(err));
			} finally {
				setExplaining(false);
			}
		},
		[connectionId, sql],
	);

	const activeEngine = activeConnection?.profile.engine ?? "postgres";

	const completions = useMemo(
		() => (showCompletions ? getQueryCompletions(activeEngine, sql, cursorPos, tables) : []),
		[activeEngine, cursorPos, showCompletions, sql, tables],
	);

	const syntaxIssues = useMemo(() => checkQuerySyntax(activeEngine, sql), [activeEngine, sql]);
	const highlightedTokens = useMemo(() => tokenizeQuery(activeEngine, sql), [activeEngine, sql]);

	const ensureTablesLoaded = useCallback(() => {
		if (tables.length > 0 || !connectionId) return;
		void getTransport()
			.request("db.schema.inspect", { id: connectionId })
			.then((info) => setTables(info.tables))
			.catch(() => {});
	}, [connectionId, tables.length]);

	const applyCompletion = (item: QuerySuggestion) => {
		const before = sql.slice(0, cursorPos);
		const after = sql.slice(cursorPos);
		const tokenMatch = /([A-Za-z0-9_"`[\]-]+)$/.exec(before);
		const tokenLen = tokenMatch?.[1]?.length ?? 0;
		const nextBefore = before.slice(0, before.length - tokenLen) + item.label;
		setSql(nextBefore + after);
		setCursorPos(nextBefore.length);
		setShowCompletions(false);
		setCompletionIndex(0);
	};

	const insertBuilderSql = () => {
		const primary = tables.find((tbl) => `${tbl.schema}.${tbl.name}` === builderTable) ?? tables[0];
		if (!primary) return;
		const joinTbl =
			builderJoinType !== "none"
				? (tables.find((tbl) => `${tbl.schema}.${tbl.name}` === builderJoinTable) ?? null)
				: null;
		const built = buildStructuredQuery(activeEngine, {
			table: primary,
			columns: [],
			joinType: builderJoinType,
			joinTable: joinTbl,
			where: builderWhere,
			groupBy: builderGroupBy,
			aggregate: builderAgg,
			aggregateCol: builderAggCol,
			limit,
		});
		setSql(built);
		setShowBuilder(false);
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
			event.preventDefault();
			setShowCompletions(false);
			if (event.shiftKey) {
				void runExplain(false);
			} else {
				void executeQuery(0);
			}
			return;
		}
		if (event.ctrlKey && event.key === " ") {
			event.preventDefault();
			ensureTablesLoaded();
			setCursorPos(event.currentTarget.selectionStart ?? sql.length);
			setShowCompletions(true);
			setCompletionIndex(0);
			return;
		}
		if (showCompletions && completions.length > 0) {
			if (event.key === "ArrowDown") {
				event.preventDefault();
				setCompletionIndex((i) => (i + 1) % completions.length);
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				setCompletionIndex((i) => (i - 1 + completions.length) % completions.length);
				return;
			}
			if (event.key === "Tab" || event.key === "Enter") {
				const picked = completions[completionIndex] ?? completions[0];
				if (picked) {
					event.preventDefault();
					applyCompletion(picked);
					return;
				}
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setShowCompletions(false);
			}
		}
	};

	const sortedRows = useMemo(() => {
		const rawRows = result?.rows ?? [];
		const q = rowFilter.trim().toLowerCase();
		const filtered = q
			? rawRows.filter((row) =>
					Object.values(row).some((val) => formatCellValue(val).toLowerCase().includes(q)),
				)
			: rawRows;
		if (!result || !sortCol) return filtered;
		return [...filtered].sort((a, b) => {
			const av = a[sortCol];
			const bv = b[sortCol];
			if (av == null && bv == null) return 0;
			if (av == null) return sortAsc ? 1 : -1;
			if (bv == null) return sortAsc ? -1 : 1;
			if (typeof av === "number" && typeof bv === "number") {
				return sortAsc ? av - bv : bv - av;
			}
			const cmp = String(av).localeCompare(String(bv));
			return sortAsc ? cmp : -cmp;
		});
	}, [result, rowFilter, sortCol, sortAsc]);

	const pageNumber = Math.floor(offset / limit) + 1;

	return (
		<div className="flex h-full min-h-0 flex-col bg-container-workspace-bg">
			<div className="flex flex-wrap items-center gap-8 border-b border-border-muted px-12 py-8">
				<select
					className={cn(DB_INPUT_CLASS, "w-[240px] shrink-0")}
					value={connectionId}
					onChange={(e) => setConnectionId(e.target.value)}
				>
					{connections.map(({ profile }) => (
						<option key={profile.id} value={profile.id}>
							[{DB_ENGINE_SHORT[profile.engine]}] {profile.name}
							{profile.mode === "ssh" && profile.sshHostAlias
								? ` (SSH: ${profile.sshHostAlias})`
								: profile.mode === "localhost"
									? " (Local)"
									: ""}
						</option>
					))}
				</select>

				<Button
					variant="primary"
					size="s"
					disabled={running || !sql.trim()}
					onClick={() => void executeQuery(0)}
				>
					<RiPlayFill className="size-12" />
					{running ? t("db.query.running") : t("db.query.run")}
				</Button>
				<Button
					variant="outline"
					size="s"
					disabled={explaining || !sql.trim()}
					onClick={() => void runExplain(false)}
				>
					<RiSpeedLine className="size-12" />
					{explaining ? t("db.query.explaining") : t("db.query.explain")}
				</Button>
				{(activeConnection?.profile.engine === "postgres" ||
					activeConnection?.profile.engine === "mysql") && (
					<Button
						variant="ghost"
						size="s"
						disabled={explaining || !sql.trim()}
						onClick={() => void runExplain(true)}
					>
						{t("db.query.analyze")}
					</Button>
				)}

				<Button
					variant={dryRun ? "primary" : "ghost"}
					size="s"
					onClick={() => setDryRun((v) => !v)}
					tooltip={t("db.query.dryRunHint")}
				>
					{t("db.query.dryRun")}
				</Button>
				{activeConnection?.profile.environment ? (
					<span className="rounded-sm bg-control-bg px-6 py-2 tr-text-metadata text-text-muted">
						{DB_ENVIRONMENT_LABELS[activeConnection.profile.environment]}
					</span>
				) : null}
				{activeConnection?.profile.readOnly ? (
					<span className="inline-flex items-center gap-4 rounded-sm bg-feedback-warning-subtle px-6 py-2 tr-text-metadata text-feedback-warning">
						<RiLockLine className="size-12" />
						{t("db.field.readOnly")}
					</span>
				) : null}

				<div className="ml-auto flex items-center gap-8">
					<select
						className={cn(DB_INPUT_CLASS, "h-control-s w-auto")}
						value={String(limit)}
						onChange={(e) => setLimit(Number(e.target.value))}
					>
						{PAGE_SIZES.map((sz) => (
							<option key={sz} value={String(sz)}>
								{t("db.query.pageSize", { size: sz })}
							</option>
						))}
					</select>
					<Button
						variant={showBuilder ? "primary" : "ghost"}
						size="s"
						onClick={() => {
							ensureTablesLoaded();
							setShowBuilder((v) => !v);
						}}
					>
						<RiFilter3Line className="size-12" />
						{t("db.query.builder")}
					</Button>
					<IconButton
						variant={showAi ? "primary" : "outline"}
						size="s"
						icon={RiSparklingLine}
						label={t("db.ai.button")}
						onClick={openAiBar}
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiSaveLine}
						label={t("db.saved.save")}
						onClick={() => setShowSavePrompt((v) => !v)}
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiBookmarkLine}
						label={t("db.saved.title")}
						onClick={() => {
							setShowSaved((v) => !v);
							setShowHistory(false);
						}}
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiHistoryLine}
						label={t("db.query.history")}
						onClick={() => {
							setShowHistory((v) => !v);
							setShowSaved(false);
						}}
					/>
				</div>
			</div>

			{showAi && (
				<DbAiPromptBar
					workspaceId={workspaceId}
					connection={activeConnection?.profile}
					tables={tables}
					currentSql={sql}
					lastError={error}
					recentEntries={history}
					onApplySql={(nextSql) => setSql(nextSql)}
					onClose={() => setShowAi(false)}
				/>
			)}

			{showBuilder ? (
				<div className="mx-12 mt-8 flex flex-wrap items-end gap-8 rounded-md bg-container-elevated-bg p-12 tr-text-metadata">
					<label className="flex flex-col gap-4 text-text-muted">
						<span>{t("db.query.builderTable")}</span>
						<select
							value={builderTable || (tables[0] ? `${tables[0].schema}.${tables[0].name}` : "")}
							onChange={(e) => setBuilderTable(e.currentTarget.value)}
							className={cn(DB_INPUT_CLASS, "h-control-s w-160")}
						>
							{tables.map((tbl) => (
								<option key={`${tbl.schema}.${tbl.name}`} value={`${tbl.schema}.${tbl.name}`}>
									{tbl.name}
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-4 text-text-muted">
						<span>{t("db.query.builderJoin")}</span>
						<select
							value={builderJoinType}
							onChange={(e) =>
								setBuilderJoinType(
									e.currentTarget.value as "none" | "INNER JOIN" | "LEFT JOIN" | "RIGHT JOIN",
								)
							}
							className={cn(DB_INPUT_CLASS, "h-control-s w-128")}
						>
							<option value="none">{t("db.query.builderNone")}</option>
							<option value="INNER JOIN">INNER JOIN</option>
							<option value="LEFT JOIN">LEFT JOIN</option>
							<option value="RIGHT JOIN">RIGHT JOIN</option>
						</select>
					</label>
					{builderJoinType !== "none" ? (
						<label className="flex flex-col gap-4 text-text-muted">
							<span>→ {t("db.query.builderTable")}</span>
							<select
								value={
									builderJoinTable || (tables[1] ? `${tables[1].schema}.${tables[1].name}` : "")
								}
								onChange={(e) => setBuilderJoinTable(e.currentTarget.value)}
								className={cn(DB_INPUT_CLASS, "h-control-s w-160")}
							>
								{tables.map((tbl) => (
									<option key={`${tbl.schema}.${tbl.name}`} value={`${tbl.schema}.${tbl.name}`}>
										{tbl.name}
									</option>
								))}
							</select>
						</label>
					) : null}
					<label className="flex flex-col gap-4 text-text-muted">
						<span>{t("db.query.builderGroupBy")}</span>
						<input
							value={builderGroupBy}
							onChange={(e) => setBuilderGroupBy(e.currentTarget.value)}
							placeholder="column"
							className={cn(DB_INPUT_CLASS, "h-control-s w-128")}
						/>
					</label>
					<label className="flex flex-col gap-4 text-text-muted">
						<span>{t("db.query.builderAggregate")}</span>
						<select
							value={builderAgg}
							onChange={(e) =>
								setBuilderAgg(
									e.currentTarget.value as "none" | "COUNT(*)" | "SUM" | "AVG" | "MIN" | "MAX",
								)
							}
							className={cn(DB_INPUT_CLASS, "h-control-s w-128")}
						>
							<option value="none">{t("db.query.builderNone")}</option>
							<option value="COUNT(*)">COUNT(*)</option>
							<option value="SUM">SUM</option>
							<option value="AVG">AVG</option>
							<option value="MIN">MIN</option>
							<option value="MAX">MAX</option>
						</select>
					</label>
					{builderAgg !== "none" && builderAgg !== "COUNT(*)" ? (
						<input
							value={builderAggCol}
							onChange={(e) => setBuilderAggCol(e.currentTarget.value)}
							placeholder="amount"
							className={cn(DB_INPUT_CLASS, "h-control-s w-128")}
						/>
					) : null}
					<label className="flex min-w-160 flex-1 flex-col gap-4 text-text-muted">
						<span>{t("db.query.builderWhere")}</span>
						<input
							value={builderWhere}
							onChange={(e) => setBuilderWhere(e.currentTarget.value)}
							placeholder="status = 'active'"
							className={cn(DB_INPUT_CLASS, "h-control-s")}
						/>
					</label>
					<Button
						variant="primary"
						size="s"
						disabled={tables.length === 0}
						onClick={insertBuilderSql}
					>
						{t("db.query.builderInsert")}
					</Button>
				</div>
			) : null}

			<div className="relative p-12">
				{showSavePrompt ? (
					<div className="mb-8 flex items-center gap-8">
						<input
							className={cn(DB_INPUT_CLASS, "max-w-xs")}
							value={savingQueryName}
							onChange={(e) => setSavingQueryName(e.currentTarget.value)}
							placeholder={t("db.saved.namePlaceholder")}
							onKeyDown={(e) => {
								if (e.key === "Enter") handleSaveQuery();
							}}
						/>
						<Button
							variant="primary"
							size="s"
							disabled={!savingQueryName.trim() || !sql.trim()}
							onClick={handleSaveQuery}
						>
							{t("common.save")}
						</Button>
						<Button variant="ghost" size="s" onClick={() => setShowSavePrompt(false)}>
							{t("common.cancel")}
						</Button>
					</div>
				) : null}
				<div className="relative h-[140px] w-full overflow-hidden rounded-md bg-control-bg focus-within:ring-1 focus-within:ring-control-border-active">
					<pre
						aria-hidden
						className="pointer-events-none absolute inset-0 overflow-auto whitespace-pre-wrap break-words p-12 tr-code-text"
					>
						{highlightedTokens.map((tok, i) => (
							<span
								key={i}
								className={
									tok.kind === "keyword"
										? "text-primary"
										: tok.kind === "string"
											? "text-feedback-success"
											: tok.kind === "number"
												? "text-feedback-warning"
												: tok.kind === "comment"
													? "text-text-subtle"
													: tok.kind === "punct"
														? "text-text-muted"
														: "text-text-default"
								}
							>
								{tok.text}
							</span>
						))}
						{"\n"}
					</pre>
					<textarea
						className="relative h-full w-full resize-none whitespace-pre-wrap break-words bg-transparent p-12 text-transparent caret-text-default tr-code-text placeholder:text-text-subtle focus:outline-none"
						value={sql}
						onChange={(e) => {
							const next = e.target.value;
							const pos = e.target.selectionStart ?? next.length;
							setSql(next);
							setCursorPos(pos);
							ensureTablesLoaded();
							setShowCompletions(true);
							setCompletionIndex(0);
						}}
						onBlur={() => setTimeout(() => setShowCompletions(false), 120)}
						onKeyDown={handleKeyDown}
						placeholder={
							activeConnection?.profile.engine === "redis"
								? t("db.query.redisPlaceholder")
								: t("db.query.sqlPlaceholder")
						}
						spellCheck={false}
					/>
				</div>
				{showCompletions && completions.length > 0 ? (
					<div className="absolute left-12 bottom-12 z-20 flex max-h-[180px] w-[300px] translate-y-full flex-col overflow-y-auto rounded-md bg-container-elevated-bg p-4 shadow-lg">
						{completions.map((item, idx) => (
							<button
								key={`${item.kind}:${item.label}`}
								type="button"
								onMouseDown={(e) => {
									e.preventDefault();
									applyCompletion(item);
								}}
								className={cn(
									"flex items-center justify-between gap-8 rounded-sm px-8 py-4 text-left tr-text-metadata",
									idx === completionIndex
										? "bg-control-bg-selected text-text-default"
										: "text-text-muted hover:bg-control-bg-hovered",
								)}
							>
								<span className="truncate tr-code-text">{item.label}</span>
								<span className="shrink-0 text-text-subtle">
									{item.detail ? item.detail : item.kind}
								</span>
							</button>
						))}
					</div>
				) : null}
				{syntaxIssues.length > 0 ? (
					<div className="mt-6 flex flex-wrap gap-8 tr-text-metadata">
						{syntaxIssues.map((issue) => (
							<span
								key={issue.message}
								className={cn(
									"rounded-sm px-6 py-2",
									issue.severity === "error"
										? "bg-feedback-error-subtle text-feedback-error"
										: "bg-feedback-warning-subtle text-feedback-warning",
								)}
							>
								{issue.message}
							</span>
						))}
					</div>
				) : null}
				{showSaved && (
					<div className="absolute right-12 top-12 z-20 flex max-h-[260px] w-[380px] flex-col overflow-y-auto rounded-md border border-border-default bg-container-elevated-bg p-8">
						<div className="mb-4 text-text-muted tr-text-metadata">{t("db.saved.title")}</div>
						{savedQueries.length === 0 ? (
							<div className="p-8 text-text-subtle tr-text-metadata">{t("db.saved.empty")}</div>
						) : (
							savedQueries.map((item) => (
								<div
									key={item.id}
									className="flex items-start gap-6 rounded-sm p-6 hover:bg-control-bg-hovered"
								>
									<button
										type="button"
										onClick={() => {
											setSql(item.sql);
											setShowSaved(false);
										}}
										className="flex min-w-0 flex-1 flex-col gap-2 text-left"
									>
										<span className="truncate text-text-default tr-text-ui">{item.name}</span>
										<span className="truncate text-text-subtle tr-code-text">{item.sql}</span>
									</button>
									<IconButton
										icon={RiDeleteBinLine}
										label={t("common.delete")}
										variant="ghost"
										size="s"
										onClick={() => handleDeleteSavedQuery(item.id)}
									/>
								</div>
							))
						)}
					</div>
				)}
				{showHistory && (
					<div className="absolute right-12 top-12 z-20 flex max-h-[260px] w-[380px] flex-col overflow-y-auto rounded-md border border-border-default bg-container-elevated-bg p-8">
						<div className="mb-4 text-text-muted tr-text-metadata">{t("db.query.history")}</div>
						{history.length === 0 ? (
							<div className="p-8 text-text-subtle tr-text-metadata">{t("db.query.noHistory")}</div>
						) : (
							history.map((item) => (
								<button
									key={item.id}
									type="button"
									onClick={() => {
										setSql(item.sql);
										setShowHistory(false);
									}}
									className="flex flex-col gap-2 rounded-sm p-8 text-left hover:bg-control-bg-hovered"
								>
									<span className="truncate text-text-default tr-code-text">{item.sql}</span>
									<span className="text-text-subtle tr-text-metadata">
										{item.durationMs} ms · {item.rowCount} rows · {item.source}
									</span>
								</button>
							))
						)}
					</div>
				)}
			</div>

			<div className="flex items-center justify-between border-b border-border-muted px-12 py-4">
				<div className="flex items-center gap-4">
					<button
						type="button"
						onClick={() => setActiveView("results")}
						className={cn(
							"rounded-sm px-8 py-4 tr-text-metadata transition-colors",
							activeView === "results"
								? "bg-control-bg-hovered text-text-default"
								: "text-text-muted hover:text-text-default",
						)}
					>
						{t("db.query.results")}
					</button>
					<button
						type="button"
						onClick={() => setActiveView("json")}
						className={cn(
							"inline-flex items-center gap-4 rounded-sm px-8 py-4 tr-text-metadata transition-colors",
							activeView === "json"
								? "bg-control-bg-hovered text-text-default"
								: "text-text-muted hover:text-text-default",
						)}
					>
						<RiBracesLine className="size-12" />
						{t("db.query.json")}
					</button>
					<button
						type="button"
						onClick={() => setActiveView("chart")}
						className={cn(
							"inline-flex items-center gap-4 rounded-sm px-8 py-4 tr-text-metadata transition-colors",
							activeView === "chart"
								? "bg-control-bg-hovered text-text-default"
								: "text-text-muted hover:text-text-default",
						)}
					>
						<RiBarChartLine className="size-12" />
						{t("db.query.chart")}
					</button>
					<button
						type="button"
						onClick={() => setActiveView("plan")}
						className={cn(
							"rounded-sm px-8 py-4 tr-text-metadata transition-colors",
							activeView === "plan"
								? "bg-control-bg-hovered text-text-default"
								: "text-text-muted hover:text-text-default",
						)}
					>
						{t("db.query.plan")}
					</button>
					<button
						type="button"
						onClick={() => setActiveView("console")}
						className={cn(
							"rounded-sm px-8 py-4 tr-text-metadata transition-colors",
							activeView === "console"
								? "bg-control-bg-hovered text-text-default"
								: "text-text-muted hover:text-text-default",
						)}
					>
						{t("db.query.consoleTab", { count: history.length })}
					</button>
				</div>

				{activeView === "console" && (
					<div className="flex items-center gap-4">
						<Button
							variant="ghost"
							size="s"
							disabled={history.length === 0}
							onClick={() => {
								void copyText(formatConsoleOutput());
								toast.info(t("db.query.consoleCopied"));
							}}
						>
							<RiFileCopyLine className="size-12" />
							{t("db.query.copyOutput")}
						</Button>
						<Button
							variant="ghost"
							size="s"
							onClick={() => {
								setShowAi(true);
								if (tables.length === 0 && connectionId) {
									void getTransport()
										.request("db.schema.inspect", { id: connectionId })
										.then((info) => setTables(info.tables))
										.catch(() => {});
								}
							}}
						>
							<RiSparklingLine className="size-12" />
							{t("db.query.sendOutputToAi")}
						</Button>
						<Button
							variant="ghost"
							size="s"
							disabled={history.length === 0}
							onClick={() => void clearConsoleHistory()}
						>
							<RiDeleteBinLine className="size-12" />
							{t("db.query.clearOutput")}
						</Button>
					</div>
				)}

				{result && activeView === "results" && (
					<div className="flex flex-wrap items-center gap-8 text-text-muted tr-text-metadata">
						<div className="relative flex items-center">
							<RiSearchLine className="pointer-events-none absolute left-8 size-12 text-text-subtle" />
							<input
								className={cn(DB_INPUT_CLASS, "h-control-s w-44 pl-24")}
								value={rowFilter}
								onChange={(e) => setRowFilter(e.currentTarget.value)}
								placeholder={t("db.query.filterRows")}
							/>
						</div>
						<span className="flex items-center gap-4">
							<RiTimeLine className="size-12" />
							{result.durationMs} ms
						</span>
						<span>{t("db.query.rows", { count: sortedRows.length })}</span>
						<Button variant="ghost" size="s" onClick={sendResultToReport}>
							<RiFileTextLine className="size-12" />
							{t("db.query.sendToReport")}
						</Button>
						<Button
							variant="ghost"
							size="s"
							onClick={() => downloadFile("query-result.csv", toCsv(result), "text/csv")}
						>
							<RiDownloadLine className="size-12" />
							CSV
						</Button>
						<Button
							variant="ghost"
							size="s"
							onClick={() =>
								downloadFile(
									"query-result.json",
									JSON.stringify(result.rows, null, 2),
									"application/json",
								)
							}
						>
							JSON
						</Button>
					</div>
				)}
			</div>

			{error && (
				<div className="border-b border-feedback-error bg-container-elevated-bg px-12 py-8 text-feedback-error tr-text-metadata">
					{error}
				</div>
			)}

			<div className="min-h-0 flex-1 overflow-auto">
				{activeView === "console" ? (
					history.length === 0 ? (
						<div className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui">
							{t("db.query.noHistory")}
						</div>
					) : (
						<div className="flex flex-col gap-6 p-12">
							{history.map((item) => (
								<div
									key={item.id}
									className={cn(
										"flex flex-col gap-4 rounded-md border bg-container-elevated-bg p-8 tr-text-metadata",
										item.ok ? "border-border-muted" : "border-feedback-error",
									)}
								>
									<div className="flex items-center justify-between gap-8">
										<span className={cn(item.ok ? "text-feedback-success" : "text-feedback-error")}>
											{item.ok ? "OK" : "ERROR"} · {item.durationMs} ms · {item.rowCount} rows
										</span>
										<span className="text-text-subtle">
											{item.source} · {new Date(item.executedAt).toLocaleTimeString()}
										</span>
									</div>
									<pre className="overflow-x-auto text-text-default tr-code-text">{item.sql}</pre>
									{item.error && (
										<div className="text-feedback-error tr-code-text">{item.error}</div>
									)}
								</div>
							))}
						</div>
					)
				) : activeView === "json" ? (
					result ? (
						<div className="flex h-full flex-col gap-8 p-12">
							<div className="flex justify-end">
								<Button
									variant="ghost"
									size="s"
									onClick={() => {
										void copyText(JSON.stringify(sortedRows, null, 2));
										toast.info(t("db.query.jsonCopied"));
									}}
								>
									<RiFileCopyLine className="size-12" />
									{t("db.query.copyJson")}
								</Button>
							</div>
							<pre className="min-h-0 flex-1 overflow-auto rounded-md bg-container-elevated-bg p-12 text-text-default tr-code-text">
								{JSON.stringify(sortedRows, null, 2)}
							</pre>
						</div>
					) : (
						<div className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui">
							{t("db.query.emptyHint")}
						</div>
					)
				) : activeView === "chart" ? (
					result ? (
						<DbChartView columns={result.columns} rows={sortedRows} />
					) : (
						<div className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui">
							{t("db.query.emptyHint")}
						</div>
					)
				) : activeView === "plan" ? (
					explain ? (
						<div className="flex flex-col gap-8 p-12">
							<div className="text-text-muted tr-text-metadata">
								{t("db.query.planDuration", { ms: explain.durationMs })}
							</div>
							<pre className="overflow-auto rounded-md border border-border-muted bg-container-elevated-bg p-12 text-text-default tr-code-text">
								{explain.planText}
							</pre>
						</div>
					) : (
						<div className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui">
							{t("db.query.noPlan")}
						</div>
					)
				) : result ? (
					<table className="w-full border-collapse text-left tr-text-metadata">
						<thead className="sticky top-0 z-10 bg-container-elevated-bg">
							<tr className="border-b border-border-muted">
								{result.columns.map((col) => (
									<th
										key={col.name}
										onClick={() => {
											if (sortCol === col.name) setSortAsc((v) => !v);
											else {
												setSortCol(col.name);
												setSortAsc(true);
											}
										}}
										className="cursor-pointer whitespace-nowrap border-r border-border-muted px-12 py-8 text-text-default tr-text-ui hover:bg-control-bg-hovered"
									>
										{col.name}
										{sortCol === col.name ? (sortAsc ? " ↑" : " ↓") : ""}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{sortedRows.map((row, rowIndex) => (
								<tr
									key={rowIndex}
									className="border-b border-border-muted hover:bg-control-bg-hovered"
								>
									{result.columns.map((col) => {
										const raw = row[col.name];
										const isNull = raw === null || raw === undefined;
										const text = formatCellValue(raw);
										return (
											<td
												key={col.name}
												className="max-w-[320px] truncate border-r border-border-muted px-12 py-6 tr-code-text"
												title={text}
											>
												<button
													type="button"
													onClick={() => {
														void copyText(text);
														toast.info(t("db.query.copiedCell"));
													}}
													className="block w-full truncate text-left"
												>
													{isNull ? (
														<span className="text-text-subtle">NULL</span>
													) : (
														<span className="text-text-default">{text}</span>
													)}
												</button>
											</td>
										);
									})}
								</tr>
							))}
						</tbody>
					</table>
				) : (
					<div className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui">
						{t("db.query.emptyHint")}
					</div>
				)}
			</div>

			{result && activeView === "results" && (
				<div className="flex items-center justify-between border-t border-border-muted px-12 py-6 text-text-muted tr-text-metadata">
					<span>{t("db.query.pageLabel", { page: pageNumber, offset, limit })}</span>
					<div className="flex items-center gap-4">
						<Button
							variant="ghost"
							size="s"
							disabled={running || offset === 0}
							onClick={() => void executeQuery(Math.max(0, offset - limit))}
						>
							<RiArrowLeftSLine className="size-14" />
							{t("db.query.prev")}
						</Button>
						<Button
							variant="ghost"
							size="s"
							disabled={running || !result.hasMore}
							onClick={() => void executeQuery(offset + limit)}
						>
							{t("db.query.next")}
							<RiArrowRightSLine className="size-14" />
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
