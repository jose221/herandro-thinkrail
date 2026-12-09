import {
	RiArrowRightUpLine,
	RiCloseLine,
	RiCodeSSlashLine,
	RiSearchEyeLine,
} from "@remixicon/react";
import type { IdeLocation, IdeNavigationSource } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { cn } from "@thinkrail/ui/utils";
import { useMemo } from "react";

interface FileGroup {
	path: string;
	items: IdeLocation[];
}

function groupByFile(locations: readonly IdeLocation[]): FileGroup[] {
	const groups = new Map<string, IdeLocation[]>();
	for (const location of locations) {
		const bucket = groups.get(location.path);
		if (bucket) bucket.push(location);
		else groups.set(location.path, [location]);
	}
	return [...groups].map(([path, items]) => ({ path, items }));
}

function HighlightedPreview({ preview, symbol }: { preview: string; symbol: string }) {
	if (!symbol) return <>{preview}</>;
	const parts = preview.split(symbol);
	if (parts.length === 1) return <>{preview}</>;
	return (
		<>
			{parts.map((part, index) => (
				<span key={`${part}:${index}`}>
					{part}
					{index < parts.length - 1 ? (
						<mark className="rounded-xs bg-primary-soft px-2 text-primary">{symbol}</mark>
					) : null}
				</span>
			))}
		</>
	);
}

export function FileUsagesPanel({
	symbol,
	locations,
	source,
	loading,
	onClose,
	onOpen,
}: {
	symbol: string;
	locations: readonly IdeLocation[];
	source: IdeNavigationSource;
	loading: boolean;
	onClose: () => void;
	onOpen: (location: IdeLocation) => void;
}) {
	const t = useT();
	const groups = useMemo(() => groupByFile(locations), [locations]);

	return (
		<div
			data-testid="file-usages-panel"
			className="absolute top-12 right-12 z-30 flex max-h-[30rem] w-[32rem] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-lg border border-border-default bg-container-elevated-bg shadow-[var(--shadow-md)]"
		>
			<header className="flex shrink-0 items-center gap-8 border-border-default border-b bg-container-header-bg px-12 py-8">
				<span className="flex size-24 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary">
					<RiCodeSSlashLine className="size-16" aria-hidden="true" />
				</span>
				<div className="flex min-w-0 flex-1 flex-col">
					<span className="flex min-w-0 items-center gap-6">
						<code className="truncate tr-code-text text-text-default">{symbol}</code>
						<span className="shrink-0 rounded-full bg-control-bg px-6 py-2 tabular-nums tr-text-metadata text-text-muted">
							{locations.length}
						</span>
					</span>
					<span className="truncate tr-text-metadata text-text-subtle">
						{groups.length === 1
							? t("panels.filePane.usagesInFile", { count: groups[0]?.items.length ?? 0 })
							: t("panels.filePane.usagesInFiles", { count: groups.length })}
					</span>
				</div>
				<span
					className={cn(
						"shrink-0 rounded-full px-6 py-2 tr-text-metadata",
						source === "lsp"
							? "bg-feedback-success-subtle text-feedback-success"
							: "bg-primary-soft text-primary",
					)}
				>
					{source === "lsp"
						? t("panels.filePane.usagesSourceLsp")
						: t("panels.filePane.usagesSourceIndex")}
				</span>
				<IconButton
					size="s"
					variant="ghost"
					icon={RiCloseLine}
					label={t("panels.filePane.usages")}
					onClick={onClose}
				/>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto p-4">
				{loading ? (
					<LoadingRegion rows={4} className="p-8" />
				) : groups.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-6 px-12 py-16 text-center text-text-subtle">
						<RiSearchEyeLine className="size-24" aria-hidden="true" />
						<p className="tr-text-metadata">{t("panels.filePane.noResults")}</p>
					</div>
				) : (
					<div className="flex flex-col gap-2">
						{groups.map((group) => (
							<section key={group.path} className="flex min-w-0 flex-col">
								<div className="sticky top-0 z-10 flex min-w-0 items-center gap-6 bg-container-elevated-bg px-8 py-4">
									<FileTypeIcon path={group.path} className="size-14 shrink-0" />
									<span
										className="min-w-0 flex-1 truncate tr-text-metadata text-text-muted"
										title={group.path}
									>
										{group.path}
									</span>
									<span className="shrink-0 tabular-nums tr-text-metadata text-text-subtle">
										{group.items.length}
									</span>
								</div>
								<ul className="flex flex-col">
									{group.items.map((location) => (
										<li key={`${location.path}:${location.line}:${location.column}`}>
											<button
												type="button"
												onClick={() => onOpen(location)}
												className="group flex w-full min-w-0 items-center gap-8 rounded-sm py-2 pr-8 pl-24 text-left transition-colors hover:bg-control-bg-hovered"
											>
												<span className="w-32 shrink-0 text-right tabular-nums tr-code-text-small text-text-subtle group-hover:text-text-muted">
													{location.line}
												</span>
												<code className="min-w-0 flex-1 truncate tr-code-text-small text-text-muted group-hover:text-text-default">
													<HighlightedPreview
														preview={location.preview ?? symbol}
														symbol={symbol}
													/>
												</code>
												<RiArrowRightUpLine
													className="size-12 shrink-0 text-text-subtle opacity-0 transition-opacity group-hover:opacity-100"
													aria-hidden="true"
												/>
											</button>
										</li>
									))}
								</ul>
							</section>
						))}
					</div>
				)}
			</div>
		</div>
	);
}
