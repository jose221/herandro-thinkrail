import {
	EDITOR_CODING_PROTOCOL_VERSION,
	FS_MUTATIONS_PROTOCOL_VERSION,
	FS_OPEN_EXTERNALLY_PROTOCOL_VERSION,
	FS_REVEAL_PROTOCOL_VERSION,
} from "@thinkrail/contracts";
import { t } from "@thinkrail/locales/react";
import { copyText, fileName, joinWorkspacePath } from "../lib";
import {
	type FileClipboard,
	selectHostReachable,
	selectWorkspaceById,
	toast,
	useAppStore,
} from "../store";
import { errorText, getTransport, wsErrorCode } from "../transport";
import { openFileInTab } from "./openTabs";

export function supportsEditorCoding(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= EDITOR_CODING_PROTOCOL_VERSION;
}

export function supportsFileMutations(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= FS_MUTATIONS_PROTOCOL_VERSION;
}

export function supportsFsReveal(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= FS_REVEAL_PROTOCOL_VERSION;
}

export function supportsFsOpenExternally(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= FS_OPEN_EXTERNALLY_PROTOCOL_VERSION;
}

export function copyWorkspacePath(workspaceId: string, path: string, absolute: boolean): void {
	const worktreePath = selectWorkspaceById(useAppStore.getState(), workspaceId)?.worktreePath;
	void copyText(absolute ? joinWorkspacePath(worktreePath ?? "", path) : path);
}

export function revealInFilesPanel(workspaceId: string, path: string): void {
	const store = useAppStore.getState();
	store.setFilesMode("all");
	store.revealInFiles(workspaceId, path);
	store.requestToolView(workspaceId, "files");
}

export function revealInFileManager(workspaceId: string, path: string): void {
	const state = useAppStore.getState();
	if (!selectHostReachable(state) || !supportsFsReveal(state.protocolVersion)) return;
	void getTransport()
		.request("fs.reveal", { workspaceId, path })
		.catch((error) => toast.error(errorText(error), t("panels.reveal.failed")));
}

export function openWithDefaultApp(workspaceId: string, path: string): void {
	const state = useAppStore.getState();
	if (!selectHostReachable(state) || !supportsFsOpenExternally(state.protocolVersion)) return;
	void getTransport()
		.request("fs.openExternally", { workspaceId, path })
		.catch((error) => toast.error(errorText(error), t("viewer.binary.openFailed")));
}

export function pasteDestination(path: string, kind: "dir" | "file"): string {
	if (kind === "dir") return path;
	const slash = path.lastIndexOf("/");
	return slash < 0 ? "." : path.slice(0, slash);
}

export function clipboardAfterDelete(
	clipboard: FileClipboard | null,
	workspaceId: string,
	deletedPath: string,
): FileClipboard | null {
	if (clipboard?.workspaceId !== workspaceId) return clipboard;
	const inside = clipboard.path === deletedPath || clipboard.path.startsWith(`${deletedPath}/`);
	return inside ? null : clipboard;
}

export async function pasteInto(workspaceId: string, destinationDirectory: string): Promise<void> {
	const source = useAppStore.getState().fileClipboard;
	if (!source) return;
	const params = {
		sourceWorkspaceId: source.workspaceId,
		sourcePath: source.path,
		destinationWorkspaceId: workspaceId,
		destinationDirectory,
	};
	try {
		if (source.cut) {
			await getTransport().request("fs.move", params);
			if (useAppStore.getState().fileClipboard === source)
				useAppStore.getState().setFileClipboard(null);
		} else {
			await getTransport().request("fs.copy", params);
		}
		if (destinationDirectory !== ".") {
			useAppStore.getState().setFilesTreeExpanded(workspaceId, [destinationDirectory], true);
		}
	} catch (error) {
		const code = wsErrorCode(error);
		toast.error(
			code === "COPY_TOO_LARGE"
				? t("panels.fileTree.pasteTooLarge")
				: code === "ENTRY_CHANGED"
					? t("panels.fileTree.pasteChanged")
					: code === "ENTRY_EXISTS"
						? t("panels.fileTree.pasteExists", { name: fileName(source.path) })
						: code === "MOVE_ACROSS_DEVICES"
							? t("panels.fileTree.moveAcrossDevices", { name: fileName(source.path) })
							: errorText(error),
			t("panels.fileTree.pasteFailed"),
		);
	}
}

export async function renameEntry(workspaceId: string, path: string, name: string): Promise<void> {
	try {
		await getTransport().request("fs.rename", { workspaceId, path, name });
		const store = useAppStore.getState();
		const clipboard = clipboardAfterDelete(store.fileClipboard, workspaceId, path);
		if (clipboard !== store.fileClipboard) store.setFileClipboard(clipboard);
	} catch (error) {
		toast.error(
			wsErrorCode(error) === "ENTRY_EXISTS"
				? t("panels.fileTree.renameExists", { name })
				: errorText(error),
			t("panels.fileTree.renameFailed"),
		);
	}
}

export async function deleteEntry(workspaceId: string, path: string): Promise<void> {
	try {
		await getTransport().request("fs.delete", { workspaceId, path });
		const store = useAppStore.getState();
		const clipboard = clipboardAfterDelete(store.fileClipboard, workspaceId, path);
		if (clipboard !== store.fileClipboard) store.setFileClipboard(clipboard);
	} catch (error) {
		toast.error(
			wsErrorCode(error) === "ENTRY_CHANGED"
				? t("panels.fileTree.deleteChanged", { name: path.slice(path.lastIndexOf("/") + 1) })
				: errorText(error),
			t("panels.fileTree.deleteFailed"),
		);
	}
}

function parentFolderPaths(path: string): string[] {
	const parts = path.split("/").filter(Boolean);
	const folders: string[] = [];
	for (let i = 1; i < parts.length; i++) {
		folders.push(parts.slice(0, i).join("/"));
	}
	return folders;
}

export async function createFileEntry(
	workspaceId: string,
	parentDirectory: string,
	nameOrRelativePath: string,
): Promise<string | null> {
	const trimmed = nameOrRelativePath.trim().replaceAll("\\", "/").replace(/^\/+/, "");
	if (!trimmed) return null;
	const fullPath =
		parentDirectory && parentDirectory !== "." ? `${parentDirectory}/${trimmed}` : trimmed;
	try {
		const created = await getTransport().request("fs.createFile", {
			workspaceId,
			path: fullPath,
			content: "",
		});
		const folders = parentFolderPaths(created.path);
		if (folders.length > 0) {
			useAppStore.getState().setFilesTreeExpanded(workspaceId, folders, true);
		}
		await openFileInTab(workspaceId, created.path, "keep");
		return created.path;
	} catch (error) {
		toast.error(
			wsErrorCode(error) === "ENTRY_EXISTS"
				? t("panels.fileTree.createExists", { name: trimmed })
				: errorText(error),
			t("panels.fileTree.createFileFailed"),
		);
		return null;
	}
}

export async function createDirEntry(
	workspaceId: string,
	parentDirectory: string,
	nameOrRelativePath: string,
): Promise<string | null> {
	const trimmed = nameOrRelativePath
		.trim()
		.replaceAll("\\", "/")
		.replace(/^\/+|\/+$/g, "");
	if (!trimmed) return null;
	const fullPath =
		parentDirectory && parentDirectory !== "." ? `${parentDirectory}/${trimmed}` : trimmed;
	try {
		const created = await getTransport().request("fs.createDir", {
			workspaceId,
			path: fullPath,
		});
		const folders = [...parentFolderPaths(created.path), created.path];
		useAppStore.getState().setFilesTreeExpanded(workspaceId, folders, true);
		return created.path;
	} catch (error) {
		toast.error(
			wsErrorCode(error) === "ENTRY_EXISTS"
				? t("panels.fileTree.createExists", { name: trimmed })
				: errorText(error),
			t("panels.fileTree.createDirFailed"),
		);
		return null;
	}
}

export async function saveFileTab(
	workspaceId: string,
	tabId: string,
	options: { force?: boolean } = {},
): Promise<boolean> {
	const store = useAppStore.getState();
	const tab = store.tabsByWorkspace[workspaceId]?.find(
		(candidate) => candidate.id === tabId && candidate.kind === "file",
	);
	if (tab?.kind !== "file") return false;
	const contentToSave = tab.draftContent ?? tab.content;
	store.markFileTabSaving(workspaceId, tabId, true);
	try {
		const result = await getTransport().request("fs.writeFile", {
			workspaceId,
			path: tab.path,
			content: contentToSave,
			...(options.force ? { force: true } : { expectedHash: tab.meta?.hash ?? null }),
		});
		useAppStore.getState().markFileTabSaved(workspaceId, tabId, contentToSave, result.meta);
		return true;
	} catch (error) {
		if (wsErrorCode(error) === "STALE_VIEW") {
			useAppStore.getState().setFileTabConflict(workspaceId, tabId, true);
			return false;
		}
		useAppStore.getState().markFileTabSaving(workspaceId, tabId, false);
		toast.error(errorText(error), t("panels.filePane.saveFailed"));
		return false;
	}
}
