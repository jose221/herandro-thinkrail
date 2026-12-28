import { RiCloseLine, RiSendPlaneFill, RiSparklingLine } from "@remixicon/react";
import type { DbConnectionProfile, DbHistoryEntry, DbTableInfo } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useState } from "react";
import { AcpWorkspacePicker, createAcpChatInTab, type SelectedAcpModel } from "@/acp";
import { selectWorkspaceById, toast, useAppStore } from "@/store";
import { startChatInTab } from "../openChat";
import { DB_ENGINE_SHORT, DB_INPUT_CLASS } from "./shared";

interface DbAiPromptBarProps {
	workspaceId: string;
	connection: DbConnectionProfile | undefined;
	tables: DbTableInfo[];
	currentSql: string;
	lastError: string | null;
	recentEntries: DbHistoryEntry[];
	onClose: () => void;
}

function buildDbAssistantPrompt(params: {
	request: string;
	connection: DbConnectionProfile;
	pinnedTable: DbTableInfo | undefined;
	currentSql: string;
	lastError: string | null;
	recentEntries: DbHistoryEntry[];
}): string {
	const { connection, pinnedTable, currentSql, lastError, recentEntries } = params;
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
		"Use the workspace files (controllers, models, repositories, services) AND ThinkRail's `db_*` tools (`db_inspect_schema`, `db_query`, `db_explain`, `db_console_output`, `db_history`) as needed to answer accurately using this exact connection.",
	];

	if (pinnedTable) {
		const cols = pinnedTable.columns
			.map((c) => `${c.name}:${c.type}${c.isPrimaryKey ? " PK" : ""}${c.isForeignKey ? " FK" : ""}`)
			.join(", ");
		sections.push(
			`### Pinned table: \`${pinnedTable.schema}.${pinnedTable.name}\`\nColumns: ${cols}`,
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
	onClose,
}: DbAiPromptBarProps) {
	const t = useT();
	const projectId = useAppStore((s) => selectWorkspaceById(s, workspaceId)?.projectId);
	const [prompt, setPrompt] = useState("");
	const [pinnedTableKey, setPinnedTableKey] = useState("");
	const [acp, setAcp] = useState<SelectedAcpModel | null>(null);
	const [sending, setSending] = useState(false);

	const quickPrompts = [
		t("db.ai.quickFindInCode"),
		t("db.ai.quickExplain"),
		t("db.ai.quickFixError"),
		t("db.ai.quickSelect"),
	];

	const send = async (overrideText?: string) => {
		const text = (overrideText ?? prompt).trim();
		if (!text) return;
		if (!connection) {
			toast.error(t("db.ai.selectConnectionFirst"));
			return;
		}
		const pinnedTable = tables.find((tbl) => `${tbl.schema}.${tbl.name}` === pinnedTableKey);
		const fullPrompt = buildDbAssistantPrompt({
			request: text,
			connection,
			pinnedTable,
			currentSql,
			lastError,
			recentEntries,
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
			onClose();
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="flex flex-col gap-8 border-b border-border-muted bg-container-elevated-bg px-12 py-8">
			<div className="flex flex-wrap items-center gap-6">
				<span className="flex items-center gap-4 text-text-default tr-text-metadata">
					<RiSparklingLine className="size-14 text-text-muted" />
					{t("db.ai.title")}
				</span>

				{connection && (
					<span className="rounded-sm border border-border-muted bg-container-workspace-bg px-6 py-2 text-text-muted tr-text-metadata">
						[{DB_ENGINE_SHORT[connection.engine]}] {connection.name}
					</span>
				)}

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

				<div className="ml-auto flex items-center gap-4">
					<AcpWorkspacePicker
						projectId={projectId}
						workspaceId={workspaceId}
						selected={acp}
						triggerVariant="button"
						triggerTestId="db-ai-acp-picker"
						clearTestId="db-ai-acp-clear"
						onSelect={setAcp}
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
						className="rounded-sm border border-border-muted bg-container-workspace-bg px-8 py-2 text-text-muted tr-text-metadata transition-colors hover:bg-control-bg-hovered hover:text-text-default"
					>
						{chip}
					</button>
				))}
			</div>

			<div className="flex items-center gap-6">
				<input
					className={cn(DB_INPUT_CLASS, "flex-1")}
					value={prompt}
					onChange={(e) => setPrompt(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							void send();
						}
					}}
					placeholder={t("db.ai.placeholder")}
				/>
				<Button
					variant="primary"
					size="s"
					disabled={sending || !prompt.trim() || !connection}
					onClick={() => void send()}
				>
					<RiSendPlaneFill className="size-12" />
					{acp ? t("db.ai.sendAcp") : t("db.ai.sendPi")}
				</Button>
			</div>
		</div>
	);
}
