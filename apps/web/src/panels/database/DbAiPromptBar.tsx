import { RiCloseLine, RiImageAddLine, RiSendPlaneFill, RiSparklingLine } from "@remixicon/react";
import type {
	DbConnectionProfile,
	DbHistoryEntry,
	DbTableInfo,
	ThinkingLevel,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { type ClipboardEvent, useMemo, useRef, useState } from "react";
import { createAcpChatInTab, type SelectedAcpModel } from "@/acp";
import { useModelCatalog } from "@/chat/useModelCatalog";
import { useModelPreferences } from "@/chat/useModelPreferences";
import { selectPickerModels, selectWorkspaceById, toast, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import { AiModelConfigControl, toAcpModelSelection } from "../AiModelConfigControl";
import { startChatInTab } from "../openChat";
import { DB_ENGINE_SHORT, DB_INPUT_CLASS } from "./shared";

interface DbAiPromptBarProps {
	workspaceId: string;
	connection: DbConnectionProfile | undefined;
	tables: DbTableInfo[];
	currentSql: string;
	lastError: string | null;
	recentEntries: DbHistoryEntry[];
	onApplySql: (sql: string) => void;
	onClose: () => void;
}

interface AttachedImage {
	id: string;
	name: string;
	dataUrl: string;
}

function summarizeSchema(tables: readonly DbTableInfo[], pinnedTable?: DbTableInfo): string {
	const list = pinnedTable ? [pinnedTable] : tables.slice(0, 20);
	return list
		.map((tbl) => {
			const cols = tbl.columns
				.slice(0, 12)
				.map(
					(c) => `${c.name}:${c.type}${c.isPrimaryKey ? " PK" : ""}${c.isForeignKey ? " FK" : ""}`,
				)
				.join(", ");
			return `${tbl.schema}.${tbl.name}(${cols})`;
		})
		.join("\n");
}

function buildDbAssistantPrompt(params: {
	request: string;
	connection: DbConnectionProfile;
	pinnedTable: DbTableInfo | undefined;
	currentSql: string;
	lastError: string | null;
	recentEntries: DbHistoryEntry[];
	imageNames: string[];
}): string {
	const { connection, pinnedTable, currentSql, lastError, recentEntries, imageNames } = params;
	const connLines = [
		`- Connection ID: \`${connection.id}\``,
		`- Name: ${connection.name}`,
		`- Engine: ${connection.engine}`,
		`- Mode: ${connection.mode}`,
		connection.mode === "ssh" && connection.sshHostAlias
			? `- SSH Bridge: \`${connection.sshHostAlias}\``
			: null,
		connection.database ? `- Database: \`${connection.database}\`` : null,
	].filter((line): line is string => line !== null);

	const sections: string[] = [
		"### Database context (ThinkRail shared global pool)",
		...connLines,
		"Use the workspace files (controllers, models, repositories, services) AND ThinkRail's `db_*` tools (`db_list_connections`, `db_inspect_schema`, `db_query`, `db_explain`, `db_console_output`, `db_history`) as needed to answer accurately using this exact connection.",
	];

	if (pinnedTable) {
		sections.push(
			`### Pinned table: \`${pinnedTable.schema}.${pinnedTable.name}\`\n${summarizeSchema([], pinnedTable)}`,
		);
	}
	if (currentSql.trim()) {
		sections.push(`### Current SQL / command in console\n\`\`\`sql\n${currentSql.trim()}\n\`\`\``);
	}
	if (lastError) {
		sections.push(`### Latest console error\n\`\`\`\n${lastError}\n\`\`\``);
	}
	if (recentEntries.length > 0) {
		const lines = recentEntries.slice(0, 5).map((e) => {
			const status = e.ok
				? `OK (${e.durationMs}ms, ${e.rowCount} rows)`
				: `ERROR (${e.error ?? "failed"})`;
			return `- [${status}] ${e.sql.replace(/\s+/g, " ").slice(0, 140)}`;
		});
		sections.push(`### Recent console output\n${lines.join("\n")}`);
	}
	if (imageNames.length > 0) {
		sections.push(`### Attached reference images\n${imageNames.map((n) => `- ${n}`).join("\n")}`);
	}
	sections.push(`### Request\n${params.request.trim()}`);
	return sections.join("\n\n");
}

export function DbAiPromptBar({
	workspaceId,
	connection,
	tables,
	currentSql,
	lastError,
	recentEntries,
	onApplySql,
	onClose,
}: DbAiPromptBarProps) {
	const t = useT();
	const projectId = useAppStore((s) => selectWorkspaceById(s, workspaceId)?.projectId);
	const allModels = useAppStore((s) => s.models);
	const hiddenModels = useAppStore((s) => s.hiddenModels);
	const { refreshing: modelsRefreshing, refresh: refreshModels } = useModelCatalog();
	const preferences = useModelPreferences(allModels);

	const [prompt, setPrompt] = useState("");
	const [pinnedTableKey, setPinnedTableKey] = useState("");
	const [modelKey, setModelKey] = useState<string | null>(null);
	const [thinking, setThinking] = useState<ThinkingLevel>("low");
	const [acp, setAcp] = useState<SelectedAcpModel | null>(null);
	const [images, setImages] = useState<AttachedImage[]>([]);
	const [sending, setSending] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const currentModel = useMemo(() => {
		if (!modelKey) return null;
		return allModels.find((m) => `${m.provider}/${m.id}` === modelKey || m.id === modelKey) ?? null;
	}, [allModels, modelKey]);

	const pickerModels = useMemo(
		() => selectPickerModels(allModels, hiddenModels, currentModel ? [currentModel] : []),
		[allModels, hiddenModels, currentModel],
	);

	const pinnedTable = useMemo(
		() => tables.find((tbl) => `${tbl.schema}.${tbl.name}` === pinnedTableKey),
		[tables, pinnedTableKey],
	);

	const quickPrompts = useMemo(() => {
		const list: string[] = [];
		if (lastError) list.push(t("db.ai.quickFixError"));
		if (pinnedTable) {
			list.push(`SELECT paginated with JOINs from ${pinnedTable.name}`);
			list.push(`GROUP BY stats & counts on ${pinnedTable.name}`);
		} else {
			list.push(t("db.ai.quickSelect"));
			list.push(t("db.ai.quickFindInCode"));
		}
		list.push(t("db.ai.quickExplain"));
		return list.slice(0, 4);
	}, [lastError, pinnedTable, t]);

	const addImageFile = (file: File) => {
		const reader = new FileReader();
		reader.onload = () => {
			const dataUrl = reader.result;
			if (typeof dataUrl !== "string") return;
			setImages((prev) => [
				...prev,
				{
					id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
					name: file.name || "pasted-image.png",
					dataUrl,
				},
			]);
		};
		reader.readAsDataURL(file);
	};

	const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
		for (const item of event.clipboardData.items) {
			if (item.type.startsWith("image/")) {
				const file = item.getAsFile();
				if (file) addImageFile(file);
			}
		}
	};

	const applyCopilotSql = async () => {
		const text = prompt.trim();
		if (!text || !connection) return;
		setSending(true);
		try {
			const res = await getTransport().request("db.ai.generateSql", {
				engine: connection.engine,
				schemaSummary: summarizeSchema(tables, pinnedTable),
				request: text,
				currentSql,
				lastError: lastError ?? undefined,
				workspaceId,
				model: modelKey ?? undefined,
				thinking,
				acp: toAcpModelSelection(acp) ?? undefined,
			});
			if (res.sql) {
				onApplySql(res.sql);
				setPrompt("");
				setImages([]);
				toast.success(t("db.ai.sqlInserted"));
			} else {
				toast.error(t("db.ai.sqlFailed"));
			}
		} catch {
			toast.error(t("db.ai.sqlFailed"));
		} finally {
			setSending(false);
		}
	};

	const sendToChat = async () => {
		const text = prompt.trim();
		if (!text) return;
		if (!connection) {
			toast.error(t("db.ai.selectConnectionFirst"));
			return;
		}
		const fullPrompt = buildDbAssistantPrompt({
			request: text,
			connection,
			pinnedTable,
			currentSql,
			lastError,
			recentEntries,
			imageNames: images.map((img) => img.name),
		});

		setSending(true);
		try {
			if (acp) {
				const opened = await createAcpChatInTab(
					workspaceId,
					acp.clientId,
					undefined,
					acp.model ? { configId: acp.model.configId, value: acp.model.value } : undefined,
					{ text: fullPrompt },
					acp.effort ? { configId: acp.effort.configId, value: acp.effort.value } : undefined,
				);
				if (!opened) toast.error(t("db.ai.openFailed"));
			} else {
				await startChatInTab(workspaceId, { prompt: fullPrompt });
			}
			setPrompt("");
			setImages([]);
			onClose();
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="mx-12 mt-8 flex flex-col gap-8 rounded-md bg-container-elevated-bg p-12">
			<div className="flex flex-wrap items-center gap-8">
				<span className="flex items-center gap-4 text-text-default tr-text-metadata">
					<RiSparklingLine className="size-14 text-primary" />
					{t("db.ai.title")}
				</span>

				{connection ? (
					<span className="rounded-sm bg-control-bg px-6 py-2 text-text-muted tr-text-metadata">
						[{DB_ENGINE_SHORT[connection.engine]}] {connection.name}
					</span>
				) : null}

				<select
					className={cn(DB_INPUT_CLASS, "h-control-s w-auto max-w-[190px]")}
					value={pinnedTableKey}
					onChange={(e) => setPinnedTableKey(e.target.value)}
				>
					<option value="">{t("db.ai.allTables")}</option>
					{tables.map((tbl) => (
						<option key={`${tbl.schema}.${tbl.name}`} value={`${tbl.schema}.${tbl.name}`}>
							{tbl.schema}.{tbl.name}
						</option>
					))}
				</select>

				<div className="ml-auto flex flex-wrap items-center gap-6">
					<AiModelConfigControl
						models={pickerModels}
						currentModel={currentModel}
						level={thinking}
						refreshing={modelsRefreshing}
						onRefresh={(force) => refreshModels(force)}
						preferences={preferences}
						selectedAcp={acp}
						projectId={projectId}
						workspaceId={workspaceId}
						defaultOption={{
							resolved: null,
							active: !modelKey && !acp,
							label: t("db.ai.modelAuto"),
							description: t("db.ai.modelAutoDescription"),
							onSelect: () => {
								setModelKey(null);
								setAcp(null);
							},
						}}
						onSelectNormal={({ model, level }) => {
							setModelKey(`${model.provider}/${model.id}`);
							setAcp(null);
							if (level) setThinking(level);
						}}
						onSelectNormalLevel={(level) => {
							setThinking(level);
							setAcp(null);
						}}
						onSelectAcp={setAcp}
						testId="db-ai-model-picker"
						acpTriggerTestId="db-ai-acp-picker"
						acpClearTestId="db-ai-acp-clear"
					/>
					<IconButton
						variant="ghost"
						size="s"
						icon={RiCloseLine}
						label={t("db.action.close")}
						onClick={onClose}
					/>
				</div>
			</div>

			<div className="flex flex-wrap gap-4">
				{quickPrompts.map((chip) => (
					<button
						key={chip}
						type="button"
						onClick={() => setPrompt(chip)}
						className="rounded-sm bg-control-bg px-8 py-2 text-text-muted tr-text-metadata transition-colors hover:bg-control-bg-hovered hover:text-text-default"
					>
						{chip}
					</button>
				))}
			</div>

			{images.length > 0 ? (
				<div className="flex flex-wrap gap-6">
					{images.map((img) => (
						<div
							key={img.id}
							className="relative flex items-center gap-6 rounded-sm bg-container-workspace-bg p-4 pr-8"
						>
							<img src={img.dataUrl} alt={img.name} className="size-24 rounded-xs object-cover" />
							<span className="max-w-[120px] truncate text-text-muted tr-text-metadata">
								{img.name}
							</span>
							<button
								type="button"
								aria-label={t("db.ai.removeImage")}
								onClick={() => setImages((prev) => prev.filter((item) => item.id !== img.id))}
								className="text-text-subtle hover:text-text-default"
							>
								<RiCloseLine className="size-12" />
							</button>
						</div>
					))}
				</div>
			) : null}

			<div className="flex items-center gap-6 rounded-md border border-border-default bg-container-workspace-bg px-8 py-4 focus-within:border-control-border-active">
				<input
					ref={fileInputRef}
					type="file"
					accept="image/*"
					className="hidden"
					onChange={(e) => {
						const file = e.currentTarget.files?.[0];
						if (file) addImageFile(file);
						e.currentTarget.value = "";
					}}
				/>
				<IconButton
					variant="ghost"
					size="s"
					icon={RiImageAddLine}
					label={t("db.ai.pasteImage")}
					onClick={() => fileInputRef.current?.click()}
				/>
				<input
					className="min-w-0 flex-1 bg-transparent py-4 text-text-default tr-text-ui placeholder:text-text-subtle focus:outline-none"
					value={prompt}
					onChange={(e) => setPrompt(e.target.value)}
					onPaste={handlePaste}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							void applyCopilotSql();
						}
					}}
					placeholder={t("db.ai.placeholder")}
				/>
				<Button
					variant="primary"
					size="s"
					disabled={sending || !prompt.trim() || !connection}
					onClick={() => void applyCopilotSql()}
				>
					<RiSparklingLine className="size-12" />
					{sending ? t("db.ai.generating") : t("db.ai.applySql")}
				</Button>
				<Button
					variant="outline"
					size="s"
					disabled={sending || !prompt.trim() || !connection}
					onClick={() => void sendToChat()}
				>
					<RiSendPlaneFill className="size-12" />
					{t("db.ai.openChat")}
				</Button>
			</div>
		</div>
	);
}
