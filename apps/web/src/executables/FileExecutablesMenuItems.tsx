import { RiPlayLine, RiSettings3Line } from "@remixicon/react";
import type { FileExecutableEnvironment, FileExecutableMatchResult } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import {
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@thinkrail/ui/context-menu";
import { useEffect, useState } from "react";
import { SettingsSection, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import { runExecutableFile } from "./actions";
import { supportsFileExecutables } from "./store";

export function FileExecutablesMenuItems({
	workspaceId,
	path,
	kind,
	onOpenChange,
}: {
	workspaceId: string;
	path: string;
	kind: "file" | "dir";
	onOpenChange: (open: boolean) => void;
}) {
	const t = useT();
	const supported = useAppStore((s) => supportsFileExecutables(s.protocolVersion));
	const [matches, setMatches] = useState<FileExecutableMatchResult[] | null>(null);
	const [environment, setEnvironment] = useState<FileExecutableEnvironment | null>(null);
	useEffect(() => {
		if (!supported || kind !== "file") {
			setMatches(null);
			return;
		}
		let cancelled = false;
		getTransport()
			.request("file.executables.match", { workspaceId, file: path })
			.then(
				(res) => {
					if (!cancelled) {
						setMatches(res.matches);
						setEnvironment(res.environment);
					}
				},
				() => {
					if (!cancelled) setMatches([]);
				},
			);
		return () => {
			cancelled = true;
		};
	}, [supported, workspaceId, path, kind]);
	if (!supported || kind !== "file") return null;
	const openSettings = () => {
		onOpenChange(false);
		useAppStore.getState().openSettings(SettingsSection.Executables);
	};
	return (
		<>
			<ContextMenuSeparator />
			<ContextMenuSub>
				<ContextMenuSubTrigger data-testid="file-tree-executables">
					<RiPlayLine />
					{t("executables.files.runWith")}
				</ContextMenuSubTrigger>
				<ContextMenuSubContent>
					{matches === null ? (
						<ContextMenuItem disabled>{t("executables.loading")}</ContextMenuItem>
					) : matches.length === 0 ? (
						<ContextMenuItem disabled data-testid="file-tree-executables-none">
							{t("executables.files.none")}
						</ContextMenuItem>
					) : (
						matches.map((match) => (
							<ContextMenuSub key={match.ruleId}>
								<ContextMenuSubTrigger
									data-testid={`file-tree-executable-${match.ruleId}`}
									title={match.commandPreview}
								>
									<RiPlayLine />
									<span className="min-w-0 flex-1 truncate">
										{t("executables.files.runWithOne", { name: match.ruleName })}
									</span>
									<span className="tr-text-metadata text-text-subtle">
										{match.effectivePlacement === "sandbox"
											? t("executables.runs.placement.sandbox")
											: t("executables.runs.placement.host")}
									</span>
								</ContextMenuSubTrigger>
								<ContextMenuSubContent>
									<ContextMenuItem
										data-testid={`file-tree-executable-${match.ruleId}-sandbox`}
										title={
											environment?.sandboxActive
												? match.commandPreview
												: t("executables.files.sandboxUnavailable")
										}
										disabled={!environment?.sandboxActive}
										onSelect={(event) => {
											event.preventDefault();
											onOpenChange(false);
											void runExecutableFile(workspaceId, match.ruleId, path, "sandbox");
										}}
									>
										<RiPlayLine />
										{t("executables.files.runInSandbox")}
									</ContextMenuItem>
									<ContextMenuItem
										data-testid={`file-tree-executable-${match.ruleId}-host`}
										title={match.commandPreview}
										onSelect={(event) => {
											event.preventDefault();
											onOpenChange(false);
											void runExecutableFile(workspaceId, match.ruleId, path, "host");
										}}
									>
										<RiPlayLine />
										{t("executables.files.runOnHost")}
									</ContextMenuItem>
								</ContextMenuSubContent>
							</ContextMenuSub>
						))
					)}
					<ContextMenuSeparator />
					<ContextMenuItem
						data-testid="file-tree-executables-configure"
						onSelect={(event) => {
							event.preventDefault();
							openSettings();
						}}
					>
						<RiSettings3Line />
						{t("executables.files.configure")}
					</ContextMenuItem>
				</ContextMenuSubContent>
			</ContextMenuSub>
		</>
	);
}
