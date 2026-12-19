import { RiFolderAddLine, RiFolderLine } from "@remixicon/react";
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
	path,
	lists,
	currentListId,
	onMove,
	onCreate,
	children,
}: {
	path: string;
	lists: readonly GitChangelist[];
	currentListId: string | null;
	onMove: (path: string, listId: string | null) => void;
	onCreate: (path: string) => void;
	children: ReactNode;
}) {
	const t = useT();
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild onKeyDown={openContextMenuFromKeyboard}>
				{children}
			</ContextMenuTrigger>
			<ContextMenuContent data-testid="git-change-changelist-menu">
				<ContextMenuSub>
					<ContextMenuSubTrigger data-testid="git-move-to-changelist">
						<RiFolderLine />
						<span>{t("git.changelists.moveTo")}</span>
					</ContextMenuSubTrigger>
					<ContextMenuSubContent>
						<ContextMenuItem
							disabled={currentListId === null}
							data-testid="git-changelist-move-default"
							onSelect={() => onMove(path, null)}
						>
							{t("git.changelists.defaultName")}
						</ContextMenuItem>
						{lists.map((list) => (
							<ContextMenuItem
								key={list.id}
								disabled={currentListId === list.id}
								data-testid="git-changelist-move-target"
								onSelect={() => onMove(path, list.id)}
							>
								{list.name}
							</ContextMenuItem>
						))}
						<ContextMenuSeparator />
						<ContextMenuItem
							data-testid="git-changelist-create-with-file"
							onSelect={() => onCreate(path)}
						>
							<RiFolderAddLine />
							<span>{t("git.changelists.newWithFile")}</span>
						</ContextMenuItem>
					</ContextMenuSubContent>
				</ContextMenuSub>
				{currentListId !== null ? (
					<ContextMenuItem
						data-testid="git-changelist-remove-file"
						onSelect={() => onMove(path, null)}
					>
						{t("git.changelists.remove")}
					</ContextMenuItem>
				) : null}
			</ContextMenuContent>
		</ContextMenu>
	);
}
