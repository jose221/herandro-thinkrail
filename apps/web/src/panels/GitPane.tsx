import {
	RiAddLine,
	RiArrowDownSLine,
	RiArrowGoBackLine,
	RiCheckLine,
	RiDeleteBin6Line,
	RiFileCopyLine,
	RiFolderAddLine,
	RiGitBranchLine,
	RiGitMergeLine,
	RiLayoutLeftLine,
	RiPencilLine,
	RiRefreshLine,
	RiSettings3Line,
	RiSparklingLine,
	RiStackLine,
	RiSubtractLine,
	RiUploadLine,
} from "@remixicon/react";
import {
	type BranchList,
	GIT_CONTROL_LIMITS,
	GIT_WORKTREE_ACTIONS_PROTOCOL_VERSION,
	type GitCommitChecks,
	type GitControlBranches,
	type GitControlCommitFile,
	type GitControlFile,
	type GitControlLogEntry,
	type GitControlStashEntry,
	type GitControlStatus,
	type ThinkingLevel,
	WORKSPACE_TOOLS_PROTOCOL_VERSION,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SelectedAcpModel } from "@/acp";
import { parseModelRef } from "@/chat/ModelEffortLabel";
import { useModelCatalog } from "@/chat/useModelCatalog";
import { useModelPreferences } from "@/chat/useModelPreferences";
import { copyText } from "../lib";
import { selectPickerModels, selectWorkspaceById, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import {
	AiModelConfigControl,
	toAcpModelSelection,
	toSelectedAcpModel,
} from "./AiModelConfigControl";
import { BranchPicker } from "./BranchPicker";
import {
	type BranchConflictTarget,
	BranchSwitchConflictDialog,
} from "./BranchSwitchConflictDialog";
import { isProtectedBranch, normalizeBranchName, normalizeBranchNameDraft } from "./branches";
import { CommitChecks } from "./CommitChecks";
import { ConfirmDialog } from "./ConfirmDialog";
import { GitActionsMenu } from "./GitActionsMenu";
import { GitChangeChangelistMenu } from "./GitChangeChangelistMenu";
import { GitChangelistFolder } from "./GitChangelistFolder";
import { GitNameDialog } from "./GitNameDialog";
import { PatchView, parsePatch } from "./GitPatch";
import { startGitAutoRefresh } from "./gitAutoRefresh";
import {
	changelistMembership,
	createGitChangelist,
	deleteGitChangelist,
	type GitChangelist,
	groupGitChangeFiles,
	movePathsToGitChangelist,
	readGitChangelists,
	renameGitChangelist,
	writeGitChangelists,
} from "./gitChangelists";
import { chunkPaths, toggleFileSelection } from "./gitFileSelection";
import { MergeBranchDialog } from "./MergeBranchDialog";
import { NewWorktreeDialog } from "./NewWorktreeDialog";
import { openDiffInTab } from "./openTabs";

const COMMIT_PROMPT_STORAGE_KEY = "thinkrail:git:commit-prompt";
const AUTO_STAGE_STORAGE_KEY = "thinkrail:git:auto-stage";
const COMMIT_MODEL_STORAGE_KEY = "thinkrail:git:commit-model";
const COMMIT_THINKING_STORAGE_KEY = "thinkrail:git:commit-thinking";
const COMMIT_ACP_STORAGE_KEY = "thinkrail:git:commit-acp";
const COMMIT_HEIGHT_STORAGE_KEY = "thinkrail:git:commit-height";
const COMMIT_HEIGHT_DEFAULT = 88;
const COMMIT_HEIGHT_MIN = 72;
const COMMIT_HEIGHT_MAX = 420;

function clampCommitHeight(value: number): number {
	if (!Number.isFinite(value)) return COMMIT_HEIGHT_DEFAULT;
	return Math.max(COMMIT_HEIGHT_MIN, Math.min(COMMIT_HEIGHT_MAX, Math.round(value)));
}
const COMMIT_EXTRA_PARAMS_STORAGE_KEY = "thinkrail:git:commit-extra-params";
const FS_REFRESH_DELAY_MS = 1_500;

const THINKING_LEVELS: readonly ThinkingLevel[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

function parseThinkingLevel(value: string): ThinkingLevel {
	return THINKING_LEVELS.find((candidate) => candidate === value) ?? "off";
}

function readStoredAcp(raw: string): SelectedAcpModel | null {
	if (!raw.trim()) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		const rec = parsed as Record<string, unknown>;
		if (typeof rec.clientId !== "string" || !rec.clientId) return null;
		const model =
			rec.model && typeof rec.model === "object" && !Array.isArray(rec.model)
				? (rec.model as { configId?: unknown; value?: unknown; label?: unknown })
				: undefined;
		const effort =
			rec.effort && typeof rec.effort === "object" && !Array.isArray(rec.effort)
				? (rec.effort as { configId?: unknown; value?: unknown; label?: unknown })
				: undefined;
		return {
			clientId: rec.clientId,
			clientName: typeof rec.clientName === "string" ? rec.clientName : rec.clientId,
			...(model && typeof model.configId === "string" && typeof model.value === "string"
				? {
						model: {
							configId: model.configId,
							value: model.value,
							label: typeof model.label === "string" ? model.label : model.value,
						},
					}
				: {}),
			...(effort && typeof effort.configId === "string" && typeof effort.value === "string"
				? {
						effort: {
							configId: effort.configId,
							value: effort.value,
							label: typeof effort.label === "string" ? effort.label : effort.value,
						},
					}
				: {}),
		};
	} catch {
		return null;
	}
}

function readStorage(key: string, fallback = ""): string {
	try {
		return typeof localStorage !== "undefined" ? (localStorage.getItem(key) ?? fallback) : fallback;
	} catch {
		return fallback;
	}
}

function writeStorage(key: string, value: string): void {
	try {
		if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
	} catch {}
}

function parseExtraParamsJson(raw: string): Record<string, unknown> | undefined {
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	try {
		const parsed = JSON.parse(trimmed) as unknown;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {}
	return undefined;
}

const INPUT_CLASS =
	"min-h-28 min-w-0 rounded-sm border border-transparent bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus-visible:border-transparent focus-visible:focus-ring disabled:border-transparent disabled:bg-control-disabled-bg disabled:text-control-disabled-text";

const STATUS_LABEL: Record<GitControlFile["status"], string> = {
	added: "A",
	modified: "M",
	deleted: "D",
	renamed: "R",
	untracked: "U",
};

const STATUS_CLASS: Record<GitControlFile["status"], string> = {
	added: "text-feedback-success",
	modified: "text-feedback-warning",
	deleted: "text-feedback-error",
	renamed: "text-primary",
	untracked: "text-text-muted",
};

interface DiffSelection {
	path: string;
	staged: boolean;
	diff: string;
	truncated: boolean;
}

interface CommitDetail {
	output: string;
	truncated: boolean;
	files: GitControlCommitFile[];
}

function relativeTime(value: string): string {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	const diff = Date.now() - date.getTime();
	const minutes = Math.floor(diff / 60_000);
	if (minutes < 1) return "0m";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d`;
	return date.toLocaleDateString();
}

function fileBase(path: string): string {
	return path.split("/").at(-1) ?? path;
}

function fileDir(path: string): string {
	const index = path.lastIndexOf("/");
	return index > 0 ? path.slice(0, index) : "";
}

export function GitPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const hiddenModels = useAppStore((state) => state.hiddenModels);
	const acpClients = useAppStore((state) => state.acpClients);
	const workspaceProjectId = useAppStore(
		(state) => selectWorkspaceById(state, workspaceId)?.projectId,
	);
	const projectWorkspaces = useAppStore((state) =>
		workspaceProjectId ? state.workspaces[workspaceProjectId] : undefined,
	);
	const [commitSettingsOpen, setCommitSettingsOpen] = useState(false);
	const [commitDialogEl, setCommitDialogEl] = useState<HTMLDivElement | null>(null);
	const {
		models: catalogModels,
		refreshing: modelsRefreshing,
		refresh: refreshCatalogModels,
	} = useModelCatalog(commitSettingsOpen);
	const supported = protocolVersion !== null && protocolVersion >= WORKSPACE_TOOLS_PROTOCOL_VERSION;
	const canManageWorktrees =
		protocolVersion !== null && protocolVersion >= GIT_WORKTREE_ACTIONS_PROTOCOL_VERSION;
	const [status, setStatus] = useState<GitControlStatus | null>(null);
	const [branches, setBranches] = useState<GitControlBranches | null>(null);
	const [log, setLog] = useState<GitControlLogEntry[]>([]);
	const [stashes, setStashes] = useState<GitControlStashEntry[]>([]);
	const [view, setView] = useState<"changes" | "history" | "worktrees" | "stash">("changes");
	const [selectedFile, setSelectedFile] = useState<{ path: string; staged: boolean } | null>(null);
	const [diff, setDiff] = useState<DiffSelection | null>(null);
	const [selectedCommit, setSelectedCommit] = useState<GitControlLogEntry | null>(null);
	const [selectedCommitPath, setSelectedCommitPath] = useState<string | null>(null);
	const [commitChecks, setCommitChecks] = useState<GitCommitChecks | null>(null);
	const [commitChecksLoading, setCommitChecksLoading] = useState(false);
	const [commitDetail, setCommitDetail] = useState<CommitDetail | null>(null);
	const [commitMessage, setCommitMessage] = useState("");
	const [amend, setAmend] = useState(false);
	const [commitPrompt, setCommitPrompt] = useState(() => readStorage(COMMIT_PROMPT_STORAGE_KEY));
	const [autoStageOnCommit, setAutoStageOnCommit] = useState(
		() => readStorage(AUTO_STAGE_STORAGE_KEY) === "true",
	);
	const [commitModel, setCommitModel] = useState(() => readStorage(COMMIT_MODEL_STORAGE_KEY));
	const [commitThinking, setCommitThinking] = useState<ThinkingLevel>(() =>
		parseThinkingLevel(readStorage(COMMIT_THINKING_STORAGE_KEY)),
	);
	const [commitAcpRaw, setCommitAcpRaw] = useState<SelectedAcpModel | null>(() =>
		readStoredAcp(readStorage(COMMIT_ACP_STORAGE_KEY)),
	);
	const commitAcp = useMemo(
		() => toSelectedAcpModel(toAcpModelSelection(commitAcpRaw), acpClients),
		[commitAcpRaw, acpClients],
	);
	const [commitExtraParams, setCommitExtraParams] = useState(() =>
		readStorage(COMMIT_EXTRA_PARAMS_STORAGE_KEY),
	);
	const parsedCommitModelRef = commitModel ? parseModelRef(commitModel) : null;
	const currentCommitWireModel = useMemo(
		() =>
			parsedCommitModelRef
				? (catalogModels.find(
						(m) => m.provider === parsedCommitModelRef.provider && m.id === parsedCommitModelRef.id,
					) ?? null)
				: null,
		[catalogModels, parsedCommitModelRef],
	);
	const pickerCommitModels = useMemo(
		() =>
			selectPickerModels(
				catalogModels,
				hiddenModels,
				currentCommitWireModel ? [currentCommitWireModel] : [],
			),
		[catalogModels, hiddenModels, currentCommitWireModel],
	);
	const commitPreferences = useModelPreferences(pickerCommitModels);
	const saveCommitModel = (next: string) => {
		setCommitModel(next);
		writeStorage(COMMIT_MODEL_STORAGE_KEY, next);
	};
	const saveCommitThinking = (next: ThinkingLevel) => {
		setCommitThinking(next);
		writeStorage(COMMIT_THINKING_STORAGE_KEY, next);
	};
	const saveCommitAcp = (next: SelectedAcpModel | null) => {
		setCommitAcpRaw(next);
		writeStorage(COMMIT_ACP_STORAGE_KEY, next ? JSON.stringify(next) : "");
	};
	const [branchName, setBranchName] = useState("");
	const [branchBaseRef, setBranchBaseRef] = useState("");
	const [createOpen, setCreateOpen] = useState(false);
	const [branchConflict, setBranchConflict] = useState<BranchConflictTarget | null>(null);
	const [newWorktreeBaseRef, setNewWorktreeBaseRef] = useState<string | undefined>(undefined);
	const activeSessionId = useAppStore((s) => {
		const tabs = s.tabsByWorkspace[workspaceId] ?? [];
		const chatTab = tabs.find((tab) => tab.kind === "chat");
		return chatTab?.kind === "chat" ? chatTab.sessionId : undefined;
	});
	const [mergeOpen, setMergeOpen] = useState(false);
	const [stashMessage, setStashMessage] = useState("");
	const [filter, setFilter] = useState("");
	const [treeOpen, setTreeOpen] = useState(false);
	const [branchFilter, setBranchFilter] = useState("");
	const [selectedWorktreePath, setSelectedWorktreePath] = useState<string | null>(null);
	const [commitBoxHeight, setCommitBoxHeight] = useState<number>(() => {
		const raw = readStorage(COMMIT_HEIGHT_STORAGE_KEY);
		const parsed = Number.parseInt(raw, 10);
		return Number.isFinite(parsed) ? clampCommitHeight(parsed) : COMMIT_HEIGHT_DEFAULT;
	});
	const [resizingCommit, setResizingCommit] = useState(false);
	const commitBoxRef = useRef<HTMLTextAreaElement>(null);
	const commitResizeRef = useRef<{ startY: number; startHeight: number } | null>(null);
	const updateCommitBoxHeight = (next: number) => {
		const clamped = clampCommitHeight(next);
		setCommitBoxHeight(clamped);
		commitBoxRef.current?.style.setProperty("--git-commit-box-height", `${clamped}px`);
		writeStorage(COMMIT_HEIGHT_STORAGE_KEY, String(clamped));
	};
	useEffect(() => {
		commitBoxRef.current?.style.setProperty("--git-commit-box-height", `${commitBoxHeight}px`);
	}, [commitBoxHeight]);
	const [newWorktreeOpen, setNewWorktreeOpen] = useState(false);
	const [nameDialog, setNameDialog] = useState<
		| { kind: "rename-branch"; branch: string }
		| { kind: "rename-workspace"; workspaceId: string; name: string }
		| { kind: "create-changelist"; paths?: string[] }
		| { kind: "rename-changelist"; id: string; name: string }
		| null
	>(null);
	const [changelists, setChangelists] = useState<GitChangelist[]>(() =>
		readGitChangelists(workspaceId),
	);
	const [collapsedChangelists, setCollapsedChangelists] = useState<string[]>([]);
	const [selectedStashRef, setSelectedStashRef] = useState<string | null>(null);
	const [checkedStaged, setCheckedStaged] = useState<string[]>([]);
	const [checkedUnstaged, setCheckedUnstaged] = useState<string[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState(false);
	const [visible, setVisible] = useState(true);
	const [confirmAction, setConfirmAction] = useState<{
		title: string;
		description: string;
		confirmLabel: string;
		onConfirm: () => Promise<void>;
	} | null>(null);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const loadSequenceRef = useRef(0);
	const busyRef = useRef<string | null>(null);
	const autoRefreshingRef = useRef(false);
	const visibleRef = useRef(visible);
	const statusRef = useRef(status);
	const nudgeTimerRef = useRef<number | null>(null);
	const lastStagedAnchorRef = useRef<number | null>(null);
	const lastUnstagedAnchorRef = useRef<number | null>(null);
	const pendingShiftRef = useRef(false);

	const load = useCallback(
		async (options: { fetchFirst?: boolean; silent?: boolean } = {}) => {
			if (!supported) return;
			const silent = options.silent === true;
			const sequence = ++loadSequenceRef.current;
			if (!silent) setLoading(true);
			try {
				if (options.fetchFirst) {
					try {
						await getTransport().request("git.control.fetch", { workspaceId });
					} catch {}
				}
				const [nextStatus, nextBranches, nextLog, nextStashes] = await Promise.all([
					getTransport().request("git.control.status", { workspaceId }),
					getTransport().request("git.control.branches", { workspaceId }),
					getTransport().request("git.control.log", { workspaceId, limit: 50 }),
					getTransport()
						.request("git.control.stashList", { workspaceId })
						.catch(() => [] as GitControlStashEntry[]),
				]);
				if (sequence === loadSequenceRef.current) {
					setStatus(nextStatus);
					setBranches(nextBranches);
					setLog(nextLog);
					setStashes(nextStashes);
					setFailed(false);
				}
			} catch {
				if (sequence === loadSequenceRef.current && !silent) setFailed(true);
			}
			if (!silent) setLoading(false);
		},
		[supported, workspaceId],
	);

	const autoRefresh = useCallback(
		async (fetchFirst: boolean) => {
			if (
				!supported ||
				!visibleRef.current ||
				(typeof document !== "undefined" && document.visibilityState !== "visible") ||
				busyRef.current !== null ||
				autoRefreshingRef.current
			) {
				return;
			}
			autoRefreshingRef.current = true;
			try {
				await load({ fetchFirst, silent: true });
			} catch {}
			autoRefreshingRef.current = false;
		},
		[load, supported],
	);

	const autoRefreshRef = useRef(autoRefresh);
	useEffect(() => {
		visibleRef.current = visible;
	}, [visible]);
	useEffect(() => {
		statusRef.current = status;
	}, [status]);
	useEffect(() => {
		autoRefreshRef.current = autoRefresh;
	}, [autoRefresh]);

	useEffect(() => {
		if (!rootRef.current) return;
		const observer = new IntersectionObserver(
			([entry]) => setVisible(entry?.isIntersecting ?? true),
			{ threshold: 0.02 },
		);
		observer.observe(rootRef.current);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		if (!supported) {
			setLoading(protocolVersion === null);
			return;
		}
		if (!visible) return;
		void load({ silent: statusRef.current !== null });
		return startGitAutoRefresh({
			refresh: () => autoRefreshRef.current(true),
			visible: () => document.visibilityState === "visible",
			busy: () => busyRef.current !== null,
		});
	}, [load, protocolVersion, supported, visible]);

	useEffect(() => {
		if (!supported) return;
		let tick = useAppStore.getState().fsChangesByWorkspace[workspaceId]?.tick ?? 0;
		return useAppStore.subscribe((state) => {
			const next = state.fsChangesByWorkspace[workspaceId]?.tick ?? 0;
			if (next === tick) return;
			tick = next;
			if (!visibleRef.current || nudgeTimerRef.current !== null) return;
			nudgeTimerRef.current = window.setTimeout(() => {
				nudgeTimerRef.current = null;
				void autoRefreshRef.current(false);
			}, FS_REFRESH_DELAY_MS);
		});
	}, [supported, workspaceId]);

	useEffect(
		() => () => {
			if (nudgeTimerRef.current !== null) {
				window.clearTimeout(nudgeTimerRef.current);
				nudgeTimerRef.current = null;
			}
		},
		[],
	);

	useEffect(() => {
		let cancelled = false;
		const local = readGitChangelists(workspaceId);
		setChangelists(local);
		setCollapsedChangelists([]);
		void getTransport()
			.request("git.control.getChangelists", { workspaceId })
			.then((remote) => {
				if (cancelled) return;
				if (remote.length > 0) {
					writeGitChangelists(workspaceId, remote);
					setChangelists(remote);
					return undefined;
				}
				if (local.length > 0) {
					return getTransport().request("git.control.setChangelists", {
						workspaceId,
						lists: local,
					});
				}
				return undefined;
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [workspaceId]);

	const selectedSha = selectedCommit?.sha ?? null;
	useEffect(() => {
		if (!supported || !selectedSha) {
			setCommitChecks(null);
			setCommitChecksLoading(false);
			return;
		}
		let cancelled = false;
		setCommitChecks(null);
		setCommitChecksLoading(true);
		getTransport()
			.request("git.commitChecks", { workspaceId, sha: selectedSha })
			.then((result) => {
				if (!cancelled) setCommitChecks(result);
			})
			.catch(() => {
				if (!cancelled) setCommitChecks(null);
			})
			.finally(() => {
				if (!cancelled) setCommitChecksLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [supported, workspaceId, selectedSha]);

	const run = async (key: string, action: () => Promise<void>) => {
		if (busyRef.current !== null) return;
		busyRef.current = key;
		setBusy(key);
		try {
			await action();
		} catch (error) {
			toast.error(errorText(error, t("git.actionFailed")));
		}
		busyRef.current = null;
		setBusy(null);
	};

	const batchControl = async (
		method: "git.control.stage" | "git.control.unstage" | "git.control.discard",
		paths: readonly string[],
	): Promise<GitControlStatus | null> => {
		let nextStatus: GitControlStatus | null = null;
		for (const chunk of chunkPaths(paths, GIT_CONTROL_LIMITS.paths)) {
			nextStatus = await getTransport().request(method, { workspaceId, paths: chunk });
		}
		return nextStatus;
	};

	const stage = (paths: string[]) =>
		run("stage", async () => {
			const nextStatus = await batchControl("git.control.stage", paths);
			if (nextStatus) setStatus(nextStatus);
			const acted = new Set(paths);
			setCheckedUnstaged((prev) => prev.filter((path) => !acted.has(path)));
			setSelectedFile(null);
			setDiff(null);
		});

	const unstage = (paths: string[]) =>
		run("unstage", async () => {
			const nextStatus = await batchControl("git.control.unstage", paths);
			if (nextStatus) setStatus(nextStatus);
			const acted = new Set(paths);
			setCheckedStaged((prev) => prev.filter((path) => !acted.has(path)));
			setSelectedFile(null);
			setDiff(null);
		});

	const openDiff = (
		file: GitControlFile,
		staged: boolean,
		intent: "preview" | "keep" = "preview",
	) => {
		setSelectedFile({ path: file.path, staged });
		void openDiffInTab(workspaceId, { kind: "uncommitted" }, file.path, intent);
		return run("diff", async () => {
			setDiff(null);
			const result = await getTransport().request("git.control.diff", {
				workspaceId,
				path: file.path,
				staged,
			});
			setDiff({ ...result, path: file.path });
		});
	};

	const openCommitFile = (sha: string, path: string, intent: "preview" | "keep" = "preview") => {
		setSelectedCommitPath(path);
		void openDiffInTab(workspaceId, { kind: "commit", sha }, path, intent);
	};

	const openCommit = (entry: GitControlLogEntry) =>
		run("commit-detail", async () => {
			setSelectedCommit(entry);
			setSelectedCommitPath(null);
			setCommitDetail(null);
			const result = await getTransport().request("git.control.showCommit", {
				workspaceId,
				sha: entry.sha,
			});
			setCommitDetail(result);
			const sections = parsePatch(result.output);
			const matched = result.files.find((file) =>
				sections.some((section) => section.path === file.path),
			);
			setSelectedCommitPath(matched?.path ?? sections[0]?.path ?? result.files[0]?.path ?? null);
		});

	const commitStaged = (andPush = false) =>
		run(andPush ? "commit-push" : "commit", async () => {
			if (autoStageOnCommit && staged.length === 0 && unstaged.length > 0) {
				await batchControl(
					"git.control.stage",
					unstaged.map((file) => file.path),
				);
			}
			const result = await getTransport().request("git.control.commit", {
				workspaceId,
				message: commitMessage,
				...(amend ? { amend: true } : {}),
			});
			setCommitMessage("");
			setAmend(false);
			setSelectedFile(null);
			setDiff(null);
			toast.success(t("git.committed", { sha: result.sha.slice(0, 7) }));
			if (andPush) {
				const pushResult = await getTransport().request("git.control.push", { workspaceId });
				toast.success(pushResult.output.trim() || t("git.push"));
			}
			await load();
		});

	const generateCommitWithAi = () =>
		run("ai-commit", async () => {
			const extraParams = parseExtraParamsJson(commitExtraParams);
			const acpSelection = toAcpModelSelection(commitAcp);
			const res = await getTransport().request("git.control.suggestCommitMessage", {
				workspaceId,
				...(commitPrompt.trim() ? { systemPrompt: commitPrompt.trim() } : {}),
				...(acpSelection
					? { acp: acpSelection }
					: {
							...(commitModel ? { model: commitModel } : {}),
							...(commitThinking && commitThinking !== "off" ? { thinking: commitThinking } : {}),
							...(extraParams ? { extraParams } : {}),
						}),
			});
			if (res.message) {
				setCommitMessage(res.message);
			} else {
				toast.error(t("git.generateCommitEmpty"));
			}
		});

	const network = (kind: "fetch" | "pull" | "push") =>
		run(kind, async () => {
			const result =
				kind === "fetch"
					? await getTransport().request("git.control.fetch", { workspaceId })
					: kind === "pull"
						? await getTransport().request("git.control.pull", { workspaceId })
						: await getTransport().request("git.control.push", { workspaceId });
			toast.success(result.output || t("git.actionDone"));
			await load();
		});

	const worktreeByBranch = useMemo(() => {
		const map = new Map<string, NonNullable<GitControlBranches["worktrees"]>[number]>();
		for (const wt of branches?.worktrees ?? []) {
			if (wt.branch && !wt.isCurrent) map.set(wt.branch, wt);
		}
		return map;
	}, [branches?.worktrees]);

	const switchToWorkspace = (targetWorkspaceId: string) => {
		const ws = selectWorkspaceById(useAppStore.getState(), targetWorkspaceId);
		if (ws) {
			useAppStore.getState().activateWorkspace(ws);
			return true;
		}
		return false;
	};

	const switchBranch = (name: string) => {
		if (!name || name === branches?.current) return;
		const otherWt = worktreeByBranch.get(name);
		if (otherWt) {
			setBranchConflict({
				branch: name,
				otherWorkspaceId: otherWt.workspaceId,
				otherWorkspaceName: otherWt.workspaceName,
				otherPath: otherWt.path,
			});
			return;
		}
		void run("switch", async () => {
			await getTransport().request("git.control.switchBranch", { workspaceId, name });
			setSelectedFile(null);
			setDiff(null);
			setSelectedCommit(null);
			setSelectedCommitPath(null);
			setCommitDetail(null);
			await load();
		});
	};

	const createBranch = () =>
		run("create", async () => {
			const normalized = normalizeBranchName(branchName);
			if (!normalized) return;
			const base = branchBaseRef.trim();
			await getTransport().request("git.control.createBranch", {
				workspaceId,
				name: normalized,
				...(base && base !== branches?.current ? { baseRef: base } : {}),
			});
			setBranchName("");
			setBranchBaseRef("");
			setCreateOpen(false);
			await load();
		});

	const merge = (source: string, destination?: string) =>
		run("merge", async () => {
			const res = await getTransport().request("git.control.merge", {
				workspaceId,
				branch: source,
				...(destination ? { into: destination } : {}),
			});
			if (res.conflicts) {
				toast.error(t("git.mergeConflicts"));
				setView("changes");
			} else {
				toast.success(res.output || t("git.merged", { branch: source }));
			}
			setMergeOpen(false);
			await load();
		});

	const abortInProgress = () =>
		run("abort", async () => {
			const res = await getTransport().request("git.control.abort", { workspaceId });
			toast.success(res.output || t("git.aborted"));
			await load();
		});

	const revertCommit = (entry: GitControlLogEntry) => {
		setConfirmAction({
			title: t("git.revertTitle"),
			description: t("git.revertConfirm", { sha: entry.shortSha, subject: entry.subject }),
			confirmLabel: t("git.revert"),
			onConfirm: async () => {
				await run("revert", async () => {
					const res = await getTransport().request("git.control.revert", {
						workspaceId,
						sha: entry.sha,
					});
					if (res.conflicts) {
						toast.error(t("git.operationConflicts"));
						setView("changes");
					} else {
						toast.success(t("git.reverted", { sha: entry.shortSha }));
					}
					await load();
				});
			},
		});
	};

	const cherryPickCommit = (entry: GitControlLogEntry) => {
		setConfirmAction({
			title: t("git.cherryPickTitle"),
			description: t("git.cherryPickConfirm", { sha: entry.shortSha, subject: entry.subject }),
			confirmLabel: t("git.cherryPick"),
			onConfirm: async () => {
				await run("cherry-pick", async () => {
					const res = await getTransport().request("git.control.cherryPick", {
						workspaceId,
						sha: entry.sha,
					});
					if (res.conflicts) {
						toast.error(t("git.operationConflicts"));
						setView("changes");
					} else {
						toast.success(t("git.cherryPicked", { sha: entry.shortSha }));
					}
					await load();
				});
			},
		});
	};

	const discardFiles = (paths: string[]) => {
		if (paths.length === 0) return;
		setConfirmAction({
			title: t("git.discardTitle"),
			description: t("git.discardConfirm", { count: paths.length }),
			confirmLabel: t("git.discard"),
			onConfirm: async () => {
				await run("discard", async () => {
					const nextStatus = await batchControl("git.control.discard", paths);
					if (nextStatus) setStatus(nextStatus);
					const acted = new Set(paths);
					setCheckedUnstaged((prev) => prev.filter((path) => !acted.has(path)));
					setSelectedFile(null);
					setDiff(null);
					toast.success(t("git.discarded"));
				});
			},
		});
	};

	const resetSoftLastCommit = () => {
		setConfirmAction({
			title: t("git.undoCommitTitle"),
			description: t("git.undoCommitConfirm"),
			confirmLabel: t("git.undoCommit"),
			onConfirm: async () => {
				await run("reset-soft", async () => {
					await getTransport().request("git.control.resetSoft", { workspaceId });
					toast.success(t("git.undidCommit"));
					await load();
				});
			},
		});
	};

	const pushStash = () =>
		run("stash-push", async () => {
			const msg = stashMessage.trim();
			await getTransport().request("git.control.stashPush", {
				workspaceId,
				...(msg ? { message: msg } : {}),
			});
			setStashMessage("");
			toast.success(t("git.stashed"));
			await load();
		});

	const popStash = (ref: string) =>
		run("stash-pop", async () => {
			await getTransport().request("git.control.stashPop", { workspaceId, ref });
			toast.success(t("git.stashPopped"));
			await load();
		});

	const dropStash = (ref: string) => {
		setConfirmAction({
			title: t("git.stashDropTitle"),
			description: t("git.stashDropConfirm", { ref }),
			confirmLabel: t("git.stashDrop"),
			onConfirm: async () => {
				await run("stash-drop", async () => {
					await getTransport().request("git.control.stashDrop", { workspaceId, ref });
					toast.success(t("git.stashDropped"));
					await load();
				});
			},
		});
	};

	const deleteBranch = (name: string) => {
		setConfirmAction({
			title: t("git.deleteBranchTitle"),
			description: t("git.deleteBranchConfirm", { branch: name }),
			confirmLabel: t("git.deleteBranch"),
			onConfirm: async () => {
				await run("delete-branch", async () => {
					await getTransport().request("git.control.deleteBranch", { workspaceId, name });
					toast.success(t("git.branchDeleted", { branch: name }));
					await load();
				});
			},
		});
	};

	const openRenameBranch = (branch: string) => setNameDialog({ kind: "rename-branch", branch });

	const openRenameWorkspace = (targetWorkspaceId: string, name: string) =>
		setNameDialog({ kind: "rename-workspace", workspaceId: targetWorkspaceId, name });

	const removeWorktree = (worktree: NonNullable<GitControlBranches["worktrees"]>[number]) => {
		const label = worktree.branch || worktree.head.slice(0, 7);
		setConfirmAction({
			title: t("git.removeWorktreeTitle"),
			description: t("git.removeWorktreeConfirm", { branch: label, path: worktree.path }),
			confirmLabel: t("git.removeWorktree"),
			onConfirm: async () => {
				await run("remove-worktree", async () => {
					await getTransport().request("git.control.removeWorktree", {
						workspaceId,
						path: worktree.path,
					});
					setSelectedWorktreePath((current) => (current === worktree.path ? null : current));
					toast.success(t("git.worktreeRemoved"));
					await load();
				});
			},
		});
	};

	const persistChangelists = (next: GitChangelist[]) => {
		writeGitChangelists(workspaceId, next);
		void getTransport()
			.request("git.control.setChangelists", { workspaceId, lists: next })
			.catch(() => {});
	};

	const updateChangelists = (updater: (current: GitChangelist[]) => GitChangelist[]) => {
		setChangelists((current) => {
			const next = updater(current);
			persistChangelists(next);
			return next;
		});
	};

	const openCreateChangelist = (paths?: readonly string[]) =>
		setNameDialog({ kind: "create-changelist", ...(paths?.length ? { paths: [...paths] } : {}) });

	const openRenameChangelist = (list: GitChangelist) =>
		setNameDialog({ kind: "rename-changelist", id: list.id, name: list.name });

	const openDeleteChangelist = (list: GitChangelist) => {
		setConfirmAction({
			title: t("git.changelists.deleteTitle"),
			description: t("git.changelists.deleteConfirm", { name: list.name }),
			confirmLabel: t("git.changelists.delete"),
			onConfirm: async () => {
				updateChangelists((current) => deleteGitChangelist(current, list.id));
				setCollapsedChangelists((current) => current.filter((id) => id !== list.id));
				toast.success(t("git.changelists.deleted"));
			},
		});
	};

	const moveFilesToChangelist = (paths: readonly string[], listId: string | null) => {
		if (paths.length === 0) return;
		updateChangelists((current) => movePathsToGitChangelist(current, paths, listId));
		if (listId) {
			setCollapsedChangelists((current) => current.filter((id) => id !== listId));
		}
	};

	const openPullRequest = () =>
		run("pr", async () => {
			const res = await getTransport().request("pr.open", { workspaceId });
			toast.success(
				res.review ? t("git.prOpened", { number: res.review.number }) : t("git.actionDone"),
			);
		});

	const copySha = (sha: string) => {
		void copyText(sha).then((copied) => {
			if (copied) toast.success(t("git.shaCopied"));
		});
	};

	const staged = status?.files.filter((file) => file.staged) ?? [];
	const unstaged = status?.files.filter((file) => !file.staged || file.unstaged) ?? [];
	const stagedPathSet = new Set(staged.map((file) => file.path));
	const unstagedPathSet = new Set(unstaged.map((file) => file.path));
	const selectedStagedPaths = checkedStaged.filter((path) => stagedPathSet.has(path));
	const selectedUnstagedPaths = checkedUnstaged.filter((path) => unstagedPathSet.has(path));
	const selectedStagedSet = new Set(selectedStagedPaths);
	const selectedUnstagedSet = new Set(selectedUnstagedPaths);
	const filteredLog = useMemo(() => {
		const query = filter.trim().toLowerCase();
		if (query === "") return log;
		return log.filter(
			(entry) =>
				entry.subject.toLowerCase().includes(query) ||
				entry.author.toLowerCase().includes(query) ||
				entry.shortSha.toLowerCase().includes(query),
		);
	}, [filter, log]);
	const commitSections = useMemo(() => parsePatch(commitDetail?.output ?? ""), [commitDetail]);
	const commitFiles = useMemo<GitControlCommitFile[]>(() => {
		const hostFiles = commitDetail?.files ?? [];
		if (hostFiles.length > 0) return hostFiles;
		return commitSections.map((section) => ({
			path: section.path,
			status: "modified",
			added: section.added,
			removed: section.removed,
		}));
	}, [commitDetail, commitSections]);
	const canCommit =
		commitMessage.trim() !== "" &&
		(staged.length > 0 || amend || (autoStageOnCommit && unstaged.length > 0)) &&
		busy === null;
	const worktrees = branches?.worktrees ?? [];
	const selectedWorktree = useMemo(
		() =>
			worktrees.find((wt) => wt.path === selectedWorktreePath) ??
			worktrees.find((wt) => wt.isCurrent) ??
			worktrees[0] ??
			null,
		[selectedWorktreePath, worktrees],
	);
	const selectedStash = useMemo(
		() => stashes.find((s) => s.ref === selectedStashRef) ?? stashes[0] ?? null,
		[selectedStashRef, stashes],
	);
	const filteredLocalBranches = useMemo(() => {
		const q = branchFilter.trim().toLowerCase();
		const list = branches?.local ?? [];
		return q ? list.filter((b) => b.toLowerCase().includes(q)) : list;
	}, [branchFilter, branches?.local]);
	const filteredRemoteBranches = useMemo(() => {
		const q = branchFilter.trim().toLowerCase();
		const list = branches?.remote ?? [];
		return q ? list.filter((b) => b.toLowerCase().includes(q)) : list;
	}, [branchFilter, branches?.remote]);
	const branchList = useMemo<BranchList>(
		() => ({
			local: branches?.local ?? [],
			remote: [],
			defaultBranch: "",
		}),
		[branches?.local],
	);

	const workspaceById = useMemo(
		() => new Map((projectWorkspaces ?? []).map((ws) => [ws.id, ws] as const)),
		[projectWorkspaces],
	);
	const selectedWorktreeWorkspace = selectedWorktree?.workspaceId
		? workspaceById.get(selectedWorktree.workspaceId)
		: undefined;
	const changedPaths = useMemo(
		() => new Set((status?.files ?? []).map((file) => file.path)),
		[status?.files],
	);
	const emptyChangelists = useMemo(
		() => changelists.filter((list) => !list.paths.some((path) => changedPaths.has(path))),
		[changelists, changedPaths],
	);
	const changelistByPath = useMemo(() => changelistMembership(changelists), [changelists]);
	const unassignedUnstaged = useMemo(
		() => unstaged.filter((file) => !changelistByPath.has(file.path)),
		[unstaged, changelistByPath],
	);
	const activeChangeCount = useMemo(
		() => (status?.files ?? []).filter((file) => !changelistByPath.has(file.path)).length,
		[status?.files, changelistByPath],
	);
	const selectedUnassignedCount = useMemo(
		() => unassignedUnstaged.filter((file) => selectedUnstagedSet.has(file.path)).length,
		[unassignedUnstaged, selectedUnstagedSet],
	);
	const toggleChangelist = (id: string) =>
		setCollapsedChangelists((current) =>
			current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
		);

	const renderChangeRow = (
		file: GitControlFile,
		index: number,
		isStaged: boolean,
		indented: boolean,
	) => {
		const listId = changelistByPath.get(file.path) ?? null;
		const selected = isStaged
			? selectedFile?.path === file.path && selectedFile.staged
			: selectedFile?.path === file.path && !selectedFile.staged;
		const checked = isStaged
			? selectedStagedSet.has(file.path)
			: selectedUnstagedSet.has(file.path);
		const source = isStaged ? staged : unstaged;
		const selectedPaths = isStaged ? selectedStagedPaths : selectedUnstagedPaths;
		const anchorRef = isStaged ? lastStagedAnchorRef : lastUnstagedAnchorRef;
		const setChecked = isStaged ? setCheckedStaged : setCheckedUnstaged;
		const key = `${isStaged ? "staged" : "unstaged"}:${file.path}`;
		const menuPaths = checked && selectedPaths.length > 1 ? selectedPaths : [file.path];
		return (
			<GitChangeChangelistMenu
				key={key}
				paths={menuPaths}
				lists={changelists}
				currentListId={listId}
				isStaged={isStaged}
				onMove={moveFilesToChangelist}
				onCreate={openCreateChangelist}
				onStage={(target) => void stage([...target])}
				onUnstage={(target) => void unstage([...target])}
				onDiscard={(target) => discardFiles([...target])}
			>
				<div
					className={cn(
						"flex min-w-0 items-center gap-4 py-4 pr-8",
						indented ? "pl-24" : "pl-8",
						checked
							? "bg-control-bg-selected"
							: selected
								? "bg-primary-subtle"
								: "hover:bg-control-bg-hovered",
					)}
				>
					<input
						type="checkbox"
						data-testid={isStaged ? "git-staged-select" : "git-unstaged-select"}
						aria-label={t("git.selectFileCheckbox", { path: file.path })}
						className="shrink-0 cursor-pointer"
						checked={checked}
						onClick={(event) => {
							pendingShiftRef.current = event.shiftKey;
						}}
						onChange={() => {
							const shiftKey = pendingShiftRef.current;
							pendingShiftRef.current = false;
							const res = toggleFileSelection(
								source,
								selectedPaths,
								index,
								anchorRef.current,
								shiftKey,
							);
							anchorRef.current = res.anchor;
							setChecked(res.next);
						}}
					/>
					<button
						type="button"
						className="flex min-w-0 flex-1 items-center gap-6 text-left"
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey) {
								event.preventDefault();
								const res = toggleFileSelection(
									source,
									selectedPaths,
									index,
									anchorRef.current,
									event.shiftKey,
								);
								anchorRef.current = res.anchor;
								setChecked(res.next);
								return;
							}
							void openDiff(file, isStaged, "preview");
						}}
						onDoubleClick={() => void openDiff(file, isStaged, "keep")}
						title={file.path}
					>
						<span className={cn("w-12 shrink-0 tr-code-text", STATUS_CLASS[file.status])}>
							{STATUS_LABEL[file.status]}
						</span>
						<FileTypeIcon path={file.path} className="size-14 shrink-0" />
						<span className="truncate text-text-default tr-text-metadata">{file.path}</span>
					</button>
					{isStaged ? (
						<IconButton
							icon={RiSubtractLine}
							label={t("git.unstage")}
							variant="ghost"
							size="s"
							disabled={busy !== null}
							onClick={() => void unstage([file.path])}
						/>
					) : (
						<>
							<IconButton
								icon={RiDeleteBin6Line}
								label={t("git.discard")}
								variant="ghost"
								tone="danger"
								size="s"
								disabled={busy !== null}
								onClick={() => discardFiles([file.path])}
							/>
							<IconButton
								icon={RiAddLine}
								label={t("git.stage")}
								variant="ghost"
								size="s"
								disabled={busy !== null}
								onClick={() => void stage([file.path])}
							/>
						</>
					)}
				</div>
			</GitChangeChangelistMenu>
		);
	};

	const renderChangeGroups = (files: GitControlFile[], isStaged: boolean) => {
		const groups = groupGitChangeFiles(files, changelists);
		return (
			<>
				{groups.unassigned.map(({ file, index }) => renderChangeRow(file, index, isStaged, false))}
				{groups.lists.map(({ list, items }) => {
					const collapsed = collapsedChangelists.includes(list.id);
					const key = `${isStaged ? "staged" : "unstaged"}:${list.id}`;
					const groupPaths = items.map(({ file }) => file.path);
					const selectedSet = isStaged ? selectedStagedSet : selectedUnstagedSet;
					const setChecked = isStaged ? setCheckedStaged : setCheckedUnstaged;
					const selectedInGroup = groupPaths.filter((p) => selectedSet.has(p)).length;
					const allInGroupSelected = groupPaths.length > 0 && selectedInGroup === groupPaths.length;
					return (
						<div
							key={key}
							data-testid="git-changelist-group"
							data-changelist={list.id}
							className="border-border-default border-t"
						>
							<GitChangelistFolder
								list={list}
								count={items.length}
								selectedCount={selectedInGroup}
								collapsed={collapsed}
								onToggle={() => toggleChangelist(list.id)}
								onToggleSelectAll={() => {
									const groupSet = new Set(groupPaths);
									setChecked((current) =>
										allInGroupSelected
											? current.filter((p) => !groupSet.has(p))
											: [...new Set([...current, ...groupPaths])],
									);
								}}
								{...(!isStaged
									? {
											onStageAll: () => void stage(groupPaths),
											onDiscardAll: () => discardFiles(groupPaths),
										}
									: {})}
								onRename={() => openRenameChangelist(list)}
								onDelete={() => openDeleteChangelist(list)}
							/>
							{!collapsed
								? items.map(({ file, index }) => renderChangeRow(file, index, isStaged, true))
								: null}
						</div>
					);
				})}
			</>
		);
	};

	return (
		<div
			ref={rootRef}
			data-testid="git-pane"
			className="@container flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
		>
			<header className="flex h-panel-header-row shrink-0 items-center gap-8 border-border-default border-b px-12">
				<RiGitBranchLine className="size-16 shrink-0 text-text-muted" aria-hidden="true" />
				<h2 className="min-w-0 flex-1 truncate tr-title-compact text-text-default">
					{t("git.title")}
				</h2>
				<IconButton
					icon={RiRefreshLine}
					label={t("git.refresh")}
					variant="ghost"
					size="m"
					disabled={!supported || loading}
					onClick={() => void load()}
				/>
			</header>

			{!supported ? (
				<div className="min-h-0 min-w-0 flex-1 overflow-auto p-panel-inset">
					<p className="text-text-muted tr-text-ui">
						{protocolVersion === null ? t("git.loading") : t("git.hostTooOld")}
					</p>
				</div>
			) : loading && !status ? (
				<div className="min-h-0 min-w-0 flex-1 overflow-auto p-panel-inset">
					<p className="text-text-muted tr-text-ui">{t("git.loading")}</p>
				</div>
			) : failed && !status ? (
				<div className="min-h-0 min-w-0 flex-1 overflow-auto p-panel-inset">
					<p className="text-feedback-error tr-text-ui">{t("git.loadFailed")}</p>
				</div>
			) : status && branches ? (
				<div className="flex min-h-0 min-w-0 flex-1 flex-col">
					<div className="flex shrink-0 flex-wrap items-center gap-4 border-border-default border-b px-8 py-4">
						<IconButton
							icon={RiLayoutLeftLine}
							label={t("git.toggleBranchesTree")}
							variant="ghost"
							size="s"
							selected={treeOpen}
							onClick={() => setTreeOpen((open) => !open)}
						/>
						<div className="flex min-w-0 flex-1 items-center gap-4">
							<div className="min-w-0 max-w-[16rem] flex-1">
								<BranchPicker
									branches={branchList}
									selected={branches.current}
									label=""
									testid="git-branch-picker"
									triggerSize="s"
									showLocalOnly={false}
									showRemote={false}
									disabled={busy !== null}
									onSelect={(ref) => switchBranch(ref)}
									onRefresh={() => void load({ silent: true })}
								/>
							</div>
							<IconButton
								icon={createOpen ? RiArrowDownSLine : RiAddLine}
								label={t("git.newBranch")}
								variant="ghost"
								size="s"
								selected={createOpen}
								onClick={() => setCreateOpen((open) => !open)}
							/>
							{canManageWorktrees &&
							branches?.current &&
							!isProtectedBranch(branches.current, branchList.defaultBranch) ? (
								<IconButton
									icon={RiPencilLine}
									label={t("git.renameBranch")}
									tooltip={t("git.renameBranch")}
									variant="ghost"
									size="s"
									disabled={busy !== null}
									data-testid="git-current-branch-rename"
									onClick={() => openRenameBranch(branches.current)}
								/>
							) : null}
							{(status.ahead ?? 0) > 0 || (status.behind ?? 0) > 0 ? (
								<span className="shrink-0 rounded-sm bg-control-bg px-6 py-2 tr-code-text text-text-muted">
									{status.ahead ? `↑${status.ahead}` : ""}
									{status.ahead && status.behind ? " " : ""}
									{status.behind ? `↓${status.behind}` : ""}
								</span>
							) : null}
						</div>
						<GitActionsMenu
							busy={busy !== null}
							onFetch={() => network("fetch")}
							onPull={() => network("pull")}
							onPush={() => network("push")}
							onMerge={() => {
								setMergeOpen(true);
								setCreateOpen(false);
							}}
							onNewBranch={() => {
								setCreateOpen(true);
								setMergeOpen(false);
							}}
							onPullRequest={() => void openPullRequest()}
						>
							<Button
								variant="ghost"
								size="s"
								iconLeft={RiGitBranchLine}
								iconRight={RiArrowDownSLine}
								loading={busy !== null}
								data-testid="git-actions-trigger"
							>
								{t("git.actions")}
							</Button>
						</GitActionsMenu>
					</div>

					{status.inProgress ? (
						<div className="flex shrink-0 items-center justify-between gap-8 border-border-default border-b bg-feedback-warning-subtle px-8 py-4">
							<span className="min-w-0 truncate tr-text-metadata text-feedback-warning">
								{t("git.inProgressBanner", { kind: status.inProgress })}
							</span>
							<Button
								variant="ghost"
								size="s"
								loading={busy === "abort"}
								disabled={busy !== null}
								onClick={() => void abortInProgress()}
							>
								{t("git.abort")}
							</Button>
						</div>
					) : null}

					{createOpen ? (
						<form
							className="flex shrink-0 flex-wrap items-center gap-4 border-border-default border-b px-8 py-4"
							onSubmit={(event) => {
								event.preventDefault();
								if (normalizeBranchName(branchName)) void createBranch();
							}}
						>
							<input
								className={cn(INPUT_CLASS, "min-w-160 flex-1 tr-code-text")}
								value={branchName}
								onChange={(event) =>
									setBranchName(normalizeBranchNameDraft(event.currentTarget.value))
								}
								placeholder={t("git.branchCreatePlaceholder")}
								aria-label={t("git.branchCreatePlaceholder")}
								maxLength={200}
							/>
							<BranchPicker
								branches={
									branches
										? {
												local: branches.local,
												remote: branches.remote,
												defaultBranch: branches.current,
											}
										: null
								}
								selected={branchBaseRef || branches?.current || ""}
								refreshing={loading}
								disabled={busy !== null}
								label={t("git.branchBaseLabel")}
								testid="git-create-branch-base"
								onSelect={setBranchBaseRef}
								onRefresh={() => void load({ silent: true })}
							/>
							<Button
								type="submit"
								variant="primary"
								size="s"
								loading={busy === "create"}
								disabled={busy !== null || normalizeBranchName(branchName) === ""}
							>
								{t("git.createBranch")}
							</Button>
						</form>
					) : null}

					<div className="flex min-h-0 min-w-0 flex-1 flex-col @xl:flex-row">
						{treeOpen ? (
							<aside className="flex max-h-[36%] w-full shrink-0 flex-col border-border-muted border-b bg-container-workspace-bg @xl:max-h-none @xl:w-[15rem] @xl:border-r @xl:border-b-0">
								<div className="shrink-0 border-border-default border-b p-8">
									<input
										className={cn(INPUT_CLASS, "min-h-28 w-full")}
										value={branchFilter}
										onChange={(event) => setBranchFilter(event.currentTarget.value)}
										placeholder={t("git.filterBranches")}
										aria-label={t("git.filterBranches")}
									/>
								</div>
								<div className="min-h-0 flex-1 overflow-auto p-4">
									<div className="mb-8">
										<p className="px-4 py-2 tr-text-eyebrow text-text-muted">
											{t("git.localBranches")} ({filteredLocalBranches.length})
										</p>
										{filteredLocalBranches.map((name) => {
											const isCurrent = name === branches.current;
											const wt = worktreeByBranch.get(name);
											return (
												<div
													key={`tree-local:${name}`}
													className={cn(
														"group flex min-w-0 items-center gap-4 rounded-sm px-6 py-4",
														isCurrent
															? "bg-primary-subtle text-text-default"
															: "hover:bg-control-bg-hovered",
													)}
												>
													<button
														type="button"
														className="flex min-w-0 flex-1 items-center gap-4 text-left"
														onClick={() => switchBranch(name)}
														title={wt ? `${name} (${wt.workspaceName ?? wt.path})` : name}
													>
														<RiGitBranchLine
															className={cn(
																"size-14 shrink-0",
																isCurrent ? "text-primary" : "text-text-muted",
															)}
															aria-hidden="true"
														/>
														<span className="min-w-0 flex-1 truncate tr-code-text text-text-default">
															{name}
														</span>
														{wt ? (
															<span className="shrink-0 rounded-sm bg-control-bg px-4 py-2 tr-text-metadata text-text-muted">
																{t("git.worktreeTag")}
															</span>
														) : null}
													</button>
													<div className="flex shrink-0 items-center gap-2 opacity-80 group-hover:opacity-100">
														{!isCurrent ? (
															<IconButton
																icon={RiGitMergeLine}
																label={t("git.mergeIntoCurrent")}
																variant="ghost"
																size="s"
																disabled={busy !== null}
																onClick={() => void merge(name)}
															/>
														) : null}
														{canManageWorktrees &&
														!isProtectedBranch(name, branchList.defaultBranch) ? (
															<IconButton
																icon={RiPencilLine}
																label={t("git.renameBranch")}
																variant="ghost"
																size="s"
																disabled={busy !== null}
																data-testid="git-branch-rename"
																onClick={() => openRenameBranch(name)}
															/>
														) : null}
														{!isCurrent && !wt ? (
															<IconButton
																icon={RiDeleteBin6Line}
																label={t("git.deleteBranch")}
																variant="ghost"
																size="s"
																disabled={busy !== null}
																data-testid="git-branch-delete"
																onClick={() => deleteBranch(name)}
															/>
														) : null}
													</div>
												</div>
											);
										})}
									</div>

									<div className="mb-8">
										<p className="px-4 py-2 tr-text-eyebrow text-text-muted">
											{t("git.remoteBranches")} ({filteredRemoteBranches.length})
										</p>
										{filteredRemoteBranches.map((name) => (
											<div
												key={`tree-remote:${name}`}
												className="group flex min-w-0 items-center gap-4 rounded-sm px-6 py-4 hover:bg-control-bg-hovered"
											>
												<span
													className="min-w-0 flex-1 truncate tr-code-text text-text-muted"
													title={name}
												>
													{name}
												</span>
												<IconButton
													icon={RiGitMergeLine}
													label={t("git.mergeIntoCurrent")}
													variant="ghost"
													size="s"
													disabled={busy !== null}
													onClick={() => void merge(name)}
												/>
											</div>
										))}
									</div>

									<div>
										<p className="px-4 py-2 tr-text-eyebrow text-text-muted">
											{t("git.worktrees")} ({worktrees.length})
										</p>
										{worktrees.map((wt) => (
											<button
												key={`tree-wt:${wt.path}`}
												type="button"
												className={cn(
													"flex w-full min-w-0 flex-col gap-2 rounded-sm px-6 py-4 text-left",
													wt.isCurrent ? "bg-primary-subtle" : "hover:bg-control-bg-hovered",
												)}
												onClick={() => {
													if (wt.workspaceId && !wt.isCurrent) {
														switchToWorkspace(wt.workspaceId);
													} else {
														setSelectedWorktreePath(wt.path);
														setView("worktrees");
													}
												}}
												title={wt.path}
											>
												<span className="flex w-full min-w-0 items-center gap-4">
													<span className="min-w-0 flex-1 truncate tr-code-text text-text-default">
														{wt.branch || wt.head.slice(0, 7)}
													</span>
													{wt.isCurrent ? (
														<span className="shrink-0 tr-text-metadata text-primary">
															{t("git.currentWorktree")}
														</span>
													) : null}
												</span>
												<span className="w-full min-w-0 truncate text-text-subtle tr-text-metadata">
													{wt.workspaceName ?? wt.path}
												</span>
											</button>
										))}
									</div>
								</div>
							</aside>
						) : null}
						<aside
							className={cn(
								"flex min-h-0 w-full shrink-0 flex-col border-border-muted bg-container-workspace-bg @xl:max-h-none @xl:w-[46%] @xl:border-r @xl:border-b-0 @2xl:w-[40%]",
								view === "changes" ? "flex-1 @xl:flex-none" : "max-h-[42%] border-b",
							)}
						>
							<div className="flex shrink-0 items-center gap-2 overflow-x-auto border-border-muted border-b bg-container-workspace-bg px-6 py-4">
								<button
									type="button"
									role="tab"
									aria-selected={view === "history"}
									className={cn(
										"inline-flex shrink-0 items-center gap-4 rounded-sm px-6 py-4 tr-text-metadata transition-colors",
										view === "history"
											? "bg-control-bg-selected text-text-default"
											: "text-text-muted hover:text-text-default",
									)}
									onClick={() => setView("history")}
								>
									<span>{t("git.history")}</span>
									<span className="tabular-nums text-text-subtle">{log.length}</span>
								</button>
								<button
									type="button"
									role="tab"
									aria-selected={view === "changes"}
									className={cn(
										"inline-flex shrink-0 items-center gap-4 rounded-sm px-6 py-4 tr-text-metadata transition-colors",
										view === "changes"
											? "bg-control-bg-selected text-text-default"
											: "text-text-muted hover:text-text-default",
									)}
									onClick={() => setView("changes")}
								>
									<span>{t("git.changes")}</span>
									<span className="tabular-nums text-text-subtle">{activeChangeCount}</span>
								</button>
								<button
									type="button"
									role="tab"
									aria-selected={view === "worktrees"}
									className={cn(
										"inline-flex shrink-0 items-center gap-4 rounded-sm px-6 py-4 tr-text-metadata transition-colors",
										view === "worktrees"
											? "bg-control-bg-selected text-text-default"
											: "text-text-muted hover:text-text-default",
									)}
									onClick={() => setView("worktrees")}
								>
									<span>{t("git.worktrees")}</span>
									<span className="tabular-nums text-text-subtle">
										{branches.worktrees?.length ?? 0}
									</span>
								</button>
								<button
									type="button"
									role="tab"
									aria-selected={view === "stash"}
									className={cn(
										"inline-flex shrink-0 items-center gap-4 rounded-sm px-6 py-4 tr-text-metadata transition-colors",
										view === "stash"
											? "bg-control-bg-selected text-text-default"
											: "text-text-muted hover:text-text-default",
									)}
									onClick={() => setView("stash")}
								>
									<span>{t("git.stash")}</span>
									<span className="tabular-nums text-text-subtle">{stashes.length}</span>
								</button>
							</div>

							{view === "history" ? (
								<>
									<div className="shrink-0 border-border-default border-b p-8">
										<input
											className={cn(INPUT_CLASS, "min-h-28 w-full")}
											value={filter}
											onChange={(event) => setFilter(event.currentTarget.value)}
											placeholder={t("git.filterCommits")}
											aria-label={t("git.filterCommits")}
										/>
									</div>
									<div className="min-h-0 flex-1 overflow-auto">
										{filteredLog.length === 0 ? (
											<p className="p-8 text-text-muted tr-text-metadata">{t("git.noCommits")}</p>
										) : (
											filteredLog.map((entry) => (
												<button
													key={entry.sha}
													type="button"
													data-testid="git-commit-entry"
													className={cn(
														"flex w-full min-w-0 flex-col gap-2 border-border-default border-b px-8 py-4 text-left last:border-b-0",
														selectedCommit?.sha === entry.sha
															? "bg-primary-subtle"
															: "hover:bg-control-bg-hovered",
													)}
													onClick={() => void openCommit(entry)}
													title={entry.subject}
												>
													<span className="flex w-full min-w-0 items-center gap-4">
														<span className="min-w-0 flex-1 truncate text-text-default tr-text-metadata">
															{entry.subject}
														</span>
														<span className="shrink-0 tr-code-text text-primary">
															{entry.shortSha}
														</span>
													</span>
													<span className="w-full min-w-0 truncate text-text-subtle tr-text-metadata">
														{entry.author} · {relativeTime(entry.committedAt)}
													</span>
												</button>
											))
										)}
									</div>
								</>
							) : view === "changes" ? (
								<>
									<div className="flex shrink-0 items-center justify-between gap-4 border-border-default border-b px-8 py-4">
										<span className="tr-text-eyebrow text-text-muted">{t("git.changelists")}</span>
										<Button
											variant="ghost"
											size="s"
											iconLeft={RiFolderAddLine}
											data-testid="git-new-changelist"
											onClick={() => openCreateChangelist()}
										>
											{t("git.changelists.new")}
										</Button>
									</div>
									<div className="min-h-0 flex-1 overflow-auto">
										{emptyChangelists.length > 0 ? (
											<section
												className="flex min-w-0 flex-col border-border-default border-b"
												data-testid="git-empty-changelists"
											>
												{emptyChangelists.map((list) => (
													<div
														key={list.id}
														data-testid="git-changelist-group"
														data-changelist={list.id}
													>
														<GitChangelistFolder
															list={list}
															count={0}
															collapsed={false}
															onToggle={() => {}}
															onRename={() => openRenameChangelist(list)}
															onDelete={() => openDeleteChangelist(list)}
														/>
													</div>
												))}
											</section>
										) : null}
										{status.files.length === 0 ? (
											<p className="p-8 text-text-muted tr-text-metadata">{t("git.noChanges")}</p>
										) : (
											<>
												<section className="flex min-w-0 flex-col">
													<div className="flex flex-wrap items-center gap-4 px-8 py-4">
														{staged.length > 0 ? (
															<input
																type="checkbox"
																data-testid="git-staged-select-all"
																aria-label={t("git.selectAllFiles")}
																className="shrink-0 cursor-pointer"
																checked={
																	staged.length > 0 && selectedStagedPaths.length === staged.length
																}
																ref={(el) => {
																	if (el) {
																		el.indeterminate =
																			selectedStagedPaths.length > 0 &&
																			selectedStagedPaths.length < staged.length;
																	}
																}}
																onChange={() => {
																	setCheckedStaged(
																		selectedStagedPaths.length === staged.length
																			? []
																			: staged.map((file) => file.path),
																	);
																	lastStagedAnchorRef.current = null;
																}}
															/>
														) : null}
														<h3 className="flex-1 tr-text-eyebrow text-text-muted">
															{t("git.staged")} ({staged.length})
														</h3>
														{selectedStagedPaths.length > 0 ? (
															<Button
																variant="ghost"
																size="s"
																iconLeft={RiSubtractLine}
																data-testid="git-unstage-selected"
																disabled={busy !== null}
																onClick={() => void unstage(selectedStagedPaths)}
															>
																{t("git.unstageSelected", { count: selectedStagedPaths.length })}
															</Button>
														) : staged.length > 0 ? (
															<Button
																variant="ghost"
																size="s"
																data-testid="git-unstage-all"
																disabled={busy !== null}
																onClick={() => void unstage(staged.map((file) => file.path))}
															>
																{t("git.unstageAll")}
															</Button>
														) : null}
													</div>
													{staged.length === 0 ? (
														<p className="px-8 pb-4 text-text-subtle tr-text-metadata">
															{t("git.noneStaged")}
														</p>
													) : (
														renderChangeGroups(staged, true)
													)}
												</section>

												<section className="flex min-w-0 flex-col border-border-default border-t">
													<div className="flex flex-wrap items-center gap-4 px-8 py-4">
														{unassignedUnstaged.length > 0 ? (
															<input
																type="checkbox"
																data-testid="git-unstaged-select-all"
																aria-label={t("git.selectAllFiles")}
																className="shrink-0 cursor-pointer"
																checked={
																	unassignedUnstaged.length > 0 &&
																	selectedUnassignedCount === unassignedUnstaged.length
																}
																ref={(el) => {
																	if (el) {
																		el.indeterminate =
																			selectedUnassignedCount > 0 &&
																			selectedUnassignedCount < unassignedUnstaged.length;
																	}
																}}
																onChange={() => {
																	const unassignedPaths = unassignedUnstaged.map(
																		(file) => file.path,
																	);
																	const unassignedSet = new Set(unassignedPaths);
																	setCheckedUnstaged((current) =>
																		selectedUnassignedCount === unassignedUnstaged.length
																			? current.filter((p) => !unassignedSet.has(p))
																			: [...new Set([...current, ...unassignedPaths])],
																	);
																	lastUnstagedAnchorRef.current = null;
																}}
															/>
														) : null}
														<h3 className="flex-1 tr-text-eyebrow text-text-muted">
															{t("git.unstaged")} ({unassignedUnstaged.length})
														</h3>
														{selectedUnstagedPaths.length > 0 ? (
															<div className="flex items-center gap-2">
																<Button
																	variant="ghost"
																	tone="danger"
																	size="s"
																	iconLeft={RiDeleteBin6Line}
																	data-testid="git-discard-selected"
																	disabled={busy !== null}
																	onClick={() => discardFiles(selectedUnstagedPaths)}
																>
																	{t("git.discardSelected", {
																		count: selectedUnstagedPaths.length,
																	})}
																</Button>
																<Button
																	variant="ghost"
																	size="s"
																	iconLeft={RiAddLine}
																	data-testid="git-stage-selected"
																	disabled={busy !== null}
																	onClick={() => void stage(selectedUnstagedPaths)}
																>
																	{t("git.stageSelected", { count: selectedUnstagedPaths.length })}
																</Button>
															</div>
														) : unassignedUnstaged.length > 0 ? (
															<div className="flex items-center gap-2">
																<Button
																	variant="ghost"
																	tone="danger"
																	size="s"
																	iconLeft={RiDeleteBin6Line}
																	data-testid="git-discard-all"
																	disabled={busy !== null}
																	onClick={() =>
																		discardFiles(unassignedUnstaged.map((file) => file.path))
																	}
																>
																	{t("git.discardAll")}
																</Button>
																<Button
																	variant="ghost"
																	size="s"
																	data-testid="git-stage-all"
																	disabled={busy !== null}
																	onClick={() =>
																		void stage(unassignedUnstaged.map((file) => file.path))
																	}
																>
																	{t("git.stageAll")}
																</Button>
															</div>
														) : null}
													</div>
													{unstaged.length === 0 ? (
														<p className="px-8 pb-4 text-text-subtle tr-text-metadata">
															{t("git.noneUnstaged")}
														</p>
													) : (
														renderChangeGroups(unstaged, false)
													)}
												</section>
											</>
										)}
									</div>
									<div className="flex max-h-[70%] shrink-0 flex-col border-border-muted border-t bg-container-workspace-bg">
										<hr
											aria-orientation="horizontal"
											aria-label={t("git.resizeCommitPanel")}
											aria-valuemin={COMMIT_HEIGHT_MIN}
											aria-valuemax={COMMIT_HEIGHT_MAX}
											aria-valuenow={commitBoxHeight}
											tabIndex={0}
											title={t("git.resizeCommitPanel")}
											data-testid="git-commit-resize-handle"
											onPointerDown={(event) => {
												event.preventDefault();
												event.currentTarget.setPointerCapture(event.pointerId);
												commitResizeRef.current = {
													startY: event.clientY,
													startHeight: commitBoxHeight,
												};
												setResizingCommit(true);
											}}
											onPointerMove={(event) => {
												const drag = commitResizeRef.current;
												if (!drag) return;
												updateCommitBoxHeight(drag.startHeight + (drag.startY - event.clientY));
											}}
											onPointerUp={(event) => {
												if (!commitResizeRef.current) return;
												commitResizeRef.current = null;
												setResizingCommit(false);
												if (event.currentTarget.hasPointerCapture(event.pointerId)) {
													event.currentTarget.releasePointerCapture(event.pointerId);
												}
											}}
											onPointerCancel={() => {
												commitResizeRef.current = null;
												setResizingCommit(false);
											}}
											onDoubleClick={() => updateCommitBoxHeight(COMMIT_HEIGHT_DEFAULT)}
											onKeyDown={(event) => {
												if (event.key === "ArrowUp") {
													event.preventDefault();
													updateCommitBoxHeight(commitBoxHeight + 16);
												} else if (event.key === "ArrowDown") {
													event.preventDefault();
													updateCommitBoxHeight(commitBoxHeight - 16);
												} else if (event.key === "Home") {
													event.preventDefault();
													updateCommitBoxHeight(COMMIT_HEIGHT_MIN);
												} else if (event.key === "End") {
													event.preventDefault();
													updateCommitBoxHeight(COMMIT_HEIGHT_MAX);
												} else if (event.key === "Enter") {
													event.preventDefault();
													updateCommitBoxHeight(COMMIT_HEIGHT_DEFAULT);
												}
											}}
											className={cn(
												"group m-0 flex h-8 w-full shrink-0 cursor-ns-resize touch-none items-center justify-center border-0 transition-colors after:h-2 after:w-32 after:rounded-full after:bg-border-default after:transition-colors after:content-[''] focus-visible:focus-ring-inset",
												resizingCommit
													? "bg-primary-subtle after:bg-primary"
													: "hover:bg-control-bg-hovered hover:after:bg-primary",
											)}
										/>
										<div className="flex min-h-0 flex-1 flex-col p-8 pt-4">
											<div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-4">
												<div className="flex flex-wrap items-center gap-6">
													<label className="flex items-center gap-4 text-text-subtle tr-text-metadata">
														<input
															type="checkbox"
															checked={amend}
															onChange={(event) => setAmend(event.currentTarget.checked)}
														/>
														<span>{t("git.amend")}</span>
													</label>
													<Button
														variant="ghost"
														size="s"
														iconLeft={RiArrowGoBackLine}
														loading={busy === "reset-soft"}
														disabled={busy !== null || log.length === 0}
														onClick={resetSoftLastCommit}
													>
														{t("git.undoCommit")}
													</Button>
												</div>
												<div className="flex items-center gap-2">
													<Button
														variant="ghost"
														size="s"
														iconLeft={RiSparklingLine}
														loading={busy === "ai-commit"}
														disabled={busy !== null || status.files.length === 0}
														onClick={() => void generateCommitWithAi()}
														data-testid="git-commit-generate-ai"
													>
														{t("git.generateCommitAi")}
													</Button>
													<IconButton
														icon={RiSettings3Line}
														label={t("git.commitSettings")}
														tooltip={t("git.commitSettings")}
														variant={commitSettingsOpen ? "primary" : "ghost"}
														size="s"
														onClick={() => setCommitSettingsOpen(true)}
														data-testid="git-commit-settings"
													/>
												</div>
											</div>

											<textarea
												ref={commitBoxRef}
												className={cn(
													INPUT_CLASS,
													"h-[var(--git-commit-box-height,5.5rem)] min-h-[4.5rem] max-h-full w-full resize-none border-transparent bg-control-bg py-6",
												)}
												value={commitMessage}
												onChange={(event) => setCommitMessage(event.currentTarget.value)}
												placeholder={t("git.commitPlaceholder")}
												data-testid="git-commit-message"
												maxLength={4_000}
											/>

											<div className="mt-6 flex shrink-0 flex-wrap items-center justify-between gap-6">
												<p className="text-text-subtle tr-text-metadata">{t("git.commitHint")}</p>
												<div className="flex items-center gap-6">
													<Button
														variant="primary"
														size="s"
														iconLeft={RiCheckLine}
														loading={busy === "commit"}
														disabled={!canCommit}
														onClick={() => void commitStaged(false)}
														data-testid="git-commit-submit"
													>
														{amend ? t("git.amendCommit") : t("git.commit")}
													</Button>
													<Button
														variant="ghost"
														size="s"
														iconLeft={RiUploadLine}
														loading={busy === "commit-push"}
														disabled={!canCommit}
														onClick={() => void commitStaged(true)}
														data-testid="git-commit-and-push"
													>
														{t("git.commitAndPush")}
													</Button>
												</div>
											</div>
										</div>
									</div>
								</>
							) : view === "worktrees" ? (
								<div className="flex min-h-0 flex-1 flex-col">
									<div className="flex shrink-0 items-center justify-between gap-4 border-border-default border-b px-8 py-4">
										<span className="tr-text-eyebrow text-text-muted">{t("git.worktrees")}</span>
										{canManageWorktrees && workspaceProjectId ? (
											<Button
												variant="ghost"
												size="s"
												iconLeft={RiAddLine}
												data-testid="git-new-worktree"
												onClick={() => setNewWorktreeOpen(true)}
											>
												{t("git.newWorktree")}
											</Button>
										) : null}
									</div>
									<div className="min-h-0 flex-1 overflow-auto">
										{worktrees.length === 0 ? (
											<p className="p-8 text-text-muted tr-text-metadata">{t("git.noWorktrees")}</p>
										) : (
											worktrees.map((wt) => {
												const isSelected = selectedWorktree?.path === wt.path;
												return (
													<button
														key={wt.path}
														type="button"
														data-testid="git-worktree-row"
														aria-pressed={isSelected}
														onClick={() => setSelectedWorktreePath(wt.path)}
														className={cn(
															"flex w-full min-w-0 flex-col gap-4 border-border-muted border-b border-l-2 px-8 py-6 text-left transition-colors last:border-b-0",
															isSelected
																? wt.isCurrent
																	? "border-l-primary bg-primary-subtle"
																	: "border-l-primary bg-control-bg-selected"
																: "border-l-transparent hover:bg-control-bg-hovered",
														)}
													>
														<div className="flex w-full min-w-0 items-center gap-4">
															<RiGitBranchLine
																className={cn(
																	"size-14 shrink-0",
																	wt.isCurrent
																		? "text-primary"
																		: isSelected
																			? "text-text-default"
																			: "text-text-muted",
																)}
																aria-hidden="true"
															/>
															<span className="min-w-0 flex-1 truncate tr-code-text text-text-default">
																{wt.branch || wt.head.slice(0, 7)}
															</span>
															{wt.isCurrent ? (
																<span className="shrink-0 rounded-sm border border-primary-muted bg-primary-subtle px-6 py-2 tr-text-metadata text-primary">
																	{t("git.currentWorktree")}
																</span>
															) : null}
														</div>
														{wt.workspaceName ? (
															<span className="w-full truncate text-text-muted tr-text-metadata">
																{wt.workspaceName}
															</span>
														) : null}
														<span
															className="w-full truncate tr-code-text text-text-subtle"
															title={wt.path}
														>
															{wt.path}
														</span>
													</button>
												);
											})
										)}
									</div>
								</div>
							) : view === "stash" ? (
								<div className="flex min-h-0 flex-1 flex-col">
									<form
										className="flex shrink-0 items-center gap-4 border-border-default border-b p-8"
										onSubmit={(event) => {
											event.preventDefault();
											void pushStash();
										}}
									>
										<input
											className={cn(INPUT_CLASS, "min-h-28 flex-1")}
											value={stashMessage}
											onChange={(event) => setStashMessage(event.currentTarget.value)}
											placeholder={t("git.stashPlaceholder")}
											aria-label={t("git.stashPlaceholder")}
											maxLength={200}
										/>
										<Button
											type="submit"
											variant="ghost"
											size="s"
											iconLeft={RiStackLine}
											loading={busy === "stash-push"}
											disabled={busy !== null || status.files.length === 0}
										>
											{t("git.stashSave")}
										</Button>
									</form>
									<div className="min-h-0 flex-1 overflow-auto">
										{stashes.length === 0 ? (
											<p className="p-8 text-text-muted tr-text-metadata">{t("git.noStashes")}</p>
										) : (
											stashes.map((entry) => (
												<div
													key={entry.ref}
													className={cn(
														"flex flex-col gap-4 border-border-default border-b px-8 py-6 last:border-b-0",
														selectedStash?.ref === entry.ref
															? "bg-primary-subtle"
															: "hover:bg-control-bg-hovered",
													)}
												>
													<button
														type="button"
														className="flex min-w-0 items-center gap-4 text-left"
														onClick={() => setSelectedStashRef(entry.ref)}
													>
														<span className="shrink-0 tr-code-text text-primary">{entry.ref}</span>
														<span className="min-w-0 flex-1 truncate text-text-default tr-text-metadata">
															{entry.message}
														</span>
													</button>
													<div className="flex items-center gap-4">
														{entry.branch ? (
															<span className="min-w-0 flex-1 truncate tr-code-text text-text-subtle">
																{entry.branch}
															</span>
														) : (
															<span className="flex-1" />
														)}
														<Button
															variant="ghost"
															size="s"
															loading={busy === "stash-pop"}
															disabled={busy !== null}
															onClick={() => void popStash(entry.ref)}
														>
															{t("git.stashPop")}
														</Button>
														<IconButton
															icon={RiDeleteBin6Line}
															label={t("git.stashDrop")}
															variant="ghost"
															size="s"
															disabled={busy !== null}
															onClick={() => dropStash(entry.ref)}
														/>
													</div>
												</div>
											))
										)}
									</div>
								</div>
							) : null}
						</aside>

						<section
							className={cn(
								"min-h-0 min-w-0 flex-1 flex-col bg-container-workspace-bg",
								view === "changes" ? "hidden @xl:flex" : "flex",
							)}
						>
							{view === "history" ? (
								selectedCommit ? (
									<>
										<div className="shrink-0 border-border-muted border-b bg-container-workspace-bg px-12 py-8">
											<div className="flex min-w-0 flex-wrap items-center gap-4">
												<span className="rounded-sm bg-primary-subtle px-6 py-2 tr-code-text text-primary">
													{selectedCommit.shortSha}
												</span>
												<IconButton
													icon={RiFileCopyLine}
													label={t("git.copySha")}
													variant="ghost"
													size="s"
													onClick={() => copySha(selectedCommit.sha)}
												/>
												<Button
													variant="ghost"
													size="s"
													iconLeft={RiArrowGoBackLine}
													loading={busy === "revert"}
													disabled={busy !== null}
													onClick={() => revertCommit(selectedCommit)}
												>
													{t("git.revert")}
												</Button>
												<Button
													variant="ghost"
													size="s"
													loading={busy === "cherry-pick"}
													disabled={busy !== null}
													onClick={() => cherryPickCommit(selectedCommit)}
												>
													{t("git.cherryPick")}
												</Button>
												<span className="min-w-0 flex-1" />
												<span className="shrink-0 text-text-subtle tr-text-metadata">
													{relativeTime(selectedCommit.committedAt)}
												</span>
											</div>
											<p className="mt-6 text-text-default tr-text-ui">{selectedCommit.subject}</p>
											<p className="mt-2 text-text-subtle tr-text-metadata">
												{selectedCommit.author} · {selectedCommit.committedAt}
											</p>
											<CommitChecks checks={commitChecks} loading={commitChecksLoading} />
										</div>
										{commitFiles.length > 0 ? (
											<div
												data-testid="git-commit-files"
												className="min-h-0 flex-1 overflow-auto divide-y divide-border-default"
											>
												{commitFiles.map((file) => {
													const active = file.path === selectedCommitPath;
													const dir = fileDir(file.path);
													return (
														<button
															key={file.path}
															type="button"
															data-testid="git-commit-file"
															aria-pressed={active}
															className={cn(
																"flex w-full min-w-0 items-center gap-8 px-12 py-6 text-left transition-colors",
																active ? "bg-primary-subtle" : "hover:bg-control-bg-hovered",
															)}
															onClick={() =>
																openCommitFile(selectedCommit.sha, file.path, "preview")
															}
															onDoubleClick={() =>
																openCommitFile(selectedCommit.sha, file.path, "keep")
															}
															title={file.path}
														>
															<span
																className={cn(
																	"w-12 shrink-0 text-center tr-code-text",
																	STATUS_CLASS[file.status],
																)}
															>
																{STATUS_LABEL[file.status]}
															</span>
															<FileTypeIcon
																path={file.path}
																active={active}
																className="size-16 shrink-0"
															/>
															<span className="flex min-w-0 flex-1 flex-col">
																<span className="truncate text-text-default tr-text-ui">
																	{fileBase(file.path)}
																</span>
																{dir ? (
																	<span className="truncate text-text-subtle tr-text-metadata">
																		{dir}
																	</span>
																) : null}
															</span>
															<span className="flex shrink-0 items-center gap-6 tr-code-text-small">
																{file.added !== undefined ? (
																	<span className="text-feedback-success">+{file.added}</span>
																) : null}
																{file.removed !== undefined ? (
																	<span className="text-feedback-error">-{file.removed}</span>
																) : null}
															</span>
														</button>
													);
												})}
											</div>
										) : (
											<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-12 text-center text-text-subtle">
												<RiGitBranchLine className="size-24" aria-hidden="true" />
												<p className="tr-text-metadata">
													{!commitDetail ? t("git.loading") : t("git.noCommitChanges")}
												</p>
											</div>
										)}
									</>
								) : (
									<div className="flex h-full flex-col items-center justify-center gap-4 p-12 text-center text-text-subtle">
										<RiGitBranchLine className="size-24" aria-hidden="true" />
										<p className="tr-text-metadata">{t("git.selectCommit")}</p>
									</div>
								)
							) : view === "worktrees" ? (
								selectedWorktree ? (
									<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
										<div className="flex shrink-0 flex-col gap-6 border-border-muted border-b bg-container-workspace-bg px-12 py-8">
											<span className="tr-text-eyebrow text-text-subtle">
												{t("git.worktreeDetail")}
											</span>
											<div className="flex min-w-0 items-center gap-8">
												<RiGitBranchLine
													className={cn(
														"size-16 shrink-0",
														selectedWorktree.isCurrent ? "text-primary" : "text-text-muted",
													)}
													aria-hidden="true"
												/>
												<div className="min-w-0 flex-1">
													<p className="truncate tr-title-compact text-text-default">
														{selectedWorktree.branch || selectedWorktree.head.slice(0, 7)}
													</p>
													{selectedWorktree.workspaceName ? (
														<p className="truncate text-text-muted tr-text-metadata">
															{selectedWorktree.workspaceName}
														</p>
													) : null}
												</div>
												{selectedWorktree.isCurrent ? (
													<span className="shrink-0 rounded-sm border border-primary-muted bg-primary-subtle px-6 py-2 tr-text-metadata text-primary">
														{t("git.currentWorktree")}
													</span>
												) : null}
											</div>
										</div>
										<div className="flex min-h-0 flex-1 flex-col gap-12 overflow-auto p-12">
											<div className="flex flex-col divide-y divide-border-muted rounded-md border border-border-default bg-container-elevated-bg">
												<div className="flex items-center justify-between gap-8 px-12 py-8">
													<span className="tr-text-eyebrow text-text-muted">
														{t("git.headCommit")}
													</span>
													<span className="rounded-xs bg-control-bg px-6 py-2 tr-code-text text-text-default">
														{selectedWorktree.head.slice(0, 12)}
													</span>
												</div>
												<div className="flex flex-col gap-4 px-12 py-8">
													<span className="tr-text-eyebrow text-text-muted">
														{t("git.worktreePath")}
													</span>
													<span className="break-words [overflow-wrap:anywhere] tr-code-text text-text-default">
														{selectedWorktree.path}
													</span>
												</div>
											</div>
											<div className="flex flex-wrap items-center gap-6 border-border-muted border-t pt-12">
												{!selectedWorktree.isCurrent && selectedWorktree.workspaceId ? (
													<Button
														variant="primary"
														size="s"
														data-testid="git-worktree-open"
														onClick={() => {
															if (selectedWorktree.workspaceId) {
																switchToWorkspace(selectedWorktree.workspaceId);
															}
														}}
													>
														{t("git.openWorkspace")}
													</Button>
												) : null}
												{!selectedWorktree.isCurrent && selectedWorktree.branch ? (
													<Button
														variant="outline"
														size="s"
														iconLeft={RiGitMergeLine}
														loading={busy === "merge"}
														disabled={busy !== null}
														onClick={() => void merge(selectedWorktree.branch)}
													>
														{t("git.mergeIntoCurrent")}
													</Button>
												) : null}
												{canManageWorktrees &&
												selectedWorktree.branch &&
												!isProtectedBranch(selectedWorktree.branch, branchList.defaultBranch) ? (
													<Button
														variant="outline"
														size="s"
														iconLeft={RiPencilLine}
														disabled={busy !== null}
														data-testid="git-worktree-rename-branch"
														onClick={() => openRenameBranch(selectedWorktree.branch)}
													>
														{t("git.renameBranch")}
													</Button>
												) : null}
												{canManageWorktrees &&
												selectedWorktree.workspaceId &&
												selectedWorktreeWorkspace &&
												selectedWorktreeWorkspace.kind !== "default" &&
												selectedWorktreeWorkspace.kind !== "external" ? (
													<Button
														variant="outline"
														size="s"
														iconLeft={RiPencilLine}
														disabled={busy !== null}
														data-testid="git-worktree-rename-workspace"
														onClick={() =>
															selectedWorktree.workspaceId &&
															openRenameWorkspace(
																selectedWorktree.workspaceId,
																selectedWorktree.workspaceName ?? "",
															)
														}
													>
														{t("git.renameWorktree")}
													</Button>
												) : null}
												{canManageWorktrees &&
												!selectedWorktree.isCurrent &&
												selectedWorktreeWorkspace?.kind !== "default" ? (
													<Button
														variant="outline"
														size="s"
														tone="danger"
														iconLeft={RiDeleteBin6Line}
														disabled={busy !== null}
														data-testid="git-worktree-remove"
														onClick={() => removeWorktree(selectedWorktree)}
													>
														{t("git.removeWorktree")}
													</Button>
												) : null}
											</div>
										</div>
									</div>
								) : (
									<div className="flex h-full flex-col items-center justify-center gap-4 p-12 text-center text-text-subtle">
										<RiGitBranchLine className="size-24" aria-hidden="true" />
										<p className="tr-text-metadata">{t("git.noWorktrees")}</p>
									</div>
								)
							) : view === "stash" ? (
								selectedStash ? (
									<div className="flex min-h-0 flex-1 flex-col gap-8 overflow-auto p-12">
										<div className="flex min-w-0 items-center gap-6">
											<RiStackLine className="size-20 shrink-0 text-primary" aria-hidden="true" />
											<div className="min-w-0 flex-1">
												<p className="truncate tr-code-text text-primary">{selectedStash.ref}</p>
												<p className="truncate text-text-default tr-text-ui">
													{selectedStash.message}
												</p>
											</div>
										</div>
										{selectedStash.branch ? (
											<div className="flex items-center justify-between gap-8 rounded-sm border border-border-default bg-container-elevated-bg p-8">
												<span className="tr-text-eyebrow text-text-muted">
													{t("git.currentBranch")}
												</span>
												<span className="tr-code-text text-text-default">
													{selectedStash.branch}
												</span>
											</div>
										) : null}
										<div className="flex flex-wrap items-center gap-4">
											<Button
												variant="primary"
												size="s"
												loading={busy === "stash-pop"}
												disabled={busy !== null}
												onClick={() => void popStash(selectedStash.ref)}
											>
												{t("git.stashPop")}
											</Button>
											<Button
												variant="ghost"
												size="s"
												iconLeft={RiDeleteBin6Line}
												disabled={busy !== null}
												onClick={() => dropStash(selectedStash.ref)}
											>
												{t("git.stashDrop")}
											</Button>
										</div>
									</div>
								) : (
									<div className="flex h-full flex-col items-center justify-center gap-4 p-12 text-center text-text-subtle">
										<RiStackLine className="size-24" aria-hidden="true" />
										<p className="tr-text-metadata">{t("git.noStashes")}</p>
									</div>
								)
							) : diff ? (
								<>
									<div className="flex shrink-0 items-center gap-4 border-border-muted border-b bg-container-workspace-bg px-8 py-4">
										<span className="min-w-0 flex-1 truncate tr-code-text text-text-default">
											{diff.path}
										</span>
										<span className="shrink-0 text-text-subtle tr-text-metadata">
											{diff.staged ? t("git.staged") : t("git.unstaged")}
										</span>
										{diff.truncated ? (
											<span className="text-feedback-warning tr-text-metadata">
												{t("git.diffTruncated")}
											</span>
										) : null}
									</div>
									{diff.diff ? (
										<PatchView text={diff.diff} />
									) : (
										<div className="flex min-h-0 flex-1 items-center justify-center p-12 text-center text-text-subtle">
											<p className="tr-text-metadata">{t("git.noDiff")}</p>
										</div>
									)}
								</>
							) : (
								<div className="flex h-full flex-col items-center justify-center gap-4 p-12 text-center text-text-subtle">
									<RiGitBranchLine className="size-24" aria-hidden="true" />
									<p className="tr-text-metadata">{t("git.selectFile")}</p>
								</div>
							)}
						</section>
					</div>
				</div>
			) : null}
			<Dialog open={commitSettingsOpen} onOpenChange={setCommitSettingsOpen}>
				<DialogContent
					ref={setCommitDialogEl}
					className="max-w-[32rem]"
					data-testid="git-commit-settings-modal"
				>
					<DialogHeader>
						<DialogTitle>{t("git.commitSettings")}</DialogTitle>
					</DialogHeader>
					<div className="flex min-w-0 flex-col gap-12">
						<label className="flex items-center gap-6 text-text-default tr-text-ui">
							<input
								type="checkbox"
								checked={autoStageOnCommit}
								onChange={(event) => {
									const next = event.currentTarget.checked;
									setAutoStageOnCommit(next);
									writeStorage(AUTO_STAGE_STORAGE_KEY, String(next));
								}}
							/>
							<span>{t("git.autoStageOnCommit")}</span>
						</label>

						<div className="flex min-w-0 flex-col gap-6">
							<span className="tr-text-metadata text-text-muted">{t("git.commitModelLabel")}</span>
							<AiModelConfigControl
								models={pickerCommitModels}
								currentModel={currentCommitWireModel}
								level={commitThinking}
								refreshing={modelsRefreshing}
								onRefresh={refreshCatalogModels}
								preferences={commitPreferences}
								selectedAcp={commitAcp}
								defaultOption={{
									resolved: null,
									active: !commitModel && !commitAcp,
									label: t("git.commitModelAuto"),
									description: t("git.commitModelAutoDescription"),
									onSelect: () => {
										saveCommitAcp(null);
										saveCommitModel("");
									},
								}}
								onSelectNormal={({ model, level }) => {
									saveCommitAcp(null);
									saveCommitModel(`${model.provider}/${model.id}`);
									if (level) {
										saveCommitThinking(level);
									} else if (!model.thinkingLevels.includes(commitThinking)) {
										saveCommitThinking(model.thinkingLevels[0] ?? "off");
									}
								}}
								onSelectNormalLevel={(level) => saveCommitThinking(level)}
								onSelectAcp={(nextAcp) => saveCommitAcp(nextAcp)}
								workspaceId={workspaceId}
								{...(workspaceProjectId ? { projectId: workspaceProjectId } : {})}
								container={commitDialogEl}
								testId="git-commit-model-select"
								acpTriggerTestId="git-commit-acp-trigger"
								acpClearTestId="git-commit-acp-clear"
							/>
						</div>

						<label className="flex min-w-0 flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">{t("git.commitPromptLabel")}</span>
							<textarea
								value={commitPrompt}
								onChange={(event) => {
									const next = event.currentTarget.value;
									setCommitPrompt(next);
									writeStorage(COMMIT_PROMPT_STORAGE_KEY, next);
								}}
								placeholder={t("git.commitPromptPlaceholder")}
								rows={3}
								className={cn(INPUT_CLASS, "min-h-48 w-full py-6")}
								data-testid="git-commit-prompt-input"
							/>
							<span className="text-text-subtle tr-text-metadata">{t("git.commitPromptHint")}</span>
						</label>

						<label className="flex min-w-0 flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">
								{t("git.commitExtraParamsLabel")}
							</span>
							<textarea
								value={commitExtraParams}
								onChange={(event) => {
									const next = event.currentTarget.value;
									setCommitExtraParams(next);
									writeStorage(COMMIT_EXTRA_PARAMS_STORAGE_KEY, next);
								}}
								placeholder={t("git.commitExtraParamsPlaceholder")}
								rows={2}
								className={cn(INPUT_CLASS, "min-h-40 w-full py-6 tr-code-text-small")}
								data-testid="git-commit-extra-params-input"
							/>
							<span className="text-text-subtle tr-text-metadata">
								{t("git.commitExtraParamsHint")}
							</span>
						</label>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="primary"
							size="m"
							onClick={() => setCommitSettingsOpen(false)}
						>
							{t("common.close")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<MergeBranchDialog
				open={mergeOpen}
				onOpenChange={setMergeOpen}
				localBranches={branches?.local ?? []}
				remoteBranches={branches?.remote ?? []}
				currentBranch={branches?.current ?? ""}
				busy={busy !== null}
				onMerge={(source, destination) => void merge(source, destination)}
			/>
			<NewWorktreeDialog
				open={newWorktreeOpen}
				onOpenChange={(next) => {
					setNewWorktreeOpen(next);
					if (!next) setNewWorktreeBaseRef(undefined);
				}}
				projectId={workspaceProjectId ?? null}
				branches={branches}
				initialBaseRef={newWorktreeBaseRef}
				onRefreshBranches={() => void load({ silent: true })}
				onCreated={async (created) => {
					setSelectedWorktreePath(created.worktreePath);
					setView("worktrees");
					toast.success(t("git.worktreeCreated", { branch: created.branch }));
					await load();
				}}
			/>
			<BranchSwitchConflictDialog
				conflict={branchConflict}
				workspaceId={workspaceId}
				projectId={workspaceProjectId ?? null}
				activeSessionId={activeSessionId}
				onOpenChange={(next) => {
					if (!next) setBranchConflict(null);
				}}
				onBranchCreated={async () => {
					setSelectedFile(null);
					setDiff(null);
					await load();
				}}
				onSwitchWorkspace={(targetWorkspaceId, branch) => {
					if (switchToWorkspace(targetWorkspaceId)) {
						toast.info(
							t("git.switchedWorktreeWorkspace", {
								branch,
								workspace:
									selectWorkspaceById(useAppStore.getState(), targetWorkspaceId)?.name ?? branch,
							}),
						);
					}
				}}
				onCreateWorkspace={(baseRef) => {
					setNewWorktreeBaseRef(baseRef);
					setNewWorktreeOpen(true);
				}}
			/>
			<GitNameDialog
				open={nameDialog !== null}
				title={
					nameDialog?.kind === "rename-branch"
						? t("git.renameBranchTitle", { branch: nameDialog.branch })
						: nameDialog?.kind === "rename-workspace"
							? t("git.renameWorkspaceTitle", { name: nameDialog.name })
							: nameDialog?.kind === "rename-changelist"
								? t("git.changelists.nameTitleRename")
								: t("git.changelists.nameTitleCreate")
				}
				description={
					nameDialog?.kind === "rename-branch"
						? t("git.renameBranchDescription")
						: nameDialog?.kind === "rename-workspace"
							? t("git.renameWorkspaceDescription")
							: undefined
				}
				label={
					nameDialog?.kind === "rename-branch"
						? t("git.renameBranchPlaceholder")
						: nameDialog?.kind === "rename-workspace"
							? t("git.worktreeNameLabel")
							: t("git.changelists.nameLabel")
				}
				initialValue={
					nameDialog?.kind === "rename-branch"
						? nameDialog.branch
						: nameDialog?.kind === "rename-workspace"
							? nameDialog.name
							: nameDialog?.kind === "rename-changelist"
								? nameDialog.name
								: ""
				}
				placeholder={
					nameDialog?.kind === "rename-branch"
						? t("git.renameBranchPlaceholder")
						: nameDialog?.kind === "rename-workspace"
							? t("git.worktreeNamePlaceholder")
							: t("git.changelists.namePlaceholder")
				}
				transform={nameDialog?.kind === "rename-branch" ? normalizeBranchNameDraft : undefined}
				finalize={nameDialog?.kind === "rename-branch" ? normalizeBranchName : undefined}
				onOpenChange={(open) => {
					if (!open) setNameDialog(null);
				}}
				onSubmit={async (value) => {
					const dialog = nameDialog;
					if (!dialog) return;
					if (dialog.kind === "rename-branch") {
						await getTransport().request("git.control.renameBranch", {
							workspaceId,
							name: dialog.branch,
							newName: value,
						});
						setNameDialog(null);
						toast.success(t("git.branchRenamed", { branch: value }));
						await load();
						return;
					}
					if (dialog.kind === "rename-workspace") {
						await getTransport().request("workspace.rename", {
							id: dialog.workspaceId,
							name: value,
						});
						setNameDialog(null);
						toast.success(t("git.worktreeRenamed"));
						await load();
						return;
					}
					if (dialog.kind === "create-changelist") {
						const created = createGitChangelist(changelists, value, dialog.paths ?? []);
						if (!created) throw new Error(t("git.changelists.nameExists"));
						persistChangelists(created.lists);
						setChangelists(created.lists);
						setNameDialog(null);
						toast.success(t("git.changelists.created", { name: created.list.name }));
						return;
					}
					const renamed = renameGitChangelist(changelists, dialog.id, value);
					if (!renamed) throw new Error(t("git.changelists.nameExists"));
					persistChangelists(renamed);
					setChangelists(renamed);
					setNameDialog(null);
				}}
			/>
			<ConfirmDialog
				open={confirmAction !== null}
				onOpenChange={(open) => {
					if (!open) setConfirmAction(null);
				}}
				title={confirmAction?.title ?? ""}
				description={confirmAction?.description ?? ""}
				confirmLabel={confirmAction?.confirmLabel ?? ""}
				destructive
				onConfirm={() => {
					const action = confirmAction;
					setConfirmAction(null);
					if (action) void action.onConfirm();
				}}
			/>
		</div>
	);
}
