import { RiCloseLine, RiFileCopyLine, RiGitMergeLine } from "@remixicon/react";
import type { DbConnectionListItem, DbSchemaDiffResult } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useState } from "react";
import { createPortal } from "react-dom";
import { copyText } from "@/lib";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { DB_ENGINE_SHORT, DB_INPUT_CLASS, openDbQueryTab } from "./shared";

export function DbSchemaDiffDialog({
	open,
	workspaceId,
	connections,
	onClose,
}: {
	open: boolean;
	workspaceId: string;
	connections: DbConnectionListItem[];
	onClose: () => void;
}) {
	const t = useT();
	const [sourceId, setSourceId] = useState(connections[0]?.profile.id ?? "");
	const [targetId, setTargetId] = useState(
		connections[1]?.profile.id ?? connections[0]?.profile.id ?? "",
	);
	const [running, setRunning] = useState(false);
	const [diff, setDiff] = useState<DbSchemaDiffResult | null>(null);
	const [error, setError] = useState<string | null>(null);

	if (!open) return null;

	const runCompare = () => {
		if (!sourceId || !targetId) return;
		setRunning(true);
		setError(null);
		const run = async () => {
			const res = await getTransport().request("db.schema.diff", {
				sourceId,
				targetId,
			});
			setDiff(res);
		};
		void run()
			.catch((err) => setError(errorText(err)))
			.finally(() => setRunning(false));
	};

	const targetConn = connections.find((c) => c.profile.id === targetId);

	return createPortal(
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-16">
			<div className="flex max-h-[88vh] w-full max-w-[780px] flex-col overflow-hidden rounded-lg border border-border-default bg-container-elevated-bg">
				<div className="flex items-center justify-between border-border-muted border-b px-16 py-12">
					<div className="flex items-center gap-8">
						<RiGitMergeLine className="size-16 text-primary" />
						<h2 className="tr-title-compact text-text-default">{t("db.diff.title")}</h2>
					</div>
					<IconButton
						icon={RiCloseLine}
						label={t("common.close")}
						variant="ghost"
						size="s"
						onClick={onClose}
					/>
				</div>

				<div className="flex flex-wrap items-end gap-12 border-border-muted border-b p-16">
					<label className="flex min-w-[200px] flex-1 flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("db.diff.source")}</span>
						<select
							className={DB_INPUT_CLASS}
							value={sourceId}
							onChange={(e) => setSourceId(e.target.value)}
						>
							{connections.map(({ profile }) => (
								<option key={profile.id} value={profile.id}>
									[{DB_ENGINE_SHORT[profile.engine]}] {profile.name}
								</option>
							))}
						</select>
					</label>

					<label className="flex min-w-[200px] flex-1 flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("db.diff.target")}</span>
						<select
							className={DB_INPUT_CLASS}
							value={targetId}
							onChange={(e) => setTargetId(e.target.value)}
						>
							{connections.map(({ profile }) => (
								<option key={profile.id} value={profile.id}>
									[{DB_ENGINE_SHORT[profile.engine]}] {profile.name}
								</option>
							))}
						</select>
					</label>

					<Button
						variant="primary"
						size="m"
						disabled={running || !sourceId || !targetId}
						onClick={runCompare}
					>
						{running ? t("db.diff.comparing") : t("db.diff.compare")}
					</Button>
				</div>

				<div className="flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto p-16">
					{error ? (
						<div className="rounded-md border border-feedback-error bg-container-workspace-bg px-12 py-8 tr-text-metadata text-feedback-error">
							{error}
						</div>
					) : null}

					{diff ? (
						<>
							<div className="flex flex-wrap gap-8 tr-text-metadata">
								<span className="rounded-sm bg-feedback-warning-subtle px-8 py-4 text-feedback-warning">
									{t("db.diff.missingTables", { count: diff.summary.missingTables })}
								</span>
								<span className="rounded-sm bg-primary-subtle px-8 py-4 text-primary">
									{t("db.diff.modifiedTables", { count: diff.summary.modifiedTables })}
								</span>
								<span className="rounded-sm bg-control-bg px-8 py-4 text-text-muted">
									{t("db.diff.extraTables", { count: diff.summary.extraTables })}
								</span>
							</div>

							{diff.tables.length > 0 ? (
								<div className="flex flex-col gap-6">
									{diff.tables.map((tbl) => (
										<div
											key={`${tbl.schema}.${tbl.table}`}
											className="rounded-md border border-border-muted bg-container-workspace-bg p-12"
										>
											<div className="flex items-center justify-between gap-8">
												<span className="tr-code-text text-text-default">
													{tbl.schema}.{tbl.table}
												</span>
												<span
													className={cn(
														"rounded-sm px-6 py-2 tr-text-metadata",
														tbl.kind === "missing-in-target"
															? "bg-feedback-warning-subtle text-feedback-warning"
															: tbl.kind === "modified"
																? "bg-primary-subtle text-primary"
																: "bg-control-bg text-text-muted",
													)}
												>
													{tbl.kind}
												</span>
											</div>
											{tbl.columns.length > 0 ? (
												<ul className="mt-6 flex flex-col gap-2 tr-code-text text-text-muted">
													{tbl.columns.map((col) => (
														<li key={col.column}>
															{col.column}: {col.kind}
															{col.sourceType
																? ` (${col.targetType ?? "—"} → ${col.sourceType})`
																: ""}
														</li>
													))}
												</ul>
											) : null}
										</div>
									))}
								</div>
							) : null}

							<div className="flex flex-col gap-6">
								<div className="flex items-center justify-between">
									<span className="tr-text-metadata text-text-muted">
										{t("db.diff.migrationSql")}
									</span>
									<div className="flex items-center gap-6">
										<Button
											variant="ghost"
											size="s"
											onClick={() => {
												void copyText(diff.migrationSql);
												toast.info(t("db.query.consoleCopied"));
											}}
										>
											<RiFileCopyLine className="size-12" />
											{t("common.copy")}
										</Button>
										{targetConn ? (
											<Button
												variant="outline"
												size="s"
												onClick={() => {
													openDbQueryTab({
														workspaceId,
														connectionId: targetConn.profile.id,
														connectionName: targetConn.profile.name,
														initialSql: diff.migrationSql,
													});
													onClose();
												}}
											>
												{t("db.diff.openInConsole")}
											</Button>
										) : null}
									</div>
								</div>
								<pre className="max-h-60 overflow-auto rounded-md border border-border-default bg-container-content-bg p-12 tr-code-text text-text-default">
									{diff.migrationSql}
								</pre>
							</div>
						</>
					) : (
						<p className="py-24 text-center tr-text-ui text-text-muted">{t("db.diff.emptyHint")}</p>
					)}
				</div>
			</div>
		</div>,
		document.body,
	);
}
