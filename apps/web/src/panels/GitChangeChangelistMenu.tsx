import {
	RiAddLine,
	RiDeleteBin6Line,
	RiFolderAddLine,
	RiFolderLine,
	RiSubtractLine,
} from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuTrigger,
	openContextMenuFromKeyboard,
} from "@thinkrail/ui/context-menu";
import type { ReactNode } from "react";
import type { GitChangelist } from "./gitChangelists";

export function GitChangeChangelistMenu({
	paths,
	lists,
	currentListId,
	isStaged = false,
	onMove,
	onCreate,
	onStage,
	onUnstage,
	onDiscard,
	children,
}: {
	paths: readonly string[];
	lists: readonly GitChangelist[];
	currentListId: string | null;
	isStaged?: boolean;
	onMove: (paths: readonly string[], listId: string | null) => void;
	onCreate: (paths: readonly string[]) => void;
	onStage?: (paths: readonly string[]) => void;
	onUnstage?: (paths: readonly string[]) => void;
	onDiscard?: (paths: readonly string[]) => void;
	children: ReactNode;
}) {
	const t = useT();
	const countSuffix = paths.length > 1 ? ` (${paths.length})` : "";
	const singleListId = paths.length === 1 ? currentListId : null;
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild onKeyDown={openContextMenuFromKeyboard}>
				{children}
			</ContextMenuTrigger>
			<ContextMenuContent data-testid="git-change-changelist-menu">
				<ContextMenuSub>
					<ContextMenuSubTrigger data-testid="git-move-to-changelist">
						<RiFolderLine />
						<span>
							{t("git.changelists.moveTo")}
							{countSuffix}
						</span>
					</ContextMenuSubTrigger>
					<ContextMenuSubContent>
						<ContextMenuItem
							disabled={paths.length === 1 && singleListId === null}
							data-testid="git-changelist-move-default"
							onSelect={() => onMove(paths, null)}
						>
							{t("git.changelists.defaultName")}
						</ContextMenuItem>
						{lists.map((list) => (
							<ContextMenuItem
								key={list.id}
								disabled={paths.length === 1 && singleListId === list.id}
								data-testid="git-changelist-move-target"
								onSelect={() => onMove(paths, list.id)}
							>
								{list.name}
							</ContextMenuItem>
						))}
						<ContextMenuSeparator />
						<ContextMenuItem
							data-testid="git-changelist-create-with-file"
							onSelect={() => onCreate(paths)}
						>
							<RiFolderAddLine />
							<span>
								{t("git.changelists.newWithFile")}
								{countSuffix}
							</span>
						</ContextMenuItem>
					</ContextMenuSubContent>
				</ContextMenuSub>
				{singleListId !== null ? (
					<ContextMenuItem
						data-testid="git-changelist-remove-file"
						onSelect={() => onMove(paths, null)}
					>
						{t("git.changelists.remove")}
					</ContextMenuItem>
				) : null}
				<ContextMenuSeparator />
				{isStaged && onUnstage ? (
					<ContextMenuItem onSelect={() => onUnstage(paths)}>
						<RiSubtractLine />
						<span>
							{t("git.unstage")}
							{countSuffix}
						</span>
					</ContextMenuItem>
				) : null}
				{!isStaged && onStage ? (
					<ContextMenuItem onSelect={() => onStage(paths)}>
						<RiAddLine />
						<span>
							{t("git.stage")}
							{countSuffix}
						</span>
					</ContextMenuItem>
				) : null}
				{!isStaged && onDiscard ? (
					<ContextMenuItem
						onSelect={() => onDiscard(paths)}
						className="text-feedback-error focus:text-feedback-error"
					>
						<RiDeleteBin6Line />
						<span>
							{t("git.discard")}
							{countSuffix}
						</span>
					</ContextMenuItem>
				) : null}
			</ContextMenuContent>
		</ContextMenu>
	);
}
