import {
	RiArrowDownSLine,
	RiArrowRightSLine,
	RiDeleteBin6Line,
	RiFolderLine,
	RiFolderOpenLine,
	RiPencilLine,
} from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
	openContextMenuFromKeyboard,
} from "@thinkrail/ui/context-menu";
import type { GitChangelist } from "./gitChangelists";

export function GitChangelistFolder({
	list,
	count,
	collapsed,
	onToggle,
	onRename,
	onDelete,
}: {
	list: GitChangelist;
	count: number;
	collapsed: boolean;
	onToggle: () => void;
	onRename: () => void;
	onDelete: () => void;
}) {
	const t = useT();
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild onKeyDown={openContextMenuFromKeyboard}>
				<div
					data-testid="git-changelist-folder"
					data-changelist={list.id}
					className="group flex min-w-0 items-center gap-4 border-border-default border-t bg-container-elevated-bg px-8 py-4 first:border-t-0"
				>
					<button
						type="button"
						aria-expanded={!collapsed}
						onClick={onToggle}
						className="flex min-w-0 flex-1 items-center gap-4 text-left"
					>
						{collapsed ? (
							<RiArrowRightSLine className="size-14 shrink-0 text-text-muted" aria-hidden="true" />
						) : (
							<RiArrowDownSLine className="size-14 shrink-0 text-text-muted" aria-hidden="true" />
						)}
						{collapsed ? (
							<RiFolderLine className="size-14 shrink-0 text-text-muted" aria-hidden="true" />
						) : (
							<RiFolderOpenLine className="size-14 shrink-0 text-text-muted" aria-hidden="true" />
						)}
						<span className="min-w-0 flex-1 truncate tr-text-metadata text-text-default">
							{list.name}
						</span>
						<span className="shrink-0 tabular-nums tr-text-metadata text-text-subtle">{count}</span>
					</button>
					<div className="flex shrink-0 items-center gap-2 opacity-80 group-hover:opacity-100">
						<IconButton
							icon={RiPencilLine}
							label={t("git.changelists.rename")}
							variant="ghost"
							size="s"
							data-testid="git-changelist-rename"
							onClick={onRename}
						/>
						<IconButton
							icon={RiDeleteBin6Line}
							label={t("git.changelists.delete")}
							variant="ghost"
							size="s"
							data-testid="git-changelist-delete"
							onClick={onDelete}
						/>
					</div>
				</div>
			</ContextMenuTrigger>
			<ContextMenuContent data-testid="git-changelist-folder-menu">
				<ContextMenuItem data-testid="git-changelist-menu-rename" onSelect={onRename}>
					<RiPencilLine />
					<span>{t("git.changelists.rename")}</span>
				</ContextMenuItem>
				<ContextMenuSeparator />
				<ContextMenuItem data-testid="git-changelist-menu-delete" onSelect={onDelete}>
					<RiDeleteBin6Line />
					<span>{t("git.changelists.delete")}</span>
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}
