import { RiDatabase2Line, RiDeleteBinLine, RiRefreshLine } from "@remixicon/react";
import type { CodeIndexUsageSnapshot } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function projectDisplayName(workspaceRoot: string): string {
	const parts = workspaceRoot.split(/[\\/]/).filter(Boolean);
	return parts.at(-1) ?? workspaceRoot;
}

export function CodeIndexSettingsSection() {
	const t = useT();
	const [usage, setUsage] = useState<CodeIndexUsageSnapshot | null>(null);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState<string | null>(null);

	const loadUsage = useCallback(async () => {
		setLoading(true);
		try {
			const snap = await getTransport().request("codeIndex.usage", {});
			setUsage(snap);
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadUsage();
	}, [loadUsage]);

	const handleClear = async (scope: "project" | "orphans" | "all", projectKey?: string) => {
		setBusy(projectKey ?? scope);
		try {
			const next = await getTransport().request("codeIndex.clear", {
				scope,
				...(projectKey ? { projectKey } : {}),
			});
			setUsage(next);
			toast.success(
				scope === "all"
					? t("settings.codeIndex.clearedAll")
					: scope === "orphans"
						? t("settings.codeIndex.clearedOrphans")
						: t("settings.codeIndex.clearedProject"),
			);
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setBusy(null);
		}
	};

	return (
		<section className="flex min-w-0 flex-col gap-12 rounded-md border border-border-default bg-control-bg px-16 py-12">
			<div className="flex flex-wrap items-start justify-between gap-8">
				<div className="flex min-w-0 flex-1 flex-col gap-4">
					<div className="flex items-center gap-6">
						<RiDatabase2Line className="size-16 shrink-0 text-primary" aria-hidden="true" />
						<h3 className="m-0 tr-title-compact text-text-default">
							{t("settings.codeIndex.title")}
						</h3>
					</div>
					<p className="m-0 tr-text-metadata text-text-muted">
						{t("settings.codeIndex.description")}
					</p>
				</div>
				<div className="flex shrink-0 flex-wrap items-center gap-6">
					<Button
						size="s"
						variant="outline"
						iconLeft={RiRefreshLine}
						disabled={loading || busy !== null}
						onClick={() => void loadUsage()}
					>
						{t("settings.codeLanguages.refresh")}
					</Button>
					{usage && usage.orphanLibrariesCount > 0 ? (
						<Button
							size="s"
							variant="outline"
							iconLeft={RiDeleteBinLine}
							disabled={busy !== null}
							onClick={() => void handleClear("orphans")}
						>
							{t("settings.codeIndex.pruneOrphans", { count: usage.orphanLibrariesCount })}
						</Button>
					) : null}
					{usage && usage.totalBytes > 0 ? (
						<Button
							size="s"
							variant="outline"
							iconLeft={RiDeleteBinLine}
							disabled={busy !== null}
							onClick={() => void handleClear("all")}
						>
							{t("settings.codeIndex.clearAll")}
						</Button>
					) : null}
				</div>
			</div>

			{usage ? (
				<>
					<div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
						<div className="rounded-sm border border-border-default bg-container-content-bg px-12 py-8">
							<div className="tr-text-metadata text-text-muted">
								{t("settings.codeIndex.totalDisk")}
							</div>
							<div className="tr-title-compact tabular-nums text-text-default">
								{formatBytes(usage.totalBytes)}
							</div>
						</div>
						<div className="rounded-sm border border-border-default bg-container-content-bg px-12 py-8">
							<div className="tr-text-metadata text-text-muted">
								{t("settings.codeIndex.projectsCount", { count: usage.projects.length })}
							</div>
							<div className="tr-title-compact tabular-nums text-text-default">
								{formatBytes(usage.projectsBytes)}
							</div>
						</div>
						<div className="rounded-sm border border-border-default bg-container-content-bg px-12 py-8">
							<div className="tr-text-metadata text-text-muted">
								{t("settings.codeIndex.librariesCount", { count: usage.libraries.length })}
							</div>
							<div className="tr-title-compact tabular-nums text-text-default">
								{formatBytes(usage.librariesBytes)}
							</div>
						</div>
					</div>

					{usage.projects.length === 0 ? (
						<p className="m-0 tr-text-metadata text-text-subtle">{t("settings.codeIndex.empty")}</p>
					) : (
						<ul className="flex min-w-0 flex-col gap-6">
							{usage.projects.map((proj) => (
								<li
									key={proj.key}
									className="flex min-w-0 items-center justify-between gap-8 rounded-sm border border-border-default bg-container-content-bg px-12 py-8"
								>
									<div className="flex min-w-0 flex-1 flex-col gap-2">
										<span className="truncate tr-text-ui text-text-default">
											{projectDisplayName(proj.workspaceRoot)}
										</span>
										<span
											className="truncate tr-code-text-small text-text-subtle"
											title={proj.workspaceRoot}
										>
											{proj.workspaceRoot}
										</span>
										<span className="tr-text-metadata tabular-nums text-text-muted">
											{t("settings.codeIndex.projectStats", {
												files: proj.filesCount,
												types: proj.typesCount,
												members: proj.membersCount,
												deps: proj.depsCount,
											})}
										</span>
									</div>
									<div className="flex shrink-0 items-center gap-8">
										<span className="tr-code-text-small tabular-nums text-text-default">
											{formatBytes(proj.sizeBytes)}
										</span>
										<IconButton
											size="s"
											variant="ghost"
											icon={RiDeleteBinLine}
											label={t("settings.codeIndex.clearProject")}
											disabled={busy !== null}
											onClick={() => void handleClear("project", proj.key)}
										/>
									</div>
								</li>
							))}
						</ul>
					)}
				</>
			) : null}
		</section>
	);
}
