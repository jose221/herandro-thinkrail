import {
	RiAddLine,
	RiArrowDownLine,
	RiArrowUpLine,
	RiGitMergeLine,
	RiGitPullRequestLine,
	RiRefreshLine,
} from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@thinkrail/ui/dropdown-menu";
import type { ReactNode } from "react";

export function GitActionsMenu({
	busy,
	onFetch,
	onPull,
	onPush,
	onMerge,
	onNewBranch,
	onPullRequest,
	children,
}: {
	busy: boolean;
	onFetch: () => void;
	onPull: () => void;
	onPush: () => void;
	onMerge: () => void;
	onNewBranch: () => void;
	onPullRequest: () => void;
	children: ReactNode;
}) {
	const t = useT();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
			<DropdownMenuContent align="end" data-testid="git-actions-menu">
				<DropdownMenuLabel>{t("git.menu.sync")}</DropdownMenuLabel>
				<DropdownMenuGroup>
					<DropdownMenuItem
						disabled={busy}
						data-testid="git-action-fetch"
						onSelect={() => onFetch()}
					>
						<RiRefreshLine />
						<span>{t("git.fetch")}</span>
					</DropdownMenuItem>
					<DropdownMenuItem disabled={busy} data-testid="git-action-pull" onSelect={() => onPull()}>
						<RiArrowDownLine />
						<span>{t("git.pull")}</span>
					</DropdownMenuItem>
					<DropdownMenuItem disabled={busy} data-testid="git-action-push" onSelect={() => onPush()}>
						<RiArrowUpLine />
						<span>{t("git.push")}</span>
					</DropdownMenuItem>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("git.menu.branches")}</DropdownMenuLabel>
				<DropdownMenuGroup>
					<DropdownMenuItem
						disabled={busy}
						data-testid="git-action-merge"
						onSelect={() => onMerge()}
					>
						<RiGitMergeLine />
						<span>{t("git.mergeAction")}</span>
					</DropdownMenuItem>
					<DropdownMenuItem
						disabled={busy}
						data-testid="git-action-new-branch"
						onSelect={() => onNewBranch()}
					>
						<RiAddLine />
						<span>{t("git.newBranch")}</span>
					</DropdownMenuItem>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("git.menu.remote")}</DropdownMenuLabel>
				<DropdownMenuItem
					disabled={busy}
					data-testid="git-action-pr"
					onSelect={() => onPullRequest()}
				>
					<RiGitPullRequestLine />
					<span>{t("git.pr")}</span>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
