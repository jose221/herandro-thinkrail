import {
	RiFileCopyLine as Copy,
	RiFileCopy2Line as CopyEntry,
	RiScissorsCutLine as Cut,
	RiFileAddLine as NewFile,
	RiFolderAddLine as NewFolder,
	RiArrowRightUpLine as OpenTab,
	RiClipboardLine as Paste,
	RiEditLine as Rename,
	RiDeleteBinLine as Trash,
} from "@remixicon/react";
import type { FileNode } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { describeResource, PENDING_TEXT_META } from "@thinkrail/resource-renderers";
import { Button } from "@thinkrail/ui/button";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
	openContextMenuFromKeyboard,
} from "@thinkrail/ui/context-menu";
import {
	folderRevealMissed,
	folderRevealPaths,
	listingMissesReveal,
	type ResolvedFolderChain,
	resolveFolderChain,
} from "@thinkrail/ui/folder-chains";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { TreeRow } from "@thinkrail/ui/tree-row";
import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { statusLetter } from "../chat/planView";
import { FileExecutablesMenuItems } from "../executables";
import { fileName, firstClickOnly } from "../lib";
import {
	selectFilesTreeView,
	selectWorkspaceIsRunning,
	supportsArtifacts,
	type TabIntent,
	useAppStore,
} from "../store";
import { getTransport } from "../transport";
import { ConfirmDialog } from "./ConfirmDialog";
import { type ChangeMarks, statusMarkClass } from "./changesModel";
import { holdEditorWarm, useEditorWarm, warmOnHover } from "./editorWarm";
import { FileEntryDialog, type FileEntryDialogMode } from "./FileEntryDialog";
import {
	copyWorkspacePath,
	createDirEntry,
	createFileEntry,
	deleteEntry,
	pasteDestination,
	pasteInto,
	renameEntry,
	supportsEditorCoding,
	supportsFileMutations,
	supportsFsReveal,
} from "./fileTreeActions";
import { OpenInBrowserMenuItem } from "./OpenInBrowserButton";
import { KEYBOARD_OPEN, type OpenTabOptions, openFileInTab, treeOpenFocus } from "./openTabs";
import { RevealInFileManagerMenuItem } from "./RevealMenuItems";
import { Tree, treeRowKey, useTreeKeys } from "./treeNavigation";
import { useWorkspaceRead } from "./useWorkspaceRead";

type SetPathsExpanded = (paths: readonly string[], expanded: boolean) => void;
type WarmFile = ((path: string) => void) | undefined;
type RequestDelete = (path: string) => void;
type RequestEntryAction = (mode: FileEntryDialogMode) => void;

interface DeleteRequest {
	path: string;
	open: boolean;
}

export interface RevealTarget {
	path: string;
}

interface TreeFocus {
	activePath: string | null;
	revealTarget: RevealTarget | null;
	onRevealed: () => void;
}

export function FileTree({
	workspaceId,
	marks,
	...focus
}: TreeFocus & { workspaceId: string; marks: ChangeMarks }) {
	const t = useT();
	const [nodes, setNodes] = useState<FileNode[] | null>(null);
	const [deleteRequest, setDeleteRequest] = useState<DeleteRequest | null>(null);
	const [entryDialog, setEntryDialog] = useState<FileEntryDialogMode | null>(null);
	const expanded = useAppStore((s) => selectFilesTreeView(s, workspaceId).expanded);
	const expandedPaths = useMemo(() => new Set(expanded), [expanded]);
	const warm = useEditorWarm();
	const warmFile: WarmFile = warm
		? (path) => warm(describeResource(workspaceId, path, PENDING_TEXT_META))
		: undefined;

	const setPathsExpanded: SetPathsExpanded = (paths, next) =>
		useAppStore.getState().setFilesTreeExpanded(workspaceId, paths, next);

	const { revealTarget, onRevealed } = focus;
	const reloadedFor = useRef<RevealTarget | null>(null);
	const { reload } = useWorkspaceRead(
		workspaceId,
		(id) => getTransport().request("fs.readDir", { workspaceId: id, path: "." }),
		{
			onResult: (result) => setNodes(result),
			onFailure: () => {
				setNodes((prev) => prev ?? []);
				if (revealTarget && reloadedFor.current === revealTarget) onRevealed();
			},
			onSwitch: () => setNodes(null),
		},
	);

	const loading = nodes === null;
	useEffect(() => (loading ? holdEditorWarm() : undefined), [loading]);
	useEffect(() => {
		if (nodes === null || !revealTarget || !listingMissesReveal(nodes, revealTarget.path)) return;
		if (reloadedFor.current === revealTarget) onRevealed();
		else {
			reloadedFor.current = revealTarget;
			reload();
		}
	}, [nodes, revealTarget, onRevealed, reload]);

	if (nodes === null) return <LoadingRegion rows={8} className="px-4 py-4" />;
	if (nodes.length === 0) return <EmptyTree workspaceId={workspaceId} />;
	return (
		<>
			<Tree
				label={t("panels.fileTree.label")}
				focusList="files"
				className="flex flex-col motion-safe:animate-reveal"
				onOpenKept={(path) =>
					void openFileInTab(workspaceId, path, "keep", undefined, KEYBOARD_OPEN)
				}
			>
				{nodes.map((node) => (
					<FileNodeRow
						key={node.path}
						node={node}
						level={1}
						workspaceId={workspaceId}
						marks={marks}
						focus={focus}
						expandedPaths={expandedPaths}
						setPathsExpanded={setPathsExpanded}
						warmFile={warmFile}
						onDelete={(path) => setDeleteRequest({ path, open: true })}
						onEntryAction={setEntryDialog}
					/>
				))}
			</Tree>
			{deleteRequest ? (
				<DeleteEntryDialog
					workspaceId={workspaceId}
					request={deleteRequest}
					onClose={() => setDeleteRequest({ ...deleteRequest, open: false })}
				/>
			) : null}
			<FileEntryDialog
				mode={entryDialog}
				onOpenChange={(open) => {
					if (!open) setEntryDialog(null);
				}}
				onConfirm={async (value) => {
					if (!entryDialog) return;
					if (entryDialog.kind === "create-file") {
						await createFileEntry(workspaceId, entryDialog.parentDirectory, value);
					} else if (entryDialog.kind === "create-dir") {
						await createDirEntry(workspaceId, entryDialog.parentDirectory, value);
					} else {
						await renameEntry(workspaceId, entryDialog.path, value);
					}
				}}
			/>
		</>
	);
}

function EmptyTree({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const canPaste = useAppStore(
		(s) => supportsFileMutations(s.protocolVersion) && s.fileClipboard !== null,
	);
	return (
		<div className="flex items-center gap-8 px-4 py-4">
			<p className="tr-text-metadata text-text-muted">{t("panels.fileTree.empty")}</p>
			{canPaste ? (
				<Button
					variant="ghost"
					size="s"
					iconLeft={Paste}
					data-testid="file-tree-paste-root"
					onClick={() => void pasteInto(workspaceId, ".")}
				>
					{t("panels.fileTree.paste")}
				</Button>
			) : null}
		</div>
	);
}

function DeleteEntryDialog({
	workspaceId,
	request,
	onClose,
}: {
	workspaceId: string;
	request: DeleteRequest;
	onClose: () => void;
}) {
	const t = useT();
	const agentWorking = useAppStore((s) => selectWorkspaceIsRunning(s, workspaceId));
	return (
		<ConfirmDialog
			open={request.open}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			title={t("panels.fileTree.deleteTitle", { name: fileName(request.path) })}
			description={
				<>
					{t("panels.fileTree.deleteDescription", { path: request.path })}
					{agentWorking ? (
						<span data-testid="file-tree-delete-agent-working" className="mt-4 block">
							{t("panels.fileTree.deleteAgentWorking")}
						</span>
					) : null}
				</>
			}
			confirmLabel={t("common.delete")}
			destructive
			confirmTestId="file-tree-delete-confirm"
			onConfirm={() => void deleteEntry(workspaceId, request.path)}
		/>
	);
}

function FileNodeRow({
	node,
	level,
	workspaceId,
	marks,
	focus,
	expandedPaths,
	setPathsExpanded,
	warmFile,
	onDelete,
	onEntryAction,
}: {
	node: FileNode;
	level: number;
	workspaceId: string;
	marks: ChangeMarks;
	focus: TreeFocus;
	expandedPaths: ReadonlySet<string>;
	setPathsExpanded: SetPathsExpanded;
	warmFile: WarmFile;
	onDelete: RequestDelete;
	onEntryAction: RequestEntryAction;
}) {
	const isDir = node.kind === "dir";
	const [directory, setDirectory] = useState<ResolvedFolderChain<FileNode> | null>(null);
	const pendingExpand = useRef(false);

	const { reload } = useWorkspaceRead(
		isDir ? workspaceId : null,
		(id) =>
			resolveFolderChain(node, (path) =>
				getTransport().request("fs.readDir", { workspaceId: id, path }),
			),
		{
			onResult: (result) => {
				setDirectory(result);
				if (!pendingExpand.current) return;
				pendingExpand.current = false;
				setPathsExpanded(result.paths, true);
			},
			onFailure: () => {
				if (!listingMissesReveal([node], focus.revealTarget?.path ?? null)) focus.onRevealed();
			},
			onSwitch: () => {
				pendingExpand.current = false;
				setDirectory(null);
			},
		},
	);

	const label = directory?.label ?? node.name;
	const representedPaths = directory?.paths ?? [node.path];
	const expanded = expandedPaths.has(directory?.path ?? node.path);
	const children = directory?.children ?? null;
	const toggleDirectory = () => {
		const nextExpanded = !expanded;
		pendingExpand.current = nextExpanded && directory === null;
		setPathsExpanded(representedPaths, nextExpanded);
		if (nextExpanded) reload();
	};
	const open = (intent: TabIntent, options?: OpenTabOptions) =>
		void openFileInTab(workspaceId, node.path, intent, undefined, options);
	const fileStatus = isDir ? undefined : marks.files.get(node.path);
	const dirChanged = isDir && marks.dirs.has(directory?.path ?? node.path);
	const ignored = (directory?.deepest ?? node).gitignored === true;
	const revealPath = focus.revealTarget?.path ?? null;
	const revealedFolder = directory ? folderRevealPaths(directory, revealPath) : null;
	const { revealTarget, onRevealed } = focus;
	const reloadedFor = useRef<RevealTarget | null>(null);
	useEffect(() => {
		if (!directory || !revealTarget || !folderRevealMissed(directory, revealTarget.path)) return;
		if (reloadedFor.current === revealTarget) onRevealed();
		else {
			reloadedFor.current = revealTarget;
			reload();
		}
	}, [directory, revealTarget, onRevealed, reload]);
	const revealRow =
		revealedFolder || (!isDir && revealPath === node.path)
			? (row: HTMLButtonElement | null) => {
					if (!row) return;
					if (revealedFolder && !expanded) {
						setPathsExpanded(revealedFolder, true);
						reload();
					}
					row.scrollIntoView({ block: "nearest" });
					focus.onRevealed();
				}
			: undefined;

	return (
		<li role="none" data-focus-row={node.path}>
			<FileTreeMenu
				workspaceId={workspaceId}
				path={directory?.path ?? node.path}
				kind={node.kind}
				onDelete={onDelete}
				onEntryAction={onEntryAction}
			>
				{(menuOpen) => (
					<TreeRow
						ref={revealRow}
						testid="file-node"
						treeId={node.path}
						level={level}
						path={directory?.path ?? node.path}
						kind={isDir ? "dir" : "file"}
						active={!isDir && focus.activePath === node.path}
						highlighted={menuOpen}
						subtle={ignored}
						dataStatus={ignored ? "ignored" : undefined}
						expanded={expanded}
						label={label}
						labelClassName={
							fileStatus
								? statusMarkClass(fileStatus)
								: dirChanged
									? statusMarkClass("modified")
									: ""
						}
						trailing={
							fileStatus ? (
								<span
									data-testid="file-status"
									className={`shrink-0 tr-text-metadata ${statusMarkClass(fileStatus)}`}
								>
									{statusLetter(fileStatus)}
								</span>
							) : dirChanged ? (
								<span
									data-testid="file-folder-dot"
									className="mr-4 size-6 shrink-0 rounded-full bg-feedback-warning"
								/>
							) : undefined
						}
						onClick={
							isDir
								? toggleDirectory
								: firstClickOnly((event) => open("preview", treeOpenFocus(event)))
						}
						onDoubleClick={isDir ? undefined : () => open("keep")}
						onWarm={
							isDir || !warmFile
								? undefined
								: (trigger) =>
										trigger === "focus"
											? warmFile(node.path)
											: warmOnHover(() => warmFile(node.path))
						}
					/>
				)}
			</FileTreeMenu>
			{isDir && expanded && children && (
				<ul
					role="none"
					data-focus-list={`files:${directory?.path ?? node.path}`}
					className="flex flex-col pl-tree-indent"
				>
					{children.map((child) => (
						<FileNodeRow
							key={child.path}
							node={child}
							level={level + 1}
							workspaceId={workspaceId}
							marks={marks}
							focus={focus}
							expandedPaths={expandedPaths}
							setPathsExpanded={setPathsExpanded}
							warmFile={warmFile}
							onDelete={onDelete}
							onEntryAction={onEntryAction}
						/>
					))}
				</ul>
			)}
		</li>
	);
}

function FileTreeMenu({
	workspaceId,
	path,
	kind,
	onDelete,
	onEntryAction,
	children,
}: {
	workspaceId: string;
	path: string;
	kind: FileNode["kind"];
	onDelete: RequestDelete;
	onEntryAction: RequestEntryAction;
	children: (menuOpen: boolean) => ReactElement;
}) {
	const t = useT();
	const treeKeys = useTreeKeys();
	const [open, setOpen] = useState(false);
	const coding = useAppStore((s) => supportsEditorCoding(s.protocolVersion));
	const mutations = useAppStore((s) => supportsFileMutations(s.protocolVersion));
	const reveals = useAppStore((s) => supportsFsReveal(s.protocolVersion));
	const moves = useAppStore((s) => supportsArtifacts(s.protocolVersion));
	const canPaste = useAppStore((s) => s.fileClipboard !== null);
	const copyPath = (absolute: boolean) => copyWorkspacePath(workspaceId, path, absolute);
	const targetDirectory = pasteDestination(path, kind);
	return (
		<ContextMenu open={open} onOpenChange={setOpen}>
			<ContextMenuTrigger
				asChild
				onKeyDown={(event) => {
					if (mutations && treeRowKey(event.nativeEvent, treeKeys) === "delete") {
						event.preventDefault();
						onDelete(path);
						return;
					}
					openContextMenuFromKeyboard(event);
				}}
			>
				{children(open)}
			</ContextMenuTrigger>
			<ContextMenuContent data-testid="file-tree-actions">
				{coding ? (
					<>
						<ContextMenuItem
							data-testid="file-tree-new-file"
							onSelect={(event) => {
								event.preventDefault();
								setOpen(false);
								requestAnimationFrame(() =>
									onEntryAction({ kind: "create-file", parentDirectory: targetDirectory }),
								);
							}}
						>
							<NewFile />
							{t("panels.fileTree.newFile")}
						</ContextMenuItem>
						<ContextMenuItem
							data-testid="file-tree-new-folder"
							onSelect={(event) => {
								event.preventDefault();
								setOpen(false);
								requestAnimationFrame(() =>
									onEntryAction({ kind: "create-dir", parentDirectory: targetDirectory }),
								);
							}}
						>
							<NewFolder />
							{t("panels.fileTree.newFolder")}
						</ContextMenuItem>
						<ContextMenuSeparator />
					</>
				) : null}
				{kind === "file" ? (
					<>
						<ContextMenuItem
							data-testid="file-tree-open-in-tab"
							onSelect={() => void openFileInTab(workspaceId, path, "keep")}
						>
							<OpenTab />
							{t("viewer.preview.openInTab")}
						</ContextMenuItem>
						<OpenInBrowserMenuItem
							workspaceId={workspaceId}
							path={path}
							testId="file-tree-open-in-browser"
						/>
						<FileExecutablesMenuItems
							workspaceId={workspaceId}
							path={path}
							kind={kind}
							onOpenChange={setOpen}
						/>
					</>
				) : null}
				<RevealInFileManagerMenuItem
					workspaceId={workspaceId}
					path={path}
					testId="file-tree-reveal-os"
				/>
				{kind === "file" || reveals ? <ContextMenuSeparator /> : null}
				<ContextMenuItem data-testid="file-copy-path" onSelect={() => copyPath(true)}>
					<Copy />
					{t("panels.fileTree.copyPath")}
				</ContextMenuItem>
				<ContextMenuItem data-testid="file-copy-relative-path" onSelect={() => copyPath(false)}>
					<Copy />
					{t("panels.fileTree.copyRelativePath")}
				</ContextMenuItem>
				{mutations ? (
					<>
						<ContextMenuSeparator />
						<ContextMenuItem
							data-testid="file-tree-copy"
							onSelect={() => useAppStore.getState().setFileClipboard({ workspaceId, path })}
						>
							<CopyEntry />
							{t("common.copy")}
						</ContextMenuItem>
						{moves ? (
							<ContextMenuItem
								data-testid="file-tree-cut"
								onSelect={() =>
									useAppStore.getState().setFileClipboard({ workspaceId, path, cut: true })
								}
							>
								<Cut />
								{t("panels.fileTree.cut")}
							</ContextMenuItem>
						) : null}
						{canPaste ? (
							<ContextMenuItem
								data-testid="file-tree-paste"
								onSelect={() => void pasteInto(workspaceId, pasteDestination(path, kind))}
							>
								<Paste />
								{t("panels.fileTree.paste")}
							</ContextMenuItem>
						) : null}
						<ContextMenuItem
							data-testid="file-tree-rename"
							onSelect={(event) => {
								event.preventDefault();
								setOpen(false);
								requestAnimationFrame(() => onEntryAction({ kind: "rename", path }));
							}}
						>
							<Rename />
							{t("panels.fileTree.rename")}
						</ContextMenuItem>
						<ContextMenuSeparator />
						<ContextMenuItem
							data-testid="file-tree-delete"
							className="text-feedback-error focus:bg-feedback-error-subtle [&_svg]:text-feedback-error"
							onSelect={(event) => {
								event.preventDefault();
								setOpen(false);
								requestAnimationFrame(() => onDelete(path));
							}}
						>
							<Trash />
							{t("common.delete")}
						</ContextMenuItem>
					</>
				) : null}
			</ContextMenuContent>
		</ContextMenu>
	);
}
