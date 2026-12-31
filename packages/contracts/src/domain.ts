import type { KeybindingOverrides } from "./keybindingChord";
import type { MatchTier } from "./match";
import type {
	ExtraParamPrimitive,
	ModelExtraParam,
	ModelExtraParamOption,
	ModelExtraParamPricingRule,
	ModelExtraParamValues,
	SessionState,
	ThinkingLevel,
	WireModel,
} from "./piProtocol";
import type { SandboxUsage } from "./sandbox";

export interface SessionStateRecord {
	sessionId: string;
	workspaceId: string;
	projectId: string;
	state: SessionState;
	title?: string;
	firstPrompt?: string;
}

export const FIRST_PROMPT_MAX_LENGTH = 200;

const SKILL_BLOCK = /^\s*<skill name="([^"]+)"[^>]*>[\s\S]*?<\/skill>\s*/;
const SKILL_COMMAND = /^\s*\/skill:(\S+)\s*/;

export function clampToCodePoints(text: string, maxUnits: number): string {
	if (text.length <= maxUnits) return text;
	const last = text.charCodeAt(maxUnits - 1);
	return text.slice(0, last >= 0xd800 && last <= 0xdbff ? maxUnits - 1 : maxUnits);
}

const PACKAGE_HEADER = /^<[a-z][\w-]*(?:\s[^<>]*)?>$/;
const HEAD_SCAN_LIMIT = FIRST_PROMPT_MAX_LENGTH * 4;

function firstNonBlankLine(text: string): string | undefined {
	let start = 0;
	while (start < text.length) {
		const newline = text.indexOf("\n", start);
		const end = newline === -1 ? text.length : newline;
		const line = text
			.slice(start, Math.min(end, start + HEAD_SCAN_LIMIT))
			.replace(/\s+/g, " ")
			.trim();
		if (line) return line;
		if (newline === -1) break;
		start = newline + 1;
	}
	return undefined;
}

export function firstPromptHead(text: string | undefined): string | undefined {
	if (!text) return undefined;
	const skill = SKILL_BLOCK.exec(text) ?? SKILL_COMMAND.exec(text);
	const body = skill ? text.slice(skill[0].length) || `/skill:${skill[1]}` : text;
	const line = firstNonBlankLine(body);
	if (!line || PACKAGE_HEADER.test(line)) return undefined;
	return clampToCodePoints(line, FIRST_PROMPT_MAX_LENGTH);
}

export function firstPromptOfTexts(texts: Iterable<string>): string | undefined {
	for (const text of texts) {
		if (isControlMessage(text)) continue;
		const head = firstPromptHead(text);
		if (head) return head;
	}
	return undefined;
}

export interface Project {
	id: string;
	name: string;
	path: string;
	slug: string;
	lastOpened: number;
	/** Open projects list highest rank first; absent reads as `lastOpened`. */
	rank?: number;
	/** The one built-in container of chats without a project: not a repository, never git, never closed. */
	kind?: "chats";
	closed?: true;
	trusted?: boolean;
	acknowledgedSkills?: string[];
	disabledSkills?: string[];
	disabledGroups?: string[];
	/** Skill groups switched on for this project although `AppConfig.otherAgentSkills` leaves them off. */
	enabledGroups?: string[];
	/**
	 * pi-level trust for the project's native `.pi/` resources, separate from the alias-skill `trusted`
	 * grant; absent (a record that predates pi-level trust) reads as untrusted. Never enables MCP servers by itself.
	 */
	piResourceTrust?: "granted" | "untrusted";
	/** Approved repo-defined MCP entries: server name → fingerprint of the original project-file entry. */
	mcpApprovals?: Record<string, string>;
	/** Per-project enablement/exposure of user-level MCP servers (never written to `.pi/mcp.json`). */
	mcpOverrides?: Record<string, McpProjectOverride>;
	/** "Always allow" MCP tools per server name (never written to `.pi/mcp.json`). */
	mcpToolGrants?: Record<string, McpToolGrant>;
}

export function projectRank(project: Pick<Project, "rank" | "lastOpened">): number {
	return project.rank ?? project.lastOpened;
}

export function compareProjectRank(
	a: Pick<Project, "id" | "rank" | "lastOpened">,
	b: Pick<Project, "id" | "rank" | "lastOpened">,
): number {
	return projectRank(b) - projectRank(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Tools (pi tool names) granted while the server keeps the command + args or URL hashed as `target`. */
export interface McpToolGrant {
	target: string;
	tools: string[];
}

export type ProjectPathStatus = { kind: "repo" | "initable" | "missing" | "notDirectory" };

/** A kind of the project's own pi resources; `extensions` and `settings` run code on the host. */
export type ProjectResourceKind =
	"extensions" | "settings" | "skills" | "prompts" | "themes" | "systemPrompt" | "subagents";

/**
 * What a project's trust grant would load, for the trust notice; alias skill names show only after trust.
 * `mcpServers` counts the entries of the project's `.pi/mcp.json`, each approved separately.
 */
export interface ProjectTrustSummary {
	aliasSkills: string[];
	/** The kinds of the project's own pi resources a pi-level grant would load; empty when none. */
	piResources: ProjectResourceKind[];
	mcpServers?: number;
}

export interface DiffStats {
	added: number;
	removed: number;
}

export type SubagentOverride = "on" | "off";

/** `"settled"` = the user parked the workspace on the shelf; `"active"` = the user pinned it live. */
export type SettledOverride = "settled" | "active";

export const DEFAULT_WORKSPACE_NAME = "Default";

export interface Workspace {
	id: string;
	projectId: string;
	/** `chat`: a projectless chat's own folder in the Chats container — never a git checkout, `branch`/`baseBranch` are "". */
	kind?: "default" | "external" | "chat";
	name: string;
	branch: string;
	worktreePath: string;
	baseBranch: string;
	diffBase?: string;
	renamed?: boolean;
	/** Session id of the chat whose `set_title` temporarily kept its branch; published branches never owe a move. */
	branchNamePending?: string;
	initialTerminalPending?: true;
	diffStats?: DiffStats;
	skillOverrides?: Record<string, "on" | "off">;
	subagentsOverride?: SubagentOverride;
	/** Per-chat concurrent-subagent limit for this workspace; absent = the global `subagentMaxConcurrent`. */
	subagentMaxConcurrentOverride?: number;
	/** Newest real activity (chat/agent turn, terminal input, HEAD move) in ms; viewing never counts. */
	lastActiveAt?: number;
	settledOverride?: SettledOverride;
	settledQuestions?: Record<string, { runId: string | null; interactionId: string }>;
	settledAt?: number;
	/** The host's last-known review for the branch; refreshed host-side so every client sees one state. */
	review?: OpenBranchReview;
	/** A chat whose deletion started but did not finish; the UI offers Retry and nothing else. */
	deletionPending?: true;
	/** Where a chat without a project was continued: the workspaces (and their first chats) its summary went to. */
	continuedTo?: ChatContinuationLink[];
}

export interface ChatContinuationLink {
	/** The gesture that made the link: a continuation card finds its outcome here after a host restart. */
	operationId: string;
	projectId: string;
	workspaceId: string;
	sessionId: string;
}

export type BranchReviewState = "open" | "merged" | "closed";

export interface OpenBranchReview {
	kind: "pull-request" | "merge-request";
	number: number;
	/** The review's web page, when the provider reported one — what makes the `PR #N` chip a link. */
	url?: string;
	/** Absent on a pre-v78 host, which only ever reported open reviews. */
	state?: BranchReviewState;
	/** When the provider merged or closed the review, in ms. */
	changedAt?: number;
	/** `workspace.openReview` only: local commits origin/<branch> doesn't have yet. */
	unpushedCommits?: number;
	/**
	 * `workspace.openReview` only: last-known commits on origin/<branch> that HEAD doesn't have (the
	 * tracking ref may be cached when the fetch fails). A plain push must wait until they're integrated;
	 * this does not imply the checkout rewrote history or that a force-push is appropriate.
	 */
	behindCommits?: number;
	/** v88 `workspace.branchStatus` only: an open GitHub PR's live review facts. Never in the host snapshot. */
	details?: ReviewDetails;
}

export type ReviewDecision = "approved" | "changes_requested" | "review_required";

/** GitHub's `mergeStateStatus`, lower-cased. */
export type ReviewMergeState =
	"clean" | "unstable" | "has_hooks" | "blocked" | "behind" | "dirty" | "draft" | "unknown";

export type MergeMethod = "squash" | "merge" | "rebase";

export interface ReviewChecks {
	passing: number;
	pending: number;
	failing: number;
	/** Bounded, in the provider's order. */
	failingNames: string[];
}

export interface ReviewDetails {
	draft: boolean;
	/** The branch the PR merges into now — it may have been retargeted since the workspace was made. */
	base?: string;
	/** Absent when the PR has no checks. */
	checks?: ReviewChecks;
	/** Absent when the repository requires no review and nobody decided. */
	reviewDecision?: ReviewDecision;
	/** Latest approving / change-requesting reviewers, bounded. */
	reviewers: { login: string; state: "approved" | "changes_requested" }[];
	mergeState: ReviewMergeState;
	/** What the repository allows; absent when `gh repo view` did not answer. */
	mergeMethods?: MergeMethod[];
	/** The repository deletes head branches on merge itself. */
	deleteBranchOnMerge?: boolean;
}

export interface MergePrResult {
	/** `false` when GitHub queued the PR (merge queue / auto-merge) instead of merging it now. */
	merged: boolean;
	/** `deleteBranch` only: whether `origin/<branch>` is gone — never deleted for a queued PR. */
	branchDeleted: boolean;
	/** Why the deletion after a successful merge failed. */
	deleteError?: string;
}

export type GhSetupProblem = "missing" | "unauthenticated";

export type PullRequestState = "open" | "merged" | "closed";

/** v133: a pull request's diff stats; `pr.list` rows come without them and `pr.sizes` fills them in. */
export interface PullRequestSize {
	additions: number;
	deletions: number;
	changedFiles: number;
}

/** v133 `pr.list` / `pr.get`: a GitHub pull request of a project's repository, as the user's `gh` reads it. */
export interface PullRequestSummary {
	number: number;
	title: string;
	/** The author's login; empty when GitHub reports none (a deleted account). */
	author: string;
	state: PullRequestState;
	draft: boolean;
	headRefName: string;
	baseRefName: string;
	/** The base on the local remote that hosts the PR (`origin/main`), ready to pass as a workspace `baseRef`. */
	baseRef: string;
	url: string;
	/** Present from `pr.get`; a `pr.list` row leaves it out (see `pr.sizes`). */
	size?: PullRequestSize;
	/** ISO-8601 time of the PR's last update. */
	updatedAt: string;
	/** The signed-in `gh` user is a requested reviewer. */
	reviewRequested: boolean;
}

/** Which open pull requests `pr.list` searches: requested from the signed-in user, authored by them, or all. */
export type PullRequestScope = "review-requested" | "mine" | "all";

export interface PullRequestFilter {
	scope: PullRequestScope;
	/** Include draft pull requests. */
	drafts: boolean;
	/** Only this author's pull requests (a GitHub login). */
	author?: string;
}

export const DEFAULT_PULL_REQUEST_FILTER: PullRequestFilter = { scope: "all", drafts: true };

const PULL_REQUEST_SCOPES: readonly string[] = ["review-requested", "mine", "all"];

export function isPullRequestFilter(value: unknown): value is PullRequestFilter {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const filter = value as Record<string, unknown>;
	return (
		typeof filter.scope === "string" &&
		PULL_REQUEST_SCOPES.includes(filter.scope) &&
		typeof filter.drafts === "boolean" &&
		(filter.author === undefined ||
			(typeof filter.author === "string" && filter.author.trim().length > 0))
	);
}

/** Why `pr.list` could not list: `gh` absent, signed out, a repository with no GitHub remote, or any other failure. */
export type PullRequestListProblem = GhSetupProblem | "not-github" | "failed";

export interface PullRequestPage {
	/** One page of matching open pull requests, most recently updated first; empty when `unavailable` is set. */
	pullRequests: PullRequestSummary[];
	/** Pass back as `cursor` for the next page; absent on the last page. */
	nextCursor?: string;
	unavailable?: PullRequestListProblem;
}

export interface PullRequestSizeEntry extends PullRequestSize {
	number: number;
}

export interface PullRequestAuthorPage {
	/** Logins of open pull requests' authors on this page, each once, in GitHub's order. */
	authors: string[];
	nextCursor?: string;
}

export interface PrDraft {
	title: string;
	body: string;
}

export type PrBodySource = "plan" | "commits" | "template" | "empty";

export interface PrPreview extends PrDraft {
	/** v87: worktree-relative PR/MR templates the host found, in discovery order. */
	templates?: string[];
	/** v87: whether the session (when one was given) has a plan body to render. */
	planAvailable?: boolean;
	/** v87: the source the body was rendered from. */
	source?: PrBodySource;
}

export type ReviewProvider = "github" | "gitlab";

/** `workspace.branchStatus`: where the branch stands against origin and its base, review or not. */
export interface BranchStatus {
	hasOrigin: boolean;
	/** The forge `origin` points at; `null` without an origin or for any other host. */
	provider: ReviewProvider | null;
	/** The push repository has the branch; `null` when it couldn't be read (split origin, `ls-remote` failed). */
	published: boolean | null;
	/** Origin pushes to another URL than it fetches from: ahead/behind describe the push repository. */
	pushesElsewhere: boolean;
	/** Published only: local commits origin lacks. */
	ahead?: number;
	/** Published only: last-known origin commits HEAD lacks (the branch diverged). */
	behind?: number;
	/** Commits on HEAD that the workspace's base lacks. */
	aheadOfBase: number;
	/** The branch is its own base (Default on the default branch): no PR can be opened from it. */
	onBase: boolean;
	review: OpenBranchReview | null;
}

export interface OpenPrResult {
	action: "created" | "updated" | "pushed" | "compare";
	review?: OpenBranchReview;
	url?: string;
	compareUrl?: string;
	/** `compare` only: the description that did not fit the review page link (`PR_COMPARE_BODY_PROTOCOL_VERSION`). */
	omittedBody?: string;
	/** `updated` only: whether the `gh pr edit --body` refresh actually succeeded. */
	bodyRefreshed?: boolean;
	/** `compare` only: why the direct gh path was unavailable, when the host could tell. */
	ghProblem?: GhSetupProblem;
	dirtyFiles: number;
}

export type ExistingWorktreeCandidate =
	{ path: string; branch: string; status: "available" } | { path: string; status: "detached" };

/** The open workspace holding an absolute path, matched on real paths; `relativePath` is POSIX and contained. */
export interface WorkspacePathMatch {
	workspaceId: string;
	projectId: string;
	relativePath: string;
}

export interface EditorInfo {
	id: string;
	label: string;
	kind: "gui" | "terminal";
}

export type WorkspaceSkillChange = "none" | "detected" | "unknown";

export interface WorkspaceFsChangedPayload {
	workspaceId: string;
	paths: string[];
	truncated: boolean;
	skillChange: WorkspaceSkillChange;
}

export type FileKind = "file" | "dir";

export type WorkspaceArtifactState = "live" | "deleted";

export type ArtifactRole = "result" | "working";

export type ArtifactRoleReason =
	"published" | "picked" | "shown" | "linked" | "working-folder" | "script" | "data" | "unshown";

export interface ArtifactRound {
	sessionId: string;
	startedAt: number;
}

export interface WorkspaceArtifact {
	path: string;
	state: WorkspaceArtifactState;
	size: number;
	changedAt: number;
	firstSeenAt: number;
	sessionId?: string;
	role?: ArtifactRole;
	reason?: ArtifactRoleReason;
	published?: true;
	rounds?: ArtifactRound[];
}

export interface WorkspaceIgnoredOutput {
	path: string;
	kind: FileKind;
	files: number;
	filesTruncated: boolean;
	changedAt: number;
	sessionId?: string;
}

/** Where agents write HTML mockups; a browser UI runs their scripts (sandboxed, no network). */
export const WORKSPACE_MOCKUP_DIR = ".thinkrail/context/mockups";

/** The host route that serves a workspace file for a browser tab (sandboxed, see the host spec). */
export const WORKSPACE_VIEW_ROUTE = "/view/";

export interface WorkspaceArtifactsSnapshot {
	workspaceId: string;
	dir: string;
	artifacts: WorkspaceArtifact[];
	outputs: WorkspaceIgnoredOutput[] | null;
}

export interface WorkspaceArtifactsChangedPayload {
	workspaceId: string;
}

export interface FileNode {
	path: string;
	name: string;
	kind: FileKind;
	gitignored?: boolean;
	children?: FileNode[];
}

export interface ResourceMeta {
	hash: string | null;
	byteLength: number | null;
	text: boolean;
	mime?: string;
}

export interface SpecGraphNode {
	id: string;
	type: string;
	title: string;
	status?: string;
	path: string;
	parent?: string;
	dependsOn: string[];
	references: string[];
	implements: string[];
	tags: string[];
}

export interface SpecGraphSnapshot {
	nodes: SpecGraphNode[];
}

export type TodoStatus = "pending" | "in_progress" | "done";
export type TodoOrigin = "agent" | "user" | "adopted";

export type TodoArtifactKind = "file" | "change" | "spec" | "commit";

export interface TodoArtifact {
	kind: TodoArtifactKind;
	path?: string;
	label?: string;
	specId?: string;
	sha?: string;
	files?: GitFileChange[];
}

export interface TodoItem {
	id: string;
	title: string;
	status: TodoStatus;
	origin: TodoOrigin;
	note?: string;
	summary?: string;
	verification?: string;
	commitSubject?: string;
	artifacts?: TodoArtifact[];
	/**
	 * The item's review decoration — **host-derived on `todo.list`, present only on reviewable items**
	 * (those carrying a host change set). Review state is user-owned and host-stored (a sidecar, never the
	 * agent-writable plan file), so an agent re-plan can't flip a review decision.
	 */
	review?: TodoReviewInfo;
	createdAt: string;
	updatedAt: string;
}

export type TodoReviewState = "unreviewed" | "reviewed" | "changes_requested";

export interface TodoReviewInfo {
	state: TodoReviewState;
	reviewing?: boolean;
	reviewedBy?: "user" | "agent";
	revision: number;
	unreviewedShas?: string[];
	feedback?: string;
	at?: string;
}

export type TodoGroupStatus = "pending" | "active" | "done";

export interface TodoGroupItem {
	id: string;
	title: string;
	todos: TodoItem[];
	status: TodoGroupStatus;
}

export interface TodoPlan {
	todos: TodoItem[];
	groups: TodoGroupItem[];
	/**
	 * The agent's overall completion summary (`todo_plan_summary`), written when the whole plan is done.
	 * The plan page keeps it visible while an item re-opens, marked stale ("updating") until the agent
	 * rewrites it at the next completion; ungated external outputs (markdown export, PR body) still show it
	 * only while every item stays `done`, so a stale all-done story never leaves the app.
	 */
	summary?: string;
	/**
	 * Worktree changes attributed to NO item of this plan — **host-derived on `todo.list`, present only
	 * when non-empty**. The honesty section of the review map: work no item claims (edits before the
	 * first work window, after the last `done`, or in a chat that never planned) stays visible instead
	 * of silently absent.
	 */
	unattributed?: GitFileChange[];
	/** Committed counterpart of `unattributed`: `base..HEAD` commits no item owns, as wire-only `done` items (`origin: "adopted"`) — host-derived, never stored. See submodule-server-todos. */
	adoptedCommits?: TodoItem[];
}

export type DelegationRunStatus = "queued" | "running" | "completed" | "error" | "aborted";

const THINKING_LEVEL_SET = {
	off: true,
	minimal: true,
	low: true,
	medium: true,
	high: true,
	xhigh: true,
	max: true,
} satisfies Record<ThinkingLevel, true>;

function isThinkingLevel(value: unknown): value is ThinkingLevel {
	return typeof value === "string" && Object.hasOwn(THINKING_LEVEL_SET, value);
}

const DELEGATION_RUN_STATUSES: readonly string[] = [
	"queued",
	"running",
	"completed",
	"error",
	"aborted",
];

export function isDelegationRunDetails(value: unknown): value is DelegationRunDetails {
	if (!value || typeof value !== "object") return false;
	const d = value as Partial<DelegationRunDetails>;
	if (typeof d.childSessionId !== "string" || typeof d.task !== "string") return false;
	if (typeof d.status !== "string" || !DELEGATION_RUN_STATUSES.includes(d.status)) return false;
	if (typeof d.durationMs !== "number") return false;
	for (const field of [d.roleName, d.roleSource, d.model, d.activity, d.abortReason]) {
		if (field !== undefined && typeof field !== "string") return false;
	}
	if (d.thinkingLevel !== undefined && !isThinkingLevel(d.thinkingLevel)) return false;
	const u = d.usage as Partial<DelegationRunDetails["usage"]> | undefined;
	return (
		!!u &&
		typeof u === "object" &&
		typeof u.input === "number" &&
		typeof u.output === "number" &&
		typeof u.cacheRead === "number" &&
		typeof u.cacheWrite === "number" &&
		typeof u.cost === "number" &&
		typeof u.turns === "number" &&
		typeof u.contextTokens === "number"
	);
}

export interface DelegationRunDetails {
	childSessionId: string;
	roleName?: string;
	roleSource?: string;
	task: string;
	status: DelegationRunStatus;
	model?: string;
	thinkingLevel?: ThinkingLevel;
	usage: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		cost: number;
		turns: number;
		contextTokens: number;
	};
	durationMs: number;
	activity?: string;
	abortReason?: string;
}

export type CompletionDelivery = "wake" | "run" | "appended";

export interface SubagentCompletionDetails extends DelegationRunDetails {
	delivery?: CompletionDelivery;
}

export type BackgroundCommandStatus = "running" | "stopping" | "completed" | "error" | "stopped";

export interface BackgroundCommandSummary {
	id: string;
	sessionId: string;
	name: string;
	command: string;
	status: BackgroundCommandStatus;
	startedAt: number;
	finishedAt?: number;
	exitCode?: number | null;
	errorMessage?: string;
	/** The host or the chat's teardown ended this run; `status` is then terminal (see `interruptedResource`). */
	interrupted?: true;
}

export interface BackgroundCommandCompletionDetails
	extends Omit<BackgroundCommandSummary, "command"> {
	status: "completed" | "error" | "stopped";
	finishedAt: number;
	output: { text: string; truncated: boolean };
	delivery?: CompletionDelivery;
}

export interface SubagentResourceSummary {
	childSessionId: string;
	parentSessionId: string;
	roleName?: string;
	task: string;
	status: DelegationRunStatus;
	createdAt: string;
	detached?: boolean;
	model?: string;
	thinkingLevel?: ThinkingLevel;
	abortReason?: string;
	durationMs?: number;
	finishedAt?: number;
	/** The host or the chat's teardown ended this run; `status` is then terminal (see `interruptedResource`). */
	interrupted?: true;
}

export type ResourceRecord =
	| { kind: "command"; summary: BackgroundCommandSummary }
	| { kind: "subagent"; summary: SubagentResourceSummary };

export type ResourceKind = ResourceRecord["kind"];

export type ResourceOutcome = "done" | "failed" | "stopped" | "interrupted";

export type ResourceTally = Record<ResourceOutcome, number>;

export interface SessionResourceHistory {
	commands: ResourceTally;
	subagents: ResourceTally;
}

export interface ResourceHistoryCursor {
	at: number;
	id: string;
}

export type ResourceHistoryPage =
	| { kind: "command"; items: BackgroundCommandSummary[]; hasMore: boolean }
	| { kind: "subagent"; items: SubagentResourceSummary[]; hasMore: boolean };

export const RESOURCE_HISTORY_PAGE_LIMIT = 20;
export const RESOURCE_HISTORY_MAX_PAGE_LIMIT = 100;

export function resourceRecordId(record: ResourceRecord): string {
	return record.kind === "command" ? record.summary.id : record.summary.childSessionId;
}

function hasLiveStatus(record: ResourceRecord): boolean {
	const { status } = record.summary;
	return record.kind === "command"
		? status === "running" || status === "stopping"
		: status === "queued" || status === "running";
}

export function isLiveResource(record: ResourceRecord): boolean {
	return !record.summary.interrupted && hasLiveStatus(record);
}

export function interruptedResource(record: ResourceRecord): ResourceRecord {
	return record.kind === "command"
		? {
				kind: "command",
				summary: {
					...record.summary,
					status: hasLiveStatus(record) ? "stopped" : record.summary.status,
					interrupted: true,
				},
			}
		: {
				kind: "subagent",
				summary: {
					...record.summary,
					status: hasLiveStatus(record) ? "aborted" : record.summary.status,
					interrupted: true,
				},
			};
}

export function resourceOutcome(record: ResourceRecord): ResourceOutcome | null {
	if (record.summary.interrupted) return "interrupted";
	if (record.kind === "command") {
		switch (record.summary.status) {
			case "completed":
				return record.summary.exitCode === 0 ? "done" : "failed";
			case "error":
				return "failed";
			case "stopped":
				return "stopped";
			default:
				return null;
		}
	}
	switch (record.summary.status) {
		case "completed":
			return "done";
		case "error":
			return "failed";
		case "aborted":
			return "stopped";
		default:
			return null;
	}
}

function emptyResourceTally(): ResourceTally {
	return { done: 0, failed: 0, stopped: 0, interrupted: 0 };
}

export function tallyResources(records: readonly ResourceRecord[]): ResourceTally {
	const tally = emptyResourceTally();
	for (const record of records) {
		const outcome = resourceOutcome(record);
		if (outcome) tally[outcome]++;
	}
	return tally;
}

export function resourceTallyTotal(tally: ResourceTally): number {
	return tally.done + tally.failed + tally.stopped + tally.interrupted;
}

export function resourceHistoryCursor(record: ResourceRecord): ResourceHistoryCursor {
	const at =
		record.summary.finishedAt ??
		(record.kind === "command" ? record.summary.startedAt : Date.parse(record.summary.createdAt));
	return { at: Number.isFinite(at) ? at : 0, id: resourceRecordId(record) };
}

export function compareResourceHistory(a: ResourceHistoryCursor, b: ResourceHistoryCursor): number {
	return b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

export interface SessionResources {
	workspaceId: string;
	sessionId: string;
	commands: BackgroundCommandSummary[];
	subagents: SubagentResourceSummary[];
	/** Absent on hosts without MCP support (`MCP_PROTOCOL_VERSION`). */
	mcpServers?: McpServerResourceSummary[];
	/** Every finished record of this chat by outcome; absent before `RESOURCE_HISTORY_PROTOCOL_VERSION`. */
	history?: SessionResourceHistory;
}

export type McpServerScope = "user" | "project";

/** Configured exposure; `codemode` is accepted from files and treated as `deferred` while codemode is not shipped. */
export type McpExposure = "deferred" | "direct" | "hidden" | "codemode";

export type McpTransportKind = "stdio" | "http";

export interface McpProjectOverride {
	enabled?: boolean;
	exposure?: Exclude<McpExposure, "codemode">;
}

/** The session-independent view of one configured server; secret literal values are masked. */
export interface McpServerSummary {
	name: string;
	scope: McpServerScope;
	/** Defining `mcp.json` path. */
	source: string;
	/** Fingerprint of the defining file's entry as rendered; `mcp.update` / `mcp.remove` name their target with it. */
	fingerprint: string;
	transport: McpTransportKind;
	/** Command + args, or URL, with literal credential values masked. */
	endpoint: string;
	exposure: McpExposure;
	effectiveExposure: Exclude<McpExposure, "codemode">;
	effective?: boolean;
	enabled: boolean;
	description?: string;
	/** HTTP server without an `Authorization` header: sign-in applies. */
	oauth: boolean;
	/** Project entry that shadows a user-level server of the same name. */
	replacesGlobal?: boolean;
	projectOverride?: McpProjectOverride;
	/** Repository content only: the project entry, or the repo override folded into a user row. */
	approval?: { state: "approved" | "pending" | "changed"; fingerprint: string };
	/** pi-equivalent validation message when the entry is rejected; credential-looking values are masked by the host. */
	configError?: string;
	/** Always-allowed tools still valid for the effective entry: pi's tool name and its display label. */
	alwaysAllowed?: { tool: string; label: string }[];
}

export type McpServerState =
	| "starting"
	| "connected"
	| "needs-sign-in"
	| "failed"
	| "disconnected"
	| "disabled"
	| "disabled-in-project"
	| "disabled-in-chat"
	| "pending-approval"
	| "invalid-config"
	| "pending-reload"
	| "not-running"
	| "handled-elsewhere"
	| "unknown";

export interface McpServerStatus {
	name: string;
	state: McpServerState;
	/** Server-reported count from pi's status text; absent when not connected. */
	toolCount?: number;
	/**
	 * pi's status line(s) for this server. pi does not redact them (connection errors, a stdio server's
	 * stderr tail), so the host masks credential-looking values before they leave it.
	 */
	detail?: string;
	updatedAt: number;
}

export interface McpStatusSnapshot {
	workspaceId: string;
	sessionId: string;
	/** Monotonic per session; a stale snapshot never overwrites a newer one. */
	generation: number;
	servers: McpServerStatus[];
}

export interface McpServerResourceSummary {
	name: string;
	state: McpServerState;
	toolCount?: number;
	transport: McpTransportKind;
	/** Registered by an extension (`pi.registerMcpServer()`), not an `mcp.json` entry: it cannot be disabled per chat. */
	registered?: true;
}

/** Mirror of pi's `McpToolDetails` as it arrives in `mcp__*` and the three MCP resource tools' results. */
export interface McpToolDetails {
	server: string;
	tool: string;
	fullOutputPath?: string;
}

export type McpContentBlockSummary =
	| { kind: "text"; chars: number }
	| { kind: "image"; mimeType: string }
	| { kind: "audio"; mimeType: string }
	| { kind: "resource_link"; uri: string; name?: string; mimeType?: string }
	| { kind: "resource"; uri: string; mimeType?: string; chars?: number };

/**
 * Bounded, base64-free presentation summary written into a tool result's `details.thinkrail` by the
 * host so cards render the same live, after reload, and on another client.
 */
export interface McpResultSummary {
	blocks: McpContentBlockSummary[];
	/** Blocks dropped from the end of `blocks` once the summary's byte budget was spent. */
	omittedBlocks?: number;
	structuredContent?: unknown;
	structuredContentTruncated?: boolean;
	isError?: boolean;
}

export type McpReadOutputResult =
	| { available: true; text: string; truncated: boolean }
	| { available: false; reason: "expired" | "unavailable" };

/** One server's lines from pi's shared MCP log (the messages servers send it), masked by the host. */
export interface McpServerLog {
	/** The file pi appends to: `mcp.log` in pi's agent directory. */
	path: string;
	/** The server's latest lines, oldest first and at most 200; empty when it logged nothing there. */
	text: string;
}

/** One raw `mcpServers` entry as written in a config file; validated by the host with pi-equivalent rules. */
export type McpServerEntryInput = Record<string, unknown>;

/** A problem with a whole `mcp.json` (unparsable JSON, `mcpServers` not an object, a mistyped top-level key), masked by the host. */
export interface McpConfigFileError {
	/** The file's path. */
	source: string;
	message: string;
}

export interface McpListResult {
	servers: McpServerSummary[];
	statuses: McpStatusSnapshot[];
	/** File-level problems of the files `servers` came from; absent when there are none or the host predates them. */
	configErrors?: McpConfigFileError[];
	/** MCP is provided by a user-installed extension or disabled through pi settings; management is read-only. */
	handledElsewhere?: { by: string };
}

export type PiPackageScope = "user" | "project";

export type PiPackageSourceKind = "npm" | "git" | "local";

const NPM_NAME = String.raw`(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*`;
const BARE_NPM_SPEC = new RegExp(`^(${NPM_NAME})(?:@([^/\\s@]+))?$`, "i");
const EXTENSION_FILE = /\.(m|c)?(j|t)sx?$/i;
const PI_INSTALL_COMMAND = /^pi\s+install\b/;
const PI_INSTALL_LOCAL_FLAGS = new Set(["-l", "--local"]);

export interface PiPackageInput {
	/** The source string pi accepts, or "" when the input names nothing. */
	source: string;
	/** `true` when a pasted `pi install` line carried `-l` / `--local`. */
	local: boolean;
	/** The bare name `source` was inferred from (`bigpowers` → `npm:bigpowers`); absent otherwise. */
	bareName?: string;
}

/**
 * The install field's forgiving forms, reduced to what pi accepts: a pasted `pi install …` line (its
 * `-l` is reported, not dropped), a pi.dev or npmjs.com package URL and a bare npm name become `npm:…`;
 * everything else — `npm:` / `git:` sources, git URLs, paths — is returned trimmed. Never throws.
 */
export function parsePiPackageInput(raw: string): PiPackageInput {
	let source = unwrapQuotes(raw.trim());
	let local = false;
	if (PI_INSTALL_COMMAND.test(source)) {
		const words = shellWords(source).slice(2);
		local = words.some((word) => PI_INSTALL_LOCAL_FLAGS.has(word));
		const sources = words.filter((word) => !word.startsWith("-"));
		source = sources.length === 1 ? (sources[0] ?? "") : "";
	}
	const fromUrl = packageUrlSource(source);
	if (fromUrl !== null) return { source: fromUrl, local };
	if (
		BARE_NPM_SPEC.test(source) &&
		!EXTENSION_FILE.test(source) &&
		!/^(npm|git|builtin|file):/i.test(source)
	) {
		return { source: `npm:${source}`, local, bareName: source };
	}
	return { source, local };
}

/** Strips one balanced pair of surrounding quotes or backticks — a pasted `\`pi install …\`` or `"npm:x"`. */
function unwrapQuotes(text: string): string {
	const first = text[0];
	if (first && "`'\"".includes(first) && text.length >= 2 && text.endsWith(first)) {
		return text.slice(1, -1).trim();
	}
	return text;
}

/** Shell-style words: quotes group, a backslash escapes the next character (inside double quotes only `\"` / `\\`). */
function shellWords(text: string): string[] {
	const words: string[] = [];
	let current = "";
	let quote: string | null = null;
	let inWord = false;
	const chars = [...text];
	for (let i = 0; i < chars.length; i += 1) {
		const char = chars[i] ?? "";
		if (quote === "'") {
			if (char === "'") quote = null;
			else current += char;
			continue;
		}
		if (
			char === "\\" &&
			i + 1 < chars.length &&
			(quote === null || /["\\]/.test(chars[i + 1] ?? ""))
		) {
			current += chars[i + 1];
			inWord = true;
			i += 1;
			continue;
		}
		if (quote === '"') {
			if (char === '"') quote = null;
			else current += char;
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
			inWord = true;
			continue;
		}
		if (/\s/.test(char)) {
			if (inWord) words.push(current);
			current = "";
			inWord = false;
			continue;
		}
		current += char;
		inWord = true;
	}
	if (inWord) words.push(current);
	return words;
}

function packageUrlSource(source: string): string | null {
	if (!/^https?:\/\//i.test(source)) return null;
	let url: URL;
	try {
		url = new URL(source);
	} catch {
		return source;
	}
	const host = url.hostname.replace(/^www\./, "");
	if (host !== "pi.dev" && host !== "npmjs.com") return source;
	let path: string;
	try {
		path = decodeURIComponent(url.pathname).replace(/\/+$/, "");
	} catch {
		return source;
	}
	const piDev = host === "pi.dev" ? path.match(/^\/packages\/(.+)$/) : null;
	if (piDev?.[1]) return `npm:${piDev[1]}`;
	const npmjs = host === "npmjs.com" ? path.match(/^\/package\/(.+?)(?:\/v\/([^/]+))?$/) : null;
	if (npmjs?.[1]) return `npm:${npmjs[1]}${npmjs[2] ? `@${npmjs[2]}` : ""}`;
	return source;
}

/** The pi resource kinds the Extensions page lists and toggles; themes are terminal-only and never shown. */
export type PiPackageResourceType = "extensions" | "skills" | "prompts";

/** One file a pi package contributes, in pi's resolved `enabled` state; `path` is the toggle target. */
export interface PiPackageResource {
	type: PiPackageResourceType;
	path: string;
	/** pi's `pi config` display rule: `parent/file.ts` for a nested extension, the folder for a skill, else the file name. */
	displayName: string;
	enabled: boolean;
	/** Extensions only, when the host could load the file: the tool and command names it registered. */
	tools?: string[];
	commands?: string[];
	/** Extensions only: pi's load error. */
	error?: string;
}

/** One installed pi package as declared in a settings file; every summary is on disk. */
export interface PiPackageSummary {
	/** Host-wide identity the package switch keys on: npm by name, git by repo without ref, local by resolved path. */
	identity: string;
	/** The source string exactly as declared (`npm:@scope/pkg@1.2.0`, `git:host/owner/repo@ref`, a path). */
	source: string;
	kind: PiPackageSourceKind;
	scope: PiPackageScope;
	name: string;
	version?: string;
	description?: string;
	/** Absent when the declaration has no install on disk: pi retries at a chat's next start; the row offers Remove only. */
	installedPath?: string;
	/** Every `disabledPackages` key that switches this package off: its own `identity` and those of pi-equivalent declarations. */
	switchKeys: string[];
	/** The host-wide switch, closed over pi's equivalence: `false` when any of `switchKeys` is in `disabledPackages`. */
	enabled: boolean;
	/** `true` for a user declaration pi leaves aside because the repository declares the same identity. */
	shadowed?: boolean;
	/**
	 * The ThinkRail extension, on now, that replaces this installed package (its `supersedesPackages`):
	 * host sessions leave the package's extensions out. Absent otherwise, and before v130.
	 */
	supersededBy?: { name: string; title: string };
	resources: PiPackageResource[];
}

/** An extension pi discovers outside any package: a file under `<agentDir>/extensions`, `.pi/extensions`, or an explicit `extensions[]` settings path. */
export interface PiLooseExtension {
	path: string;
	displayName: string;
	scope: PiPackageScope;
	/** `true` for an `extensions[]` settings entry, `false` for an auto-discovered directory file. */
	explicit: boolean;
	enabled: boolean;
	tools?: string[];
	commands?: string[];
	error?: string;
}

/** One of pi's built-in extensions the host runs (`mcp`, `tool-search`), toggled through `±builtin:<name>` in pi settings. */
export interface PiBuiltinExtension {
	name: string;
	enabled: boolean;
	/** `project` when a `.pi/settings.json` entry decides it, else `user`. */
	scope: PiPackageScope;
}

export interface PiPackagesCatalog {
	/** The effective pi folder; every path shown derives from it, never from a hardcoded `~/.pi/agent`. */
	agentDir: string;
	settingsPath: string;
	/** Present when the catalog was read for a workspace. */
	projectSettingsPath?: string;
	/** pi-level trust of that workspace's project; repository packages are read only when `true`. */
	projectTrusted: boolean;
	packages: PiPackageSummary[];
	loose: PiLooseExtension[];
	builtins: PiBuiltinExtension[];
}

export type BackgroundCommandOutputResult =
	| {
			available: true;
			command: BackgroundCommandSummary;
			output: { text: string; truncated: boolean };
	  }
	| { available: false };

export type GitFileStatus = "added" | "modified" | "deleted" | "renamed" | "untracked";

export interface GitFileChange {
	path: string;
	status: GitFileStatus;
	added?: number;
	removed?: number;
}

export interface GitStatus {
	branch: string;
	changes: GitFileChange[];
}

export type GitDiffScope =
	| { kind: "branch" }
	| { kind: "uncommitted" }
	| { kind: "commit"; sha: string }
	| { kind: "pinned"; baseRef: string }
	| { kind: "turn"; id: string; baseTree: string; headTree: string; startedAt: number };

export interface TurnChangeSet {
	id: string;
	workspaceId: string;
	sessionId: string;
	startedAt: number;
	settledAt: number;
	baseTree: string;
	headTree: string;
	changes: GitFileChange[];
}

export interface GitCommit {
	sha: string;
	shortSha: string;
	subject: string;
	author: string;
	committedAt: string;
}

export interface LineSpan {
	start: number;
	count: number;
}

export type RevertTarget =
	{ kind: "file" } | { kind: "range"; original: LineSpan; modified: LineSpan };

export interface ChangeReceipt {
	id: string;
	workspaceId: string;
	path: string;
	kind: "revert" | "undo";
	at: number;
	before: { hash: string | null; byteLength: number | null; mode: number | null };
	after: { hash: string | null; byteLength: number | null; mode: number | null };
	trashed?: string;
}

export interface RemoteBranchGroup {
	remote: string | null;
	branches: { ref: string; branch: string }[];
}

export interface BranchList {
	local: string[];
	remote: string[];
	remoteGroups?: RemoteBranchGroup[];
	defaultBranch: string;
}

export type ProviderAuthKind = "oauth" | "api-key" | "env" | "central" | "other";

export interface ProviderModelCostTier {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	inputTokensAbove: number;
}

export interface ProviderModelCost {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	tiers?: ProviderModelCostTier[];
}

/** Safe, editable fields from one Pi models.json chat-model definition. */
export interface ProviderModelDefinition {
	id: string;
	name?: string;
	reasoning?: boolean;
	input?: Array<"text" | "image">;
	contextWindow?: number;
	maxTokens?: number;
	cost?: ProviderModelCost;
	extra_params?: ModelExtraParam[];
}

/** Editable connection settings for one Pi models.json provider. Never carries the API key. */
export interface ProviderConfig {
	providerId: string;
	api: string;
	baseUrl: string;
	hasApiKey: boolean;
	modelCount: number;
}

/** Connection settings to store; an absent or blank apiKey preserves the current key. */
export interface ProviderConfigUpdate {
	providerId: string;
	api: string;
	baseUrl: string;
	apiKey?: string;
}

export const PROVIDER_CONFIG_LIMITS = {
	apiLength: 128,
	baseUrlLength: 4_096,
	apiKeyLength: 16_384,
} as const;

export const PROVIDER_MODEL_DEFINITIONS_LIMIT = 256;

function isProviderModelCostTier(value: unknown): value is ProviderModelCostTier {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const tier = value as Record<string, unknown>;
	return (
		Object.keys(tier).every((key) =>
			["input", "output", "cacheRead", "cacheWrite", "inputTokensAbove"].includes(key),
		) &&
		["input", "output", "cacheRead", "cacheWrite"].every(
			(key) =>
				typeof tier[key] === "number" &&
				Number.isFinite(tier[key]) &&
				tier[key] >= 0 &&
				tier[key] <= 1_000_000,
		) &&
		Number.isSafeInteger(tier.inputTokensAbove) &&
		(tier.inputTokensAbove as number) > 0
	);
}

function isProviderModelCost(value: unknown): value is ProviderModelCost {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const cost = value as Record<string, unknown>;
	return (
		Object.keys(cost).every((key) =>
			["input", "output", "cacheRead", "cacheWrite", "tiers"].includes(key),
		) &&
		["input", "output", "cacheRead", "cacheWrite"].every(
			(key) =>
				typeof cost[key] === "number" &&
				Number.isFinite(cost[key]) &&
				cost[key] >= 0 &&
				cost[key] <= 1_000_000,
		) &&
		(cost.tiers === undefined ||
			(Array.isArray(cost.tiers) &&
				cost.tiers.length <= 32 &&
				cost.tiers.every(isProviderModelCostTier)))
	);
}

function isExtraParamPrimitive(value: unknown): value is ExtraParamPrimitive {
	return (
		value === null ||
		typeof value === "string" ||
		(typeof value === "number" && Number.isFinite(value)) ||
		typeof value === "boolean"
	);
}

function isModelExtraParamPricingRule(value: unknown): value is ModelExtraParamPricingRule {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const rule = value as Record<string, unknown>;
	return (
		Object.keys(rule).every((key) => key === "value" || key === "operator") &&
		typeof rule.value === "number" &&
		Number.isFinite(rule.value) &&
		rule.value >= 0 &&
		rule.value <= 1_000 &&
		(rule.operator === "multiply" || rule.operator === "add")
	);
}

function isModelExtraParamOption(value: unknown): value is ModelExtraParamOption {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const option = value as Record<string, unknown>;
	const keys = Object.keys(option);
	if (!keys.every((key) => key === "label" || key === "value" || key === "pricing")) return false;
	if (
		typeof option.label !== "string" ||
		option.label.length === 0 ||
		option.label.length > 160 ||
		option.label.includes("\0")
	)
		return false;
	if (!isExtraParamPrimitive(option.value)) return false;
	if (option.pricing !== undefined) {
		if (
			typeof option.pricing !== "object" ||
			option.pricing === null ||
			Array.isArray(option.pricing)
		)
			return false;
		const entries = Object.entries(option.pricing);
		if (entries.length > 16) return false;
		for (const [scope, rule] of entries) {
			if (scope.length === 0 || scope.length > 32 || !isModelExtraParamPricingRule(rule))
				return false;
		}
	}
	return true;
}

function isModelExtraParam(value: unknown): value is ModelExtraParam {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const param = value as Record<string, unknown>;
	const keys = Object.keys(param);
	if (
		!keys.every((key) => ["name", "type", "values", "default", "options"].includes(key)) ||
		typeof param.name !== "string" ||
		param.name.trim() !== param.name ||
		param.name.length === 0 ||
		param.name.length > 128 ||
		param.name.includes("\0") ||
		typeof param.type !== "string" ||
		param.type.length === 0 ||
		param.type.length > 64 ||
		param.type.includes("\0")
	) {
		return false;
	}
	if (
		param.values !== undefined &&
		(!Array.isArray(param.values) ||
			param.values.length > 64 ||
			!param.values.every(isExtraParamPrimitive))
	) {
		return false;
	}
	if (param.default !== undefined && !isExtraParamPrimitive(param.default)) return false;
	if (
		param.options !== undefined &&
		(!Array.isArray(param.options) ||
			param.options.length > 64 ||
			!param.options.every(isModelExtraParamOption))
	) {
		return false;
	}
	return true;
}

export function isModelExtraParams(value: unknown): value is ModelExtraParam[] {
	if (!Array.isArray(value) || value.length > 32) return false;
	const names = new Set<string>();
	for (const entry of value) {
		if (!isModelExtraParam(entry) || names.has(entry.name)) return false;
		names.add(entry.name);
	}
	return true;
}

export function isModelExtraParamValues(value: unknown): value is ModelExtraParamValues {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const entries = Object.entries(value);
	if (entries.length > 32) return false;
	return entries.every(
		([key, entryValue]) =>
			key.length > 0 &&
			key.length <= 128 &&
			!key.includes("\0") &&
			isExtraParamPrimitive(entryValue),
	);
}

function isProviderModelDefinition(value: unknown): value is ProviderModelDefinition {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const model = value as Record<string, unknown>;
	const keys = Object.keys(model);
	const validInput =
		model.input === undefined ||
		(Array.isArray(model.input) &&
			model.input.length > 0 &&
			model.input.length <= 2 &&
			model.input.every((item) => item === "text" || item === "image") &&
			new Set(model.input).size === model.input.length);
	return (
		keys.every((key) =>
			[
				"id",
				"name",
				"reasoning",
				"input",
				"contextWindow",
				"maxTokens",
				"cost",
				"extra_params",
			].includes(key),
		) &&
		typeof model.id === "string" &&
		model.id.trim() === model.id &&
		!model.id.includes("\0") &&
		model.id.length > 0 &&
		model.id.length <= 256 &&
		(model.name === undefined ||
			(typeof model.name === "string" &&
				model.name.trim() === model.name &&
				!model.name.includes("\0") &&
				model.name.length > 0 &&
				model.name.length <= 160)) &&
		(model.reasoning === undefined || typeof model.reasoning === "boolean") &&
		validInput &&
		(model.contextWindow === undefined ||
			(Number.isSafeInteger(model.contextWindow) &&
				(model.contextWindow as number) > 0 &&
				(model.contextWindow as number) <= 10_000_000)) &&
		(model.maxTokens === undefined ||
			(Number.isSafeInteger(model.maxTokens) &&
				(model.maxTokens as number) > 0 &&
				(model.maxTokens as number) <= 10_000_000)) &&
		(model.cost === undefined || isProviderModelCost(model.cost)) &&
		(model.extra_params === undefined || isModelExtraParams(model.extra_params))
	);
}

export function isProviderModelDefinitions(value: unknown): value is ProviderModelDefinition[] {
	if (!Array.isArray(value) || value.length > PROVIDER_MODEL_DEFINITIONS_LIMIT) return false;
	const ids = new Set<string>();
	for (const model of value) {
		if (!isProviderModelDefinition(model) || ids.has(model.id)) return false;
		ids.add(model.id);
	}
	return true;
}

export interface ProviderStatus {
	id: string;
	name: string;
	configured: boolean;
	kind?: ProviderAuthKind;
	detail?: string;
	canEditModelsJson?: boolean;
	canOAuth?: boolean;
	canApiKey?: boolean;
	canLogout?: boolean;
}

export type DetectedAccountSource =
	"claude-code" | "codex" | "github-copilot" | "copilot-cli" | "kimi-cli" | "grok-build";

export interface DetectedAccount {
	providerId: string;
	source: DetectedAccountSource;
	plan?: string;
}

export interface JbcentralInstall {
	platform: string;
	shell: "bash" | "powershell";
	command: string;
}

export type JbcentralAction = "connect" | "disconnect" | "start-proxy" | "update";

export type JbcentralProbeFailureReason =
	"launch-failed" | "timed-out" | "output-too-large" | "nonzero-exit";

export type JbcentralActionFailureReason =
	| "not-installed"
	| "unsupported-version"
	| "version-probe-failed"
	| "central-action-failed"
	| "artifact-missing"
	| "artifact-present"
	| "candidate-failed";

export type JbcentralStatus =
	| { state: "absent" }
	| { state: "outdated"; version: string }
	| { state: "supported"; version: string; signedOut: boolean }
	| {
			state: "configured";
			version: string;
			signedOut: boolean;
			proxyStopped: boolean;
	  }
	| { state: "malformed-version" }
	| { state: "probe-failed"; reason: JbcentralProbeFailureReason }
	| { state: "configuring"; action?: JbcentralAction }
	| {
			state: "load-failed";
			configured: boolean;
			action?: JbcentralAction;
			reason: "candidate-failed";
	  };

export function isJbcentralConnected(status: JbcentralStatus): boolean {
	return status.state === "configured" && !status.signedOut && !status.proxyStopped;
}

export const ANTIGRAVITY_PROVIDER_ID = "antigravity";
export const ANTIGRAVITY_PACKAGE_SOURCE = "npm:pi-antigravity";

export interface AntigravityProviderStatus {
	cliInstalled: boolean;
	cliPath?: string;
	cliVersion?: string;
	authenticated: boolean;
	accountEmail?: string;
	accountPlan?: string;
	packageInstalled: boolean;
	packageEnabled: boolean;
	packageVersion?: string;
	providerLoaded: boolean;
	modelCount: number;
	canOAuth: boolean;
}

export interface AntigravityProviderActionResult {
	ok: boolean;
	status: AntigravityProviderStatus;
	error?: string;
}

export const OPENCODE_CLI_PROVIDER_ID = "opencode-cli";
export const OPENCODE_PACKAGE_SOURCE = "npm:opencode-pi";

export interface OpencodeProviderStatus {
	cliInstalled: boolean;
	cliPath?: string;
	cliVersion?: string;
	/** Number of stored provider credentials reported by `opencode auth list` (free models work without login). */
	authEntryCount: number;
	/** Available models discovered directly from `opencode models`, when probed. */
	cliModelCount: number;
	packageInstalled: boolean;
	packageEnabled: boolean;
	packageVersion?: string;
	providerLoaded: boolean;
	modelCount: number;
}

export interface OpencodeProviderActionResult {
	ok: boolean;
	status: OpencodeProviderStatus;
	error?: string;
}

/** A pi `warnings.*` setting the host surfaces; `anthropicExtraUsage` warns that Claude subscription auth bills per token. */
export type ProviderWarning = "anthropicExtraUsage";

export interface ProviderStatusReport {
	providers: ProviderStatus[];
	jbcentral: JbcentralStatus;
	jbcentralInstall: JbcentralInstall;
	/** Antigravity Pi-provider (`npm:pi-antigravity`) status; absent from hosts older than v163. */
	antigravity?: AntigravityProviderStatus;
	/** OpenCode Pi-provider (`npm:opencode-pi`) status; absent from hosts older than v164. */
	opencode?: OpencodeProviderStatus;
	/** pi's global `warnings.*` switches (default on); absent from hosts older than v99. */
	warnings?: Record<ProviderWarning, boolean>;
}

export type JbcentralActionResult =
	{ outcome: "applied" } | { outcome: "failed"; reason: JbcentralActionFailureReason };

export type JbcentralConnectResult = JbcentralActionResult;

export type JbcentralLoginResult =
	| { outcome: "launched" }
	| {
			outcome: "failed";
			reason: "not-installed" | "unsupported-version" | "version-probe-failed" | "launch-failed";
	  };

export type JbcentralQuotaSnapshot =
	| { state: "hidden" }
	| { state: "available"; remaining: number; total: number; observedAt: number }
	| { state: "stale"; remaining: number; total: number; observedAt: number }
	| { state: "unavailable" };

export type LoginFrame =
	| { kind: "authUrl"; url: string; instructions?: string }
	| { kind: "deviceCode"; userCode: string; verificationUri: string; expiresInSeconds?: number }
	| { kind: "select"; message: string; options: { id: string; label: string }[] }
	| {
			kind: "prompt";
			message: string;
			placeholder?: string;
			allowEmpty?: boolean;
			secret?: boolean;
	  }
	| { kind: "progress"; message: string }
	| { kind: "success" }
	| { kind: "error"; message: string };

/** The server an MCP sign-in is for and the workspace it started in; none when no workspace was open. */
export interface McpLoginTarget {
	kind: "mcp";
	workspaceId?: string;
	serverName: string;
}

export interface LoginPush {
	loginId: string;
	providerId: string;
	frame: LoginFrame;
	/** Present for MCP server sign-ins; such pushes reach only the connection that started the login. */
	target?: McpLoginTarget;
}

export interface LoginReply {
	loginId: string;
	value: string;
}

export interface GithubAuthStatus {
	connected: boolean;
	login?: string;
	scopes?: string[];
	/** gh couldn't confirm its github.com account (e.g. no network): not a sign-out. */
	unverified?: true;
}

export interface HostEnvironmentVar {
	name: string;
	value: string;
}

export interface HostEnvironment {
	agentDir?: string;
	vars: HostEnvironmentVar[];
}

export type HostEnvironmentIssue =
	| { field: "agentDir"; code: "notAbsolute" | "notFound" | "notDirectory" }
	| { field: "var"; index: number; code: "invalidName" | "reserved" | "duplicate" };

export interface HostEnvironmentStatus {
	stored: HostEnvironment;
	restartRequired: boolean;
	launchOverridden: string[];
	effectiveAgentDir: string;
}

export type HostEnvironmentUpdateResult =
	{ ok: true; status: HostEnvironmentStatus } | { ok: false; issues: HostEnvironmentIssue[] };

export type ThemeId = string;

export const THEME_MODES = ["fixed", "system"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export interface SystemThemePair {
	light: ThemeId;
	dark: ThemeId;
}

export interface ThemePreference {
	theme: ThemeId;
	themeMode: ThemeMode;
	systemThemePair?: SystemThemePair;
}

export function isThemeMode(value: unknown): value is ThemeMode {
	return THEME_MODES.some((mode) => mode === value);
}

export function isSystemThemePair(value: unknown): value is SystemThemePair {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		typeof Reflect.get(value, "light") === "string" &&
		typeof Reflect.get(value, "dark") === "string"
	);
}

export const FONT_ROLES = ["interface", "code"] as const;
export type FontRole = (typeof FONT_ROLES)[number];

/** A bundled face named by the role it ships for, or a family name the client resolves. */
export type FontFamilyRef = { builtin: FontRole } | { name: string };

/** One role's font: `family: null` is the role's bundled default; fallbacks draw what it lacks. */
export interface FontChoice {
	family: FontFamilyRef | null;
	fallbacks: FontFamilyRef[];
}

export const FONT_FAMILY_NAME_MAX_LENGTH = 128;
export const FONT_FALLBACKS_MAX = 8;
/** `editorDelta`: the editor and diffs render this many px below the code size. */
export const CODE_FONT_SIZE = { min: 10, max: 24, default: 13, editorDelta: 2 } as const;
export const TERMINAL_FONT_SIZE = { min: 10, max: 24 } as const;
export const FONT_WEIGHT_OFFSET = { min: -70, max: 130, step: 10, default: 0 } as const;

const FONT_NAME_DELIMITERS = /["\\;{}]/;

export function hasControlCharacter(text: string): boolean {
	return [...text].some((char) => {
		const code = char.codePointAt(0) ?? 0;
		return code < 0x20 || code === 0x7f;
	});
}

export function isFontFamilyName(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length > 0 &&
		value.length <= FONT_FAMILY_NAME_MAX_LENGTH &&
		value.trim() === value &&
		!FONT_NAME_DELIMITERS.test(value) &&
		!hasControlCharacter(value)
	);
}

export function isFontRole(value: unknown): value is FontRole {
	return FONT_ROLES.some((role) => role === value);
}

export function isFontFamilyRef(value: unknown): value is FontFamilyRef {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const keys = Object.keys(value);
	if (keys.length !== 1) return false;
	if (keys[0] === "builtin") return isFontRole(Reflect.get(value, "builtin"));
	return keys[0] === "name" && isFontFamilyName(Reflect.get(value, "name"));
}

export function fontFamilyRefKey(ref: FontFamilyRef): string {
	return "builtin" in ref ? `builtin:${ref.builtin}` : `name:${ref.name}`;
}

export function isFontChoice(value: unknown): value is FontChoice {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const family = Reflect.get(value, "family");
	const fallbacks = Reflect.get(value, "fallbacks");
	return (
		(family === null || isFontFamilyRef(family)) &&
		Array.isArray(fallbacks) &&
		fallbacks.length <= FONT_FALLBACKS_MAX &&
		fallbacks.every(isFontFamilyRef) &&
		new Set(fallbacks.map(fontFamilyRefKey)).size === fallbacks.length
	);
}

export function isCodeFontSize(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= CODE_FONT_SIZE.min &&
		value <= CODE_FONT_SIZE.max
	);
}

export function isTerminalFontSize(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= TERMINAL_FONT_SIZE.min &&
		value <= TERMINAL_FONT_SIZE.max
	);
}

export function isFontWeightOffset(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= FONT_WEIGHT_OFFSET.min &&
		value <= FONT_WEIGHT_OFFSET.max &&
		value % FONT_WEIGHT_OFFSET.step === 0
	);
}

export type LayoutToolId =
	| "projects"
	| "specs"
	| "files"
	| "review"
	| "plan"
	| "emulator"
	| "browser"
	| "requests"
	| "memory"
	| "git"
	| "debug"
	| "artifacts"
	| "context"
	| "resources"
	| "sandboxTerminal"
	| "runs"
	| "ssh"
	| "database"
	| "reports"
	| "presentations";

export const LAYOUT_TOOL_IDS: readonly LayoutToolId[] = [
	"projects",
	"specs",
	"files",
	"review",
	"plan",
	"emulator",
	"browser",
	"requests",
	"memory",
	"git",
	"debug",
	"artifacts",
	"context",
	"resources",
	"sandboxTerminal",
	"runs",
	"ssh",
	"database",
	"reports",
	"presentations",
];

export type AndroidEmulatorState = "stopped" | "starting" | "running" | "stopping";

export type AndroidPerformanceMode = "eco" | "balanced" | "performance";

export type AndroidDisplayMode = "embedded" | "native";

export interface AndroidEmulatorStatus {
	available: boolean;
	issue?: "sdk-not-found" | "adb-not-found" | "emulator-not-found";
	state: AndroidEmulatorState;
	avdName?: string;
	serial?: string;
	performanceMode?: AndroidPerformanceMode;
	displayMode?: AndroidDisplayMode;
	idleTtlMs: number;
	idleRemainingMs?: number;
	lastActivityAt?: number;
	/** Current CPU usage of the owned emulator process, when the host can measure it. */
	cpuPercent?: number;
	/** Resident memory of the owned emulator process in bytes, when the host can measure it. */
	memoryBytes?: number;
	/** Present while the host is recording the emulator display. */
	recording?: AndroidEmulatorRecordingStatus;
}

export interface AndroidEmulatorRecordingStatus {
	startedAt: number;
	durationMs: number;
}

export interface AndroidEmulatorDetails {
	manufacturer?: string;
	model?: string;
	androidVersion?: string;
	apiLevel?: string;
	resolution?: string;
	densityDpi?: string;
}

export interface AndroidEmulatorScreenshot {
	mimeType: "image/png";
	data: string;
	width: number;
	height: number;
}

export interface AndroidEmulatorLogs {
	text: string;
	truncated: boolean;
}

export interface AndroidEmulatorPreferences {
	avdName?: string;
	performanceMode?: AndroidPerformanceMode;
	displayMode?: AndroidDisplayMode;
	reversePort?: string;
	idleTtlMinutes?: number;
}

export type LayoutBottomAlignment = "center" | "center-left" | "center-right" | "full";

export interface LayoutPresetCenterGroup {
	kind: "group";
	id: string;
}
export interface LayoutPresetCenterSplit {
	kind: "split";
	id: string;
	direction: "horizontal" | "vertical";
	weights: [number, number];
	children: [LayoutPresetCenterNode, LayoutPresetCenterNode];
}
export type LayoutPresetCenterNode = LayoutPresetCenterGroup | LayoutPresetCenterSplit;

export interface LayoutPresetSideGroup {
	id: string;
	weight: number;
	folded: boolean;
	tools: LayoutToolId[];
}
export interface LayoutPresetSideRegion {
	visible: boolean;
	width: number;
	groups: LayoutPresetSideGroup[];
}

export interface LayoutPresetBottomGroup {
	id: string;
	weight: number;
	folded: boolean;
	tools: LayoutToolId[];
}

export interface LayoutPresetBottomRegion {
	visible: boolean;
	height: number;
	alignment: LayoutBottomAlignment;
	groups: LayoutPresetBottomGroup[];
}

export interface LayoutPreset {
	id: string;
	name: string;
	center: LayoutPresetCenterNode;
	left: LayoutPresetSideRegion;
	right: LayoutPresetSideRegion;
	bottom: LayoutPresetBottomRegion;
}

export const COMPOSER_GROWTH_LIMITS = ["compact", "roomy", "half-chat"] as const;
export type ComposerGrowthLimit = (typeof COMPOSER_GROWTH_LIMITS)[number];

export function isComposerGrowthLimit(value: unknown): value is ComposerGrowthLimit {
	return COMPOSER_GROWTH_LIMITS.some((limit) => limit === value);
}

export const QUESTION_PANEL_HEIGHT_PERCENT = { min: 40, max: 100, default: 70 } as const;

export function isQuestionPanelHeight(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= QUESTION_PANEL_HEIGHT_PERCENT.min &&
		value <= QUESTION_PANEL_HEIGHT_PERCENT.max
	);
}

export type LineWidthKind = "chat" | "file";

export const LINE_WIDTH_COLUMNS = {
	min: 40,
	max: 240,
	default: { chat: 80, file: 120 } satisfies Record<LineWidthKind, number>,
} as const;

export function isLineWidth(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= LINE_WIDTH_COLUMNS.min &&
		value <= LINE_WIDTH_COLUMNS.max
	);
}

export interface SubagentCatalogEntry {
	name: string;
	description: string;
	source: "builtin" | "personal" | "project";
	model?: string;
	thinking?: ThinkingLevel;
}

export interface AppConfig extends ThemePreference {
	analyticsEnabled: boolean;
	analyticsConsentConfirmed: boolean;
	/** When true, the client may raise out-of-app attention notifications (still gated by browser permission). */
	notificationsEnabled: boolean;
	terminalReplayKb: number;
	composerGrowthLimit: ComposerGrowthLimit;
	/** The chat's docked question panel caps at this percent of the chat height. */
	questionPanelHeight: number;
	chatLineWidth: number;
	fileLineWidth: number;
	chatLineWidthBounded: boolean;
	fileLineWidthBounded: boolean;
	/** When false, no text field shows the dictation mic and the chord does nothing. */
	voiceInputEnabled: boolean;
	customLayoutPresets: LayoutPreset[];
	/** The model new chats start with; unset uses the first available model. */
	defaultModel?: WireModel;
	/** New-chat effort; unset defaults to medium. */
	defaultEffort?: ThinkingLevel;
	/** Optional default ACP client/model/effort override when using ACP instead of a provider model. */
	defaultAcp?: AcpModelSelection;
	/** The model the plan reviewer runs on; unset uses the host's new-chat model default. */
	reviewModel?: WireModel;
	/** Reviewer thinking level; unset uses the host's new-chat effort default, never the worker's inherited effort. */
	reviewEffort?: ThinkingLevel;
	/** Models the user starred in the picker, in display order; identity is `{provider, id}`. */
	favoriteModels: WireModel[];
	/** Models most recently chosen for a chat, newest first; host-maintained, never client-written. */
	recentModels: WireModel[];
	/** When false, a `request_changes` verdict records findings and waits — no automated fix cycle. */
	reviewAutoFix: boolean;
	/** How many automatic fix rounds (findings sent → fix re-reviewed) one step gets while `reviewAutoFix` is on. */
	reviewAutoFixRounds: number;
	/** When false, the worker's in-session `request_review` tool is withheld; the Review button still works. */
	agentReviewEnabled: boolean;
	subagentsEnabled: boolean;
	/** How many subagents one chat may run at once; more spawns queue FIFO. */
	subagentMaxConcurrent: number;
	jbcentralQuotaEnabled: boolean;
	jbcentralQuotaRefreshSeconds: number;
	/** Which shell new workspace terminals start on Windows; ignored on other platforms. */
	terminalWindowsShell: TerminalWindowsShell;
	/** Idle days after which a quiet workspace settles onto its project's shelf; `null` = never. */
	settleIdleDays: number | null;
	/** Absolute host folder new managed worktrees go into as `<root>/<project slug>/<branch>`; unset is `<dataDir>/worktrees`. */
	worktreeDirectory?: string;
	/** Days a workspace stays settled before the app suggests removing it; `null` = never suggest. */
	settledRemovalDays: number | null;
	/** Host folder new projects and clones go into by default; `~` is the host user's home. */
	projectsFolder: string;
	/** The first agent clone told the user about the projects folder; host-maintained, never client-written. */
	projectsFolderNoticeShown: boolean;
	/** Agent definition names switched off globally; unknown names are retained. */
	disabledSubagents: string[];
	disabledExtensions: string[];
	/** User-owned ACP launchers; ACP sessions remain separate from Pi sessions. */
	acpClients: AcpClientConfig[];
	/** How long an ACP adapter may take to initialize and open a session. */
	acpStartTimeoutMs: number;
	/** Values of settings bundled extensions declare, by extension name then setting key. */
	extensionSettings: ExtensionSettingValues;
	/** Load skills from other agents' user directories and Claude plugins in projects that do not decide for themselves. */
	otherAgentSkills: boolean;
	/** v141: offer to save a prompt the user keeps repeating as a skill, template or rule. */
	repeatHints: boolean;
	/** pi package identities (`PiPackageSummary.identity`) switched off host-wide; pi has no such setting. */
	disabledPackages: string[];
	/** UI language: `"system"` (follow the browser) or a BCP-47 tag; an unavailable tag renders English. */
	locale: string;
	/** The user finished or skipped the cold-start onboarding wizard. */
	onboardingDismissed: boolean;
	/** All UI, chat and documents; the brand face is not user-changeable. */
	interfaceFont: FontChoice;
	/** The editor, diffs, code blocks and the terminal. */
	codeFont: FontChoice;
	/** Code blocks, and the terminal unless it has its own size, in px; the editor and diffs render 2 px smaller. */
	codeFontSize: number;
	/** v143: the terminal's own size in px; `null` follows `codeFontSize`. */
	terminalFontSize: number | null;
	/** Ligatures in the editor, diffs and code in chat and documents; the terminal never draws them. */
	codeLigatures: boolean;
	/** Shifts every text weight but the brand face's together. */
	fontWeightOffset: number;
	/** The user's chords by command id, replacing its defaults; `[]` unbinds it, an absent id keeps them. */
	keybindings: KeybindingOverrides;
	/** v133: the pull-request completion's last filter, by project id. */
	pullRequestFilters: Record<string, PullRequestFilter>;
}

export type ExtensionSettingValues = Record<string, Record<string, boolean>>;

export interface ExtensionSettingDescriptor {
	key: string;
	default: boolean;
	title?: string;
	description?: string;
}

/** Absent from a host below `INSTALLED_EXTENSIONS_PROTOCOL_VERSION`, where every entry is built in. */
export type ExtensionKind = "builtin" | "installed";

export type InstalledExtensionState = "loaded" | "failed" | "incompatible";

export interface ExtensionWebHalf {
	url: string;
	styles?: string;
	shadowed?: string[];
}

export interface AcpModelSelection {
	clientId: string;
	clientName?: string;
	model?: {
		configId: string;
		value: string;
		label?: string;
	};
	effort?: {
		configId: string;
		value: string;
		label?: string;
	};
}

export interface AcpClientConfig {
	id: string;
	name: string;
	command: string;
	args: string[];
	enabled: boolean;
}

export const ACP_CLIENTS_LIMIT = 32;

/** Bounds for the host-wide ACP process/session start budget. */
export const ACP_START_TIMEOUT_MIN_MS = 1_000;
export const ACP_START_TIMEOUT_MAX_MS = 10 * 60 * 1000;
export const DEFAULT_ACP_START_TIMEOUT_MS = 120_000;

export function isAcpStartTimeoutMs(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= ACP_START_TIMEOUT_MIN_MS &&
		value <= ACP_START_TIMEOUT_MAX_MS
	);
}

export const DEFAULT_ACP_CLIENTS: AcpClientConfig[] = [
	{
		id: "droid",
		name: "Droid",
		command: "droid",
		args: ["exec", "--output-format", "acp"],
		enabled: true,
	},
	{
		id: "antigravity",
		name: "Antigravity",
		command: "agy",
		args: ["acp"],
		enabled: true,
	},
	{
		id: "opencode",
		name: "OpenCode",
		command: "opencode",
		args: ["acp"],
		enabled: false,
	},
	{
		id: "claude",
		name: "Claude Agent",
		command: "claude-agent-acp",
		args: [],
		enabled: false,
	},
];

export function isAcpClientConfig(value: unknown): value is AcpClientConfig {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	const keys = Object.keys(record);
	return (
		keys.every((key) => ["id", "name", "command", "args", "enabled"].includes(key)) &&
		typeof record.id === "string" &&
		/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(record.id) &&
		typeof record.name === "string" &&
		record.name.trim().length > 0 &&
		record.name.length <= 80 &&
		typeof record.command === "string" &&
		record.command.trim() === record.command &&
		record.command.length > 0 &&
		record.command.length <= 256 &&
		!record.command.includes("\0") &&
		Array.isArray(record.args) &&
		record.args.length <= 64 &&
		record.args.every(
			(arg) => typeof arg === "string" && arg.length <= 2048 && !arg.includes("\0"),
		) &&
		typeof record.enabled === "boolean"
	);
}

export function isAcpClientCatalog(value: unknown): value is AcpClientConfig[] {
	if (!Array.isArray(value) || value.length > ACP_CLIENTS_LIMIT) return false;
	let totalArgumentCharacters = 0;
	const ids = new Set<string>();
	for (const client of value) {
		if (!isAcpClientConfig(client) || ids.has(client.id)) return false;
		ids.add(client.id);
		totalArgumentCharacters += client.args.reduce((total, arg) => total + arg.length, 0);
		if (totalArgumentCharacters > 32_768) return false;
	}
	return true;
}

export type AcpSessionState = "idle" | "running" | "needs-input" | "failed" | "interrupted";

export interface AcpSessionSummary {
	id: string;
	workspaceId: string;
	clientId: string;
	clientName: string;
	title: string;
	state: AcpSessionState;
	resumable: boolean;
	createdAt: number;
	updatedAt: number;
}

export interface AcpTranscriptEntry {
	id: string;
	role: "user" | "assistant" | "thought" | "notice";
	text: string;
	images?: Array<{ mimeType: string; data: string }>;
	createdAt: number;
}

export interface AcpToolCallSummary {
	id: string;
	title: string;
	kind: string;
	status: "pending" | "in-progress" | "completed" | "failed";
	afterMessageId?: string;
	toolName?: string;
	suggestions?: string[];
}

export interface AcpPermissionOption {
	optionId: string;
	name: string;
	kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

export interface AcpPermissionRequest {
	requestId: string;
	toolCallId: string;
	title: string;
	options: AcpPermissionOption[];
}

export type AcpInteractionValue = string | number | boolean | string[];

export interface AcpInteractionOption {
	value: string;
	label: string;
}

export type AcpInteractionField =
	| {
			type: "text";
			name: string;
			label: string;
			description?: string;
			required?: boolean;
			default?: string;
	  }
	| {
			type: "number" | "integer";
			name: string;
			label: string;
			description?: string;
			required?: boolean;
			minimum?: number;
			maximum?: number;
			default?: number;
	  }
	| {
			type: "boolean";
			name: string;
			label: string;
			description?: string;
			required?: boolean;
			default?: boolean;
	  }
	| {
			type: "select";
			name: string;
			label: string;
			description?: string;
			required?: boolean;
			options: AcpInteractionOption[];
			default?: string;
	  }
	| {
			type: "multiselect";
			name: string;
			label: string;
			description?: string;
			required?: boolean;
			options: AcpInteractionOption[];
			default?: string[];
	  };

export type AcpInteractionRequest = (
	| { kind: "select"; title: string; options: string[] }
	| { kind: "confirm"; title: string; message: string }
	| { kind: "input"; title: string; placeholder?: string }
	| { kind: "editor"; title: string; prefill?: string }
	| { kind: "form"; title: string; fields: AcpInteractionField[] }
) & {
	requestId: string;
	toolCallId?: string;
};

export interface AcpInteractionReply {
	requestId: string;
	action: "submit" | "cancel";
	values?: Record<string, AcpInteractionValue>;
}

export interface AcpPlanEntry {
	content: string;
	status: "pending" | "in_progress" | "completed";
	priority: "high" | "medium" | "low";
}

export interface AcpUsage {
	used: number;
	size: number;
	cost?: { amount: number; currency: string } | null;
}

export interface AcpConfigOption {
	id: string;
	name: string;
	description?: string;
	category?: string;
	currentValue: string;
	options: Array<{ value: string; name: string }>;
}

export interface AcpAvailableCommand {
	name: string;
	description: string;
	inputHint?: string;
}

export interface AcpSessionSnapshot {
	summary: AcpSessionSummary;
	messages: AcpTranscriptEntry[];
	toolCalls: AcpToolCallSummary[];
	plan: AcpPlanEntry[];
	modes: Array<{ id: string; name: string }>;
	currentMode: string | null;
	configOptions: AcpConfigOption[];
	availableCommands: AcpAvailableCommand[];
	usage: AcpUsage | null;
	permission: AcpPermissionRequest | null;
	interaction: AcpInteractionRequest | null;
}

export interface AcpAuthMethodSummary {
	id: string;
	name: string;
	description?: string;
	type: "agent" | "terminal";
}

export type AcpAuthTerminalEvent =
	{ type: "data"; id: string; data: string } | { type: "exit"; id: string; success: boolean };

export type AcpAuthStatusEvent =
	| { type: "status"; clientId: string; step: "connecting" | "waiting-browser" | "verifying" }
	| { type: "url"; clientId: string; url: string; code?: string };

export type AcpSessionEvent =
	| { type: "created"; session: AcpSessionSummary }
	| { type: "deleted"; sessionId: string }
	| { type: "message"; sessionId: string; entry: AcpTranscriptEntry }
	| { type: "messageDelta"; sessionId: string; role: "assistant" | "thought"; delta: string }
	| {
			type: "image";
			sessionId: string;
			role: "assistant" | "thought";
			image: { mimeType: string; data: string };
	  }
	| { type: "toolCall"; sessionId: string; toolCall: AcpToolCallSummary }
	| { type: "permission"; sessionId: string; permission: AcpPermissionRequest | null }
	| {
			type: "interaction";
			sessionId: string;
			interaction: AcpInteractionRequest | null;
	  }
	| { type: "plan"; sessionId: string; entries: AcpPlanEntry[] }
	| { type: "mode"; sessionId: string; mode: string }
	| { type: "configOption"; sessionId: string; option: AcpConfigOption }
	| { type: "configOptions"; sessionId: string; options: AcpConfigOption[] }
	| { type: "availableCommands"; sessionId: string; commands: AcpAvailableCommand[] }
	| { type: "usage"; sessionId: string; usage: AcpUsage }
	| { type: "state"; sessionId: string; state: AcpSessionState }
	| { type: "title"; sessionId: string; title: string }
	| { type: "error"; sessionId: string; message: string };

export interface AcpAccountQuota {
	label: string;
	window: string;
	remaining: string;
	resetsAt?: string;
}

export interface AcpClientCheckResult {
	available: boolean;
	issue?: "executable" | "handshake" | "protocol" | "timeout";
	authMethods?: AcpAuthMethodSummary[];
	canLogout?: boolean;
	authenticated?: boolean;
	accountLabel?: string;
	accountPlan?: string;
	accountQuotas?: AcpAccountQuota[];
	mcpHttpSupported?: boolean;
	agentTitle?: string;
	agentVersion?: string;
}

export type AcpPlatformTarget =
	| "darwin-aarch64"
	| "darwin-x86_64"
	| "linux-aarch64"
	| "linux-x86_64"
	| "windows-aarch64"
	| "windows-x86_64";

export type AcpDistributionKind = "binary" | "npx" | "uvx";

export interface AcpHostEnvironment {
	os: "macos" | "linux" | "windows";
	arch: "arm64" | "x64";
	target: AcpPlatformTarget | null;
	hasNpm: boolean;
	hasNpx: boolean;
	hasBunx: boolean;
	hasUvx: boolean;
	claudeCliInstalled: boolean;
	claudeCliAuthenticated: boolean;
	claudeCliPlan?: string;
}

export interface AcpClientDetection {
	installed: boolean;
	managed: boolean;
}

export interface AcpStoreEntry {
	id: string;
	clientId: string;
	name: string;
	version: string;
	description: string;
	authors: string[];
	license?: string;
	repository?: string;
	website?: string;
	availableMethods: AcpDistributionKind[];
	preferredMethod: AcpDistributionKind | null;
	supportedTargets: string[];
	command: string;
	args: string[];
	installed: boolean;
	managed: boolean;
	installSource: "managed" | "path" | null;
	configured: boolean;
	enabled: boolean;
	featured: boolean;
	requiresClaudeCli?: boolean;
}

export interface AcpStoreCatalog {
	source: "registry" | "fallback";
	registryUrl: string;
	host: AcpHostEnvironment;
	detectedClients: Record<string, AcpClientDetection>;
	agents: AcpStoreEntry[];
}

export interface AcpStoreInstallResult {
	client: AcpClientConfig;
	catalog: AcpStoreCatalog;
}

export interface ExtensionCatalogEntry {
	name: string;
	title: string;
	description?: string;
	enabled: boolean;
	tools: string[];
	/** Whether the descriptor composes parent factories (`extensions` or `sessionExtensions`); absent before `EXTENSION_QUERY_PROTOCOL_VERSION`. */
	hasParentExtensions?: boolean;
	hasChildExtensions: boolean;
	/** Absent before `EXTENSION_SETTINGS_PROTOCOL_VERSION`. */
	settings?: ExtensionSettingDescriptor[];
	/** The server half's payload version for its `extension.query` methods; absent when undeclared or before `EXTENSION_QUERY_PROTOCOL_VERSION`. */
	apiVersion?: number;
	kind?: ExtensionKind;
	source?: string;
	version?: string;
	state?: InstalledExtensionState;
	error?: string;
	web?: ExtensionWebHalf;
	/** Installed only, from `EXTENSION_BROWSE_PROTOCOL_VERSION`: the manifest's `api`, when it was read. */
	api?: string;
}

export interface ExtensionQueryParams {
	/** An `ExtensionCatalogEntry.name`. */
	extension: string;
	/** A query method that entry's server half declares. */
	method: string;
	/** The extension's own payload, validated by the extension. */
	params?: unknown;
}

export type ExtensionHalf = "server" | "web";

export interface ExtensionListing {
	name: string;
	version: string;
	title?: string;
	description: string;
	author?: string;
	api: string;
	halves: ExtensionHalf[];
	install: string;
	npm: string;
	repository?: string;
	publishedAt: string;
}

export interface ExtensionBrowseEntry extends ExtensionListing {
	installed: boolean;
}

export interface ExtensionBrowseResult {
	generatedAt: string;
	extensions: ExtensionBrowseEntry[];
}

export interface PackageInstallResult extends PiPackageSummary {
	installed?: "package" | "extension";
	extension?: ExtensionCatalogEntry;
}

/** How many recently chosen models the host remembers. */
export const RECENT_MODELS_LIMIT = 5;

export const OTHER_AGENT_SKILL_GROUPS: readonly string[] = ["personal", "@plugins"];

/** Bounds of the host's per-request skill listing budget; a larger catalog is listed in part. */
export const SKILL_LISTING_MIN_TOKENS = 4_000;
export const SKILL_LISTING_MAX_TOKENS = 8_000;

export function isSkillGroupEnabled(
	project: { disabledGroups?: readonly string[]; enabledGroups?: readonly string[] } | undefined,
	group: string,
	otherAgentSkills: boolean,
): boolean {
	if (project?.enabledGroups?.includes(group)) return true;
	if (project?.disabledGroups?.includes(group)) return false;
	return otherAgentSkills || !OTHER_AGENT_SKILL_GROUPS.includes(group);
}

/** The `settings.update` payload: `null` clears an optional override back to unset (⇒ the default). */
export type AppConfigUpdate = Partial<
	Omit<
		AppConfig,
		| "defaultModel"
		| "defaultEffort"
		| "defaultAcp"
		| "reviewModel"
		| "reviewEffort"
		| "recentModels"
		| "worktreeDirectory"
		| "pullRequestFilters"
		| "projectsFolderNoticeShown"
	>
> & {
	worktreeDirectory?: string | null;
	/** Merged per project; `null` forgets a project's filter. */
	pullRequestFilters?: Record<string, PullRequestFilter | null>;
	defaultModel?: WireModel | null;
	defaultEffort?: ThinkingLevel | null;
	defaultAcp?: AcpModelSelection | null;
	reviewModel?: WireModel | null;
	reviewEffort?: ThinkingLevel | null;
};

export type SurveyInvitationResponse = "postpone" | "never";

export interface GithubStarAsk {
	stars: number | null;
}

export const SURVEY_OPEN_TEXT_LIMIT = 2000;

export type SurveyRatingScale = 3 | 5 | 7 | 10;

export function surveyRatingValues(scale: SurveyRatingScale): number[] {
	if (scale === 10) return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
	return Array.from({ length: scale }, (_, index) => index + 1);
}

interface SurveyQuestionBase {
	id: string;
	question: string;
	description?: string;
	optional?: true;
}

export interface SurveyOpenQuestion extends SurveyQuestionBase {
	type: "open";
}

export interface SurveyChoiceQuestion extends SurveyQuestionBase {
	type: "single_choice" | "multiple_choice";
	choices: string[];
	hasOpenChoice?: true;
	shuffleOptions?: true;
}

export interface SurveyRatingQuestion extends SurveyQuestionBase {
	type: "rating";
	display: "number" | "emoji";
	scale: SurveyRatingScale;
	lowerBoundLabel: string;
	upperBoundLabel: string;
}

export type SurveyQuestion = SurveyOpenQuestion | SurveyChoiceQuestion | SurveyRatingQuestion;

export interface AppSurvey {
	id: string;
	iteration: number;
	questions: SurveyQuestion[];
	placeholder?: string;
	thankYou?: string;
	shuffleQuestions?: true;
	language?: string;
}

export type SurveyAnswerValue = string | string[];

export interface SurveySubmitParams {
	submissionId: string;
	surveyId: string;
	iteration: number;
	language?: string;
	answers: Record<string, SurveyAnswerValue>;
	others?: Record<string, string>;
}

export const TERMINAL_REPLAY_KB = { min: 0, max: 1024, default: 64 } as const;

export const TERMINAL_WINDOWS_SHELLS = ["auto", "pwsh", "powershell", "cmd"] as const;
export type TerminalWindowsShell = (typeof TERMINAL_WINDOWS_SHELLS)[number];

export function isTerminalWindowsShell(value: unknown): value is TerminalWindowsShell {
	return TERMINAL_WINDOWS_SHELLS.some((shell) => shell === value);
}

export const SETTLE_IDLE_DAYS = { min: 1, max: 365, default: 7 } as const;

export const DEFAULT_PROJECTS_FOLDER = "~/thinkrail";
export const PROJECTS_FOLDER_MAX_LENGTH = 4096;

const PROJECTS_FOLDER_ROOTED = /^(?:~(?:$|[\\/])|\/|[A-Za-z]:[\\/]|\\\\)/;
const WORKTREE_DIRECTORY_ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;

function isHostFolder(value: unknown, rooted: RegExp): value is string {
	return (
		typeof value === "string" &&
		value.length <= PROJECTS_FOLDER_MAX_LENGTH &&
		!value.includes("\0") &&
		rooted.test(value.trim())
	);
}

export function isProjectsFolder(value: unknown): value is string {
	return isHostFolder(value, PROJECTS_FOLDER_ROOTED);
}

export function isWorktreeDirectory(value: unknown): value is string {
	return isHostFolder(value, WORKTREE_DIRECTORY_ABSOLUTE);
}

export function isSettleIdleDays(value: unknown): value is number | null {
	return (
		value === null ||
		(typeof value === "number" &&
			Number.isInteger(value) &&
			value >= SETTLE_IDLE_DAYS.min &&
			value <= SETTLE_IDLE_DAYS.max)
	);
}

export const SETTLED_REMOVAL_DAYS = { min: 1, max: 365 } as const;

export function isSettledRemovalDays(value: unknown): value is number | null {
	return (
		value === null ||
		(typeof value === "number" &&
			Number.isInteger(value) &&
			value >= SETTLED_REMOVAL_DAYS.min &&
			value <= SETTLED_REMOVAL_DAYS.max)
	);
}

/**
 * What would keep a settled workspace: uncommitted files, unpushed commits, an open review, and a
 * checkout git cannot move aside (it holds an initialised submodule); `null` = no answer (unsafe).
 */
export interface WorkspaceRemovalCheck {
	id: string;
	dirty: number | null;
	unpushed: number | null;
	reviewOpen: boolean | null;
	movable: boolean | null;
}

/** Why the host kept a settled workspace the user asked to remove. */
export type SettledRemovalRefusal = "changed" | "running" | "unsafe";

export type SettledRemovalResult =
	{ removed: true } | { removed: false; reason: SettledRemovalRefusal };

/** The host's deadline for one slow git step, such as moving or deleting a worktree. */
export const SLOW_GIT_TIMEOUT_MS = 5 * 60_000;

/** The client's wait for one `workspace.removeSettled`: its checks plus up to three slow git steps. */
export const SETTLED_REMOVAL_TIMEOUT_MS = 4 * SLOW_GIT_TIMEOUT_MS;

export const SYSTEM_LOCALE_PREFERENCE = "system";

export function isLocalePreference(value: unknown): value is string {
	if (value === SYSTEM_LOCALE_PREFERENCE) return true;
	if (typeof value !== "string" || value.length === 0 || value.length > 35) return false;
	try {
		return Intl.getCanonicalLocales(value)[0] === value;
	} catch {
		return false;
	}
}

export interface LocalLocaleFileOk {
	fileName: string;
	tag: string;
	ok: true;
	strings: Record<string, string>;
}

export type LocalLocaleFileErrorCode =
	| "invalid-name"
	| "duplicate"
	| "too-large"
	| "too-many"
	| "unreadable"
	| "invalid-json"
	| "not-object";

export interface LocalLocaleFileError {
	fileName: string;
	tag: string | null;
	ok: false;
	error: LocalLocaleFileErrorCode;
	/** Parser or OS detail for `invalid-json` / `unreadable`, untranslated. */
	detail?: string;
}

export type LocalLocaleFile = LocalLocaleFileOk | LocalLocaleFileError;

/** The host's local language files (`<dataDir>/locales/`), as `locales.list` reports them. */
export interface LocalLocalesSnapshot {
	dir: string;
	files: LocalLocaleFile[];
}

export interface UserThemeFileOk {
	fileName: string;
	ok: true;
	/** The parsed JSON, unvalidated: the theme schema is owned by the web client. */
	manifest: unknown;
}

export type UserThemeFileErrorCode = "too-large" | "too-many" | "unreadable" | "invalid-json";

export interface UserThemeFileError {
	fileName: string;
	ok: false;
	error: UserThemeFileErrorCode;
	/** Parser or OS detail for `invalid-json` / `unreadable`, untranslated. */
	detail?: string;
}

export type UserThemeFile = UserThemeFileOk | UserThemeFileError;

/** The host's user theme files (`<dataDir>/themes/`), as `themes.list` reports them. */
export interface UserThemesSnapshot {
	dir: string;
	files: UserThemeFile[];
}

const USER_FONT_FILE_ERROR_CODES = [
	"too-large",
	"too-many",
	"unsupported-collection",
	"invalid-font",
	"unreadable",
] as const;
export type UserFontFileErrorCode = (typeof USER_FONT_FILE_ERROR_CODES)[number];

/** What a user font file declares in its own tables. */
export interface UserFontFace {
	family: string;
	style: "normal" | "italic";
	/** One value for a static face; the `wght` axis range for a variable one. */
	weight: { min: number; max: number };
	monospace: boolean;
}

export interface UserFontFileOk {
	fileName: string;
	ok: true;
	/** Same-origin path serving the file, versioned by its content signature. */
	url: string;
	face: UserFontFace;
}

export interface UserFontFileError {
	fileName: string;
	ok: false;
	error: UserFontFileErrorCode;
	/** Parser or OS detail for `invalid-font` / `unreadable`, untranslated. */
	detail?: string;
}

export type UserFontFile = UserFontFileOk | UserFontFileError;

/** The host's user font files (`<dataDir>/fonts/`), as `fonts.list` reports them. */
export interface UserFontsSnapshot {
	dir: string;
	files: UserFontFile[];
}

function isUserFontFace(value: unknown): value is UserFontFace {
	if (typeof value !== "object" || value === null) return false;
	const weight = Reflect.get(value, "weight");
	const style = Reflect.get(value, "style");
	if (typeof weight !== "object" || weight === null) return false;
	const min = Reflect.get(weight, "min");
	const max = Reflect.get(weight, "max");
	return (
		isFontFamilyName(Reflect.get(value, "family")) &&
		(style === "normal" || style === "italic") &&
		typeof min === "number" &&
		typeof max === "number" &&
		min <= max &&
		typeof Reflect.get(value, "monospace") === "boolean"
	);
}

/** The shape `fonts.list` and a `/fonts/` upload report for one file. */
export function isUserFontFile(value: unknown): value is UserFontFile {
	if (typeof value !== "object" || value === null) return false;
	if (typeof Reflect.get(value, "fileName") !== "string") return false;
	const ok = Reflect.get(value, "ok");
	if (ok === true) {
		return (
			typeof Reflect.get(value, "url") === "string" && isUserFontFace(Reflect.get(value, "face"))
		);
	}
	const error = Reflect.get(value, "error");
	return ok === false && USER_FONT_FILE_ERROR_CODES.some((code) => code === error);
}

/** A family the host operating system's font service reports. */
export interface InstalledFontFamily {
	name: string;
	/** Advisory: clients confirm by measuring the face they actually render. */
	monospaceHint: boolean;
}

export interface InstalledFontsResult {
	families: InstalledFontFamily[];
}

/** Serves (`GET`) and accepts (`PUT`) user font files by base name. */
export const USER_FONTS_ROUTE = "/fonts/";

/** The host route that serves an installed extension's web half (§ Installed extensions). */
export const EXTENSION_ASSETS_ROUTE = "/extensions/";
/** Required on `PUT` uploads: a non-simple header forces a CORS preflight the host never answers. */
export const USER_FONT_UPLOAD_HEADER = {
	name: "X-ThinkRail-Request",
	value: "font-upload",
} as const;
export const USER_FONT_EXTENSIONS = [".ttf", ".otf", ".woff", ".woff2"] as const;

export const REVIEW_AUTO_FIX_ROUNDS = { min: 1, max: 10, default: 3 } as const;

export function isReviewAutoFixRounds(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= REVIEW_AUTO_FIX_ROUNDS.min &&
		value <= REVIEW_AUTO_FIX_ROUNDS.max
	);
}

export const SUBAGENT_MAX_CONCURRENT = { min: 1, max: 16, default: 4 } as const;

export function isSubagentMaxConcurrent(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= SUBAGENT_MAX_CONCURRENT.min &&
		value <= SUBAGENT_MAX_CONCURRENT.max
	);
}

export const JBCENTRAL_QUOTA_REFRESH_SECONDS = { min: 1, max: 3600, default: 30 } as const;

export function isJbcentralQuotaRefreshSeconds(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= JBCENTRAL_QUOTA_REFRESH_SECONDS.min &&
		value <= JBCENTRAL_QUOTA_REFRESH_SECONDS.max
	);
}

export const DEFAULT_CONFIG: AppConfig = {
	theme: "dark",
	themeMode: "fixed",
	analyticsEnabled: false,
	analyticsConsentConfirmed: false,
	notificationsEnabled: true,
	terminalReplayKb: TERMINAL_REPLAY_KB.default,
	terminalWindowsShell: "auto",
	composerGrowthLimit: "half-chat",
	questionPanelHeight: QUESTION_PANEL_HEIGHT_PERCENT.default,
	chatLineWidth: LINE_WIDTH_COLUMNS.default.chat,
	fileLineWidth: LINE_WIDTH_COLUMNS.default.file,
	chatLineWidthBounded: true,
	fileLineWidthBounded: true,
	voiceInputEnabled: true,
	customLayoutPresets: [],
	favoriteModels: [],
	recentModels: [],
	reviewAutoFix: false,
	reviewAutoFixRounds: REVIEW_AUTO_FIX_ROUNDS.default,
	agentReviewEnabled: false,
	subagentsEnabled: true,
	subagentMaxConcurrent: SUBAGENT_MAX_CONCURRENT.default,
	jbcentralQuotaEnabled: true,
	jbcentralQuotaRefreshSeconds: JBCENTRAL_QUOTA_REFRESH_SECONDS.default,
	settleIdleDays: SETTLE_IDLE_DAYS.default,
	settledRemovalDays: null,
	projectsFolder: DEFAULT_PROJECTS_FOLDER,
	projectsFolderNoticeShown: false,
	disabledSubagents: [],
	disabledExtensions: [],
	acpClients: DEFAULT_ACP_CLIENTS,
	acpStartTimeoutMs: DEFAULT_ACP_START_TIMEOUT_MS,
	extensionSettings: {},
	otherAgentSkills: false,
	repeatHints: false,
	disabledPackages: [],
	locale: SYSTEM_LOCALE_PREFERENCE,
	onboardingDismissed: false,
	interfaceFont: { family: null, fallbacks: [] },
	codeFont: { family: null, fallbacks: [] },
	codeFontSize: CODE_FONT_SIZE.default,
	terminalFontSize: null,
	codeLigatures: false,
	fontWeightOffset: FONT_WEIGHT_OFFSET.default,
	keybindings: {},
	pullRequestFilters: {},
};

export type FontSettings = Pick<
	AppConfig,
	| "interfaceFont"
	| "codeFont"
	| "codeFontSize"
	| "terminalFontSize"
	| "codeLigatures"
	| "fontWeightOffset"
>;

/** Each font field independently: a malformed one falls back to its own default. */
export function normalizeFontSettings(value: unknown): FontSettings {
	const record = typeof value === "object" && value !== null ? value : {};
	const interfaceFont = Reflect.get(record, "interfaceFont");
	const codeFont = Reflect.get(record, "codeFont");
	const codeFontSize = Reflect.get(record, "codeFontSize");
	const terminalFontSize = Reflect.get(record, "terminalFontSize");
	const codeLigatures = Reflect.get(record, "codeLigatures");
	const fontWeightOffset = Reflect.get(record, "fontWeightOffset");
	return {
		interfaceFont: isFontChoice(interfaceFont) ? interfaceFont : DEFAULT_CONFIG.interfaceFont,
		codeFont: isFontChoice(codeFont) ? codeFont : DEFAULT_CONFIG.codeFont,
		codeFontSize: isCodeFontSize(codeFontSize) ? codeFontSize : DEFAULT_CONFIG.codeFontSize,
		terminalFontSize: isTerminalFontSize(terminalFontSize)
			? terminalFontSize
			: DEFAULT_CONFIG.terminalFontSize,
		codeLigatures:
			typeof codeLigatures === "boolean" ? codeLigatures : DEFAULT_CONFIG.codeLigatures,
		fontWeightOffset: isFontWeightOffset(fontWeightOffset)
			? fontWeightOffset
			: DEFAULT_CONFIG.fontWeightOffset,
	};
}

export function normalizeThemePreference(value: unknown): ThemePreference {
	const record = typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
	const rawTheme = Reflect.get(record, "theme");
	const rawMode = Reflect.get(record, "themeMode");
	const rawPair = Reflect.get(record, "systemThemePair");
	const systemThemePair = isSystemThemePair(rawPair)
		? { light: rawPair.light, dark: rawPair.dark }
		: undefined;
	const themeMode =
		isThemeMode(rawMode) && (rawMode === "fixed" || systemThemePair)
			? rawMode
			: DEFAULT_CONFIG.themeMode;
	return {
		theme: typeof rawTheme === "string" ? rawTheme : DEFAULT_CONFIG.theme,
		themeMode,
		...(systemThemePair ? { systemThemePair } : {}),
	};
}

export const TODO_NUDGE_PREFIX = "[thinkrail:todo-nudge] ";

export function isControlMessage(text: string): boolean {
	return text.startsWith(TODO_NUDGE_PREFIX);
}

export function confirmedEditPath(details: unknown): string | undefined {
	if (!details || typeof details !== "object" || !("patch" in details)) return undefined;
	const { patch } = details;
	if (typeof patch !== "string") return undefined;
	const path = /^--- ([^\n]+)\n\+\+\+ \1\n@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(patch)?.[1];
	if (!path || hasControlCharacter(path) || /\n--- [^\n]+\n\+\+\+ [^\n]+\n@@ /.test(patch))
		return undefined;
	return path;
}

export const IMAGE_MAX_BASE64_BYTES = 4.5 * 1024 * 1024;

export function base64EncodedLength(byteLength: number): number {
	return Math.ceil(byteLength / 3) * 4;
}

export const ACCEPTED_IMAGE_TYPES: readonly string[] = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
];

export const REQUEST_IMAGE_BASE64_BUDGET = 12 * 1024 * 1024;

export function isRetriedAttempt(
	messages: readonly { role: string; stopReason?: string }[],
	index: number,
): boolean {
	const message = messages[index];
	if (message?.role !== "assistant" || message.stopReason !== "error") return false;
	return messages[index + 1]?.role === "assistant";
}

export type HistoryScope =
	| { kind: "chat"; sessionId: string }
	| { kind: "workspace"; workspaceId: string }
	| { kind: "project"; projectId: string }
	| { kind: "all" };

export interface PromptHit {
	text: string;
	timestamp: number;
	sessionId: string;
	sessionTitle?: string;
	workspaceId?: string;
	projectId?: string;
	cwd: string;
	messageIndex?: number;
	anchorText?: string;
}

export interface MessageHit extends PromptHit {
	role: "user" | "assistant";
	snippet: string;
	messageIndex: number;
	anchorText: string;
}

export const MAX_HISTORY_LIMIT = 200;

export const MAX_HISTORY_QUERY_LENGTH = 200;

export interface HistorySearchResult {
	prompts: PromptHit[];
	messages: MessageHit[];
	promptTotal: number;
	messageTotal: number;
	indexing: boolean;
}

export const SEARCH_KINDS = ["transcript", "file", "spec", "section", "plan"] as const;

export type SearchKind = (typeof SEARCH_KINDS)[number];

export const MAX_SEARCH_QUERY_LENGTH = 200;

export const MAX_SEARCH_GROUP_LIMIT = 50;

export const MAX_SEARCH_PREVIEW_BYTES = 2 * 1024 * 1024;

/** Where the palette is: the active workspace, else the context project's folder, is the one root files and specs are searched in. */
export interface SearchContext {
	projectId?: string;
	workspaceId?: string;
}

export interface SearchHitBase {
	/** `kind:id[:locator]` — stable across replies so the client can keep a selection. */
	id: string;
	title: string;
	subtitle?: string;
	/** The shared matcher's tier and score; the client merges host hits with its own by these. */
	tier: MatchTier;
	score: number;
	ranges?: Record<string, [number, number][]>;
	projectId: string;
	workspaceId: string;
}

/** Where a `section` hit sits in its spec, and how many of the query's words it holds. */
export interface SearchHitSection {
	/** The heading trail joined by ` › `; empty for the text before the first heading. */
	heading: string;
	/** 1-based line of the heading in the file. */
	line: number;
	matched: number;
	terms: number;
}

export type SearchHit =
	/** A root-relative POSIX `path`; `size` is the bytes on disk when the host could read them. */
	| (SearchHitBase & { kind: "file"; path: string; size?: number })
	| (SearchHitBase & { kind: "spec"; path: string; specId: string; size: number })
	/** A spec section ranked by the query's words; `snippet` is its best-matching text. */
	| (SearchHitBase & {
			kind: "section";
			path: string;
			specId: string;
			snippet: string;
			section: SearchHitSection;
	  })
	| (SearchHitBase & { kind: "plan"; sessionId: string })
	/** `anchorText` re-finds the message when compaction moved `messageIndex`. */
	| (SearchHitBase & {
			kind: "transcript";
			sessionId: string;
			messageIndex: number;
			anchorText: string;
	  });

/** `indexing`: never loaded yet; `refreshing`: a reload runs behind these hits; `failed`: the last load failed (its last good hits stay). */
export type SearchGroupState = "ready" | "indexing" | "refreshing" | "failed";

/** Why a group may miss hits: the scan ran out of time, or only `fileList` files of the root are listed. */
export interface SearchGroupCut {
	time?: true;
	fileList?: number;
}

export interface SearchGroup {
	kind: SearchKind;
	hits: SearchHit[];
	total: number;
	state: SearchGroupState;
	cut?: SearchGroupCut;
}

export interface SearchQueryResult {
	groups: SearchGroup[];
}

export const TEXT_SEARCH_LIMITS = {
	lines: 2000,
	fileBytes: 1_000_000,
	lineChars: 400,
	minQuery: 2,
	maxQuery: 200,
} as const;

export interface TextSearchMatch {
	/** 1-based line number in the file. */
	line: number;
	/** 1-based UTF-16 column and length of the first match in the full line, for opening at it. */
	column: number;
	length: number;
	/** The matched line, cut to `TEXT_SEARCH_LIMITS.lineChars` around its first match. */
	text: string;
	/** `[start, end)` UTF-16 offsets of every match inside `text`. */
	ranges: [number, number][];
}

export interface TextSearchFile {
	path: string;
	matches: TextSearchMatch[];
}

export type TextSearchEnd = "complete" | "limit" | "failed";

export interface TextSearchBatch {
	seq: number;
	/** The workspace whose files these are; absent when the context resolves to no root. */
	root?: { projectId: string; workspaceId: string };
	files: TextSearchFile[];
	done?: { reason: TextSearchEnd; files: number; lines: number };
}

/** The transcript window around a chat hit; files and specs render client-side through `fs.readFile`. */
export interface SearchPreviewTarget {
	kind: "chat";
	sessionId: string;
	messageIndex?: number;
	/** The hit's `anchorText`: the focus moves to the message it starts when compaction shifted the index. */
	anchorText?: string;
}

export interface SearchPreviewMessage {
	role: "user" | "assistant";
	messageIndex: number;
	text: string;
	focus: boolean;
}

export type SearchPreviewResult =
	{ kind: "transcript"; title: string; messages: SearchPreviewMessage[] } | { kind: "unavailable" };

export type TemplateScope = "global" | "project";

export interface TemplateInfo {
	name: string;
	description?: string;
	argumentHint?: string;
	scope: TemplateScope;
	filePath: string;
}

export interface Template extends TemplateInfo {
	content: string;
}

const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i;

export function isWindowsDeviceName(name: string): boolean {
	return WINDOWS_DEVICE_NAME.test(name);
}

export function isValidTemplateName(name: string): boolean {
	if (name.length === 0) return false;
	if (name.startsWith(".")) return false;
	return (
		!name.includes("/") &&
		!name.includes("\\") &&
		!name.includes("\0") &&
		!name.includes(":") &&
		!isWindowsDeviceName(name)
	);
}

export type RepeatPick = "skill" | "template" | "rule";

export interface RepeatDrafts {
	name: string;
	description: string;
	skillBody: string;
	/** `null` when the text already holds pi argument syntax (`$1`, `$@`, `${…}`) a template would expand. */
	templateBody: string | null;
	argumentHint: string;
	rule: string;
}

export interface RepeatMatch {
	/** An opaque hash of the instruction; never its text. */
	fingerprint: string;
	/** Other sessions that sent it. */
	sessions: number;
	since: number;
	pick: RepeatPick;
	/** The draft's variable parts in order: the saved command's arguments. */
	variables: string[];
	drafts: RepeatDrafts;
}

export type AuthoringScope = "personal" | "project";

export interface RuleTarget {
	path: string;
	exists: boolean;
	/** The file's last lines, for the append preview. */
	tail: string[];
}

export interface AuthoringTargets {
	skills: { personal: string; project?: string };
	templates: { global: string; project?: string };
	rules: { personal: RuleTarget; project?: RuleTarget };
}

/** `unavailable`: reloaded, but the saved command does not run the saved file there (shadowed, untrusted). */
export type AuthoringReload = "reloaded" | "deferred" | "none" | "unavailable";

export interface AuthoredFile {
	path: string;
	reload: AuthoringReload;
}

export type RepeatHintAction = "shown" | "skill" | "template" | "rule" | "dismissed" | "never";

export const REPEAT_HINT_ACTIONS: readonly RepeatHintAction[] = [
	"shown",
	"skill",
	"template",
	"rule",
	"dismissed",
	"never",
];

export const SKILL_NAME_MAX_LENGTH = 64;

/** Longer texts are pasted material, never a repeat-hint instruction; the check skips them unparsed. */
export const REPEAT_MAX_TEXT_LENGTH = 4_000;

/** Pi's skill-name rule (lower-case letters, digits, single inner hyphens, at most 64 chars). */
export function isValidSkillName(name: string): boolean {
	return name.length <= SKILL_NAME_MAX_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

export type ReviewCommentKind = "inline" | "diff" | "file" | "review";

export type ReviewCommentStatus = "draft" | "sent" | "resolved" | "dismissed";

export type ReviewAnchorState = "anchored" | "moved" | "outdated";

export type ReviewSelector =
	| { kind: "lineRange"; startLine: number; endLine: number }
	| { kind: "textQuote"; exact: string; prefix: string; suffix: string }
	| { kind: "diffHunk"; hunkHeader: string }
	| { kind: "structural"; scheme: string; ref: string }
	| { kind: "region"; x: number; y: number; width: number; height: number; page?: number };

export interface ReviewAnchor {
	path: string;
	side: "base" | "worktree";
	baseRef?: string;
	scope?: GitDiffScope;
	contentHash?: string;
	selectors: ReviewSelector[];
}

export interface ReviewComment {
	id: string;
	reviewId: string;
	kind: ReviewCommentKind;
	anchor: ReviewAnchor | null;
	body: string;
	status: ReviewCommentStatus;
	anchorState: ReviewAnchorState;
	sessionId?: string;
	/** Who authored the remark — the human (default, absent) or the plan's reviewer agent. */
	author?: "user" | "agent";
	/** Provenance of an agent finding: the plan step (in its session) and the newest reviewed commit sha. */
	origin?: { todoId: string; reviewedSha: string; sessionId: string };
	/** Server-derived for the client, never persisted: the reviewed code was overwritten after review. */
	stale?: boolean;
	resolvedBy?: "agent" | "user";
	resolveNote?: string;
	createdAt: number;
	sentAt?: number;
	resolvedAt?: number;
}

export interface ReviewReadingStep {
	path: string;
	why: string;
}

/** The newest reviewer verdict's narrative for the workspace: its one-paragraph summary and the order it
 * suggests reading the change set in. Written by the host when a plan-step verdict lands; the Changes
 * review tab walks it. */
export interface ReviewGuide {
	summary: string;
	readingOrder: ReviewReadingStep[];
	verdict: PlanReviewVerdict;
	todoId: string;
	sessionId: string;
	reviewedSha: string;
	at: number;
}

export interface Review {
	id: string;
	workspaceId: string;
	status: "open" | "closed";
	baseSha: string;
	fileSessions?: Record<string, string>;
	doneFiles?: string[];
	guide?: ReviewGuide;
	createdAt: number;
	closedAt?: number;
}

export interface ReviewSnapshot {
	review: Review;
	comments: ReviewComment[];
}

export interface ReviewChangedPayload extends ReviewSnapshot {
	workspaceId: string;
}

/** A plan review that failed after `todo.startReview` acknowledged — the detached button/auto path has no
 * chat of its own, so the owning plan session raises the failure as a toast. `sessionId` routes it to that
 * plan only; duplicate views of one session dedupe on the toast body. See apps/web/src/panels/SPEC.md. */
export interface ReviewFailedPayload {
	workspaceId: string;
	sessionId: string;
	itemId: string;
	itemTitle: string;
	message: string;
}

/** Slim view of a sent review finding on a todo-review-fix message (path/lines pre-resolved host-side). */
export interface ReviewFixComment {
	id: string;
	kind: ReviewCommentKind;
	body: string;
	path?: string;
	startLine?: number;
	endLine?: number;
}

/** Structured payload of a todo-review-fix custom message; the message `content` stays the agent-read text. */
export interface ReviewFixDetails {
	itemId: string;
	itemTitle: string;
	reviewId?: string;
	/** The reviewer's/user's feedback prose (renderFixPackage note), when present. */
	note?: string;
	comments: ReviewFixComment[];
}

export type PlanReviewVerdict = "approve" | "request_changes";

/** Result of the worker-invoked request_review tool (Option A): a review subagent's structured verdict on
 * a plan step. Carried as the tool result's `details`, rendered by the request_review card, and written to
 * the item's review record. See submodule-server-host-plan-review + submodule-server-todos. */
export interface PlanReviewResult {
	itemId: string;
	itemTitle: string;
	verdict: PlanReviewVerdict;
	reviewedSha?: string;
	/** The reviewer's one-paragraph rationale (shown on the card). */
	summary?: string;
	/** The reviewer's suggested order for reading the change set, one line of why per file. */
	readingOrder?: ReviewReadingStep[];
	findings: ReviewFixComment[];
	/** Host-set on an `approve` it refused to settle: findings from an earlier round are still open, so
	 * the step stays unreviewed until the worker resolves them. */
	blockedByOpenFindings?: number;
}

export const PLAN_REVIEW_VERDICTS: readonly PlanReviewVerdict[] = ["approve", "request_changes"];
export const REVIEW_READING_ORDER_LIMIT = 12;

function isReadingStep(value: unknown): value is ReviewReadingStep {
	if (!value || typeof value !== "object") return false;
	const step = value as Partial<ReviewReadingStep>;
	return (
		typeof step.path === "string" &&
		step.path.length > 0 &&
		typeof step.why === "string" &&
		step.why.length > 0
	);
}

const REVIEW_COMMENT_KINDS: readonly ReviewCommentKind[] = ["inline", "diff", "file", "review"];

function isPositiveInt(n: unknown): n is number {
	return typeof n === "number" && Number.isInteger(n) && n > 0;
}

/** A single reviewer finding: id + body required; kind (if present) a known enum; a line requires a path,
 * an endLine requires a startLine, and any range is positive and coherent. See submodule-server-host-plan-review. */
function isReviewFinding(f: unknown): f is ReviewFixComment {
	if (!f || typeof f !== "object") return false;
	const c = f as Partial<ReviewFixComment>;
	if (typeof c.id !== "string" || c.id.length === 0) return false;
	if (typeof c.body !== "string" || c.body.length === 0) return false;
	if (c.kind !== undefined && !REVIEW_COMMENT_KINDS.includes(c.kind)) return false;
	if (c.path !== undefined && typeof c.path !== "string") return false;
	if (c.startLine !== undefined && !isPositiveInt(c.startLine)) return false;
	if (c.endLine !== undefined && !isPositiveInt(c.endLine)) return false;
	if (c.startLine !== undefined && c.path === undefined) return false;
	if (c.endLine !== undefined && c.startLine === undefined) return false;
	if (c.startLine !== undefined && c.endLine !== undefined && c.endLine < c.startLine) return false;
	return true;
}

/** Validate the review subagent's parsed JSON verdict (untrusted — model output). Every finding field and
 * its enum/line coherence is checked, and the verdict/finding cardinality is enforced: a `request_changes`
 * with no actionable finding is rejected (it would strand the worker), while an `approve` may carry none. */
export function isPlanReviewResult(value: unknown): value is PlanReviewResult {
	if (!value || typeof value !== "object") return false;
	const r = value as Partial<PlanReviewResult>;
	if (typeof r.itemId !== "string" || typeof r.itemTitle !== "string") return false;
	if (typeof r.verdict !== "string" || !PLAN_REVIEW_VERDICTS.includes(r.verdict)) return false;
	if (r.summary !== undefined && typeof r.summary !== "string") return false;
	if (
		r.readingOrder !== undefined &&
		(!Array.isArray(r.readingOrder) ||
			r.readingOrder.length > REVIEW_READING_ORDER_LIMIT ||
			!r.readingOrder.every(isReadingStep))
	) {
		return false;
	}
	if (r.blockedByOpenFindings !== undefined && typeof r.blockedByOpenFindings !== "number")
		return false;
	if (!Array.isArray(r.findings)) return false;
	if (!r.findings.every(isReviewFinding)) return false;
	if (r.verdict === "request_changes" && r.findings.length === 0) return false;
	return true;
}

/** Tab declared by the host for the workspace browser. The host owns the list so the agent can drive it. */
export interface BrowserTab {
	id: string;
	url: string;
	title?: string;
}

/** Host-owned browser session for one workspace. Only URLs and tab identity cross the wire. */
export interface BrowserSession {
	workspaceId: string;
	tabs: BrowserTab[];
	activeTabId: string;
	revision: number;
}

export type BrowserViewportMode = "desktop" | "tablet" | "mobile";

export type BrowserPerformanceMode = "eco" | "balanced" | "performance";

export interface BrowserPreferences {
	viewport: BrowserViewportMode;
	deviceId?: string;
	width?: number;
	height?: number;
	performanceMode?: BrowserPerformanceMode;
	losslessText?: boolean;
}

export interface ToolRevealPush {
	tool: LayoutToolId;
	workspaceId?: string;
	/** Open this workspace-relative file in a tab at the position (scrolls to it) before revealing the tool. */
	file?: { path: string; line?: number; column?: number };
	/** Open this report in a center report tab. */
	reportId?: string;
	/** Open this presentation in a center presentation tab. */
	presentationId?: string;
}

export interface EditorCompletionItem {
	label: string;
	kind?: number;
	detail?: string;
	documentation?: string;
	insertText?: string;
	isSnippet?: boolean;
	sortText?: string;
	filterText?: string;
}

export interface EditorDiagnostic {
	startLine: number;
	startColumn: number;
	endLine: number;
	endColumn: number;
	message: string;
	severity: "error" | "warning" | "info" | "hint";
	source?: string;
	code?: string;
}

export interface EditorDiagnosticsPush {
	workspaceRoot: string;
	path: string;
	diagnostics: EditorDiagnostic[];
}

export interface LspServerCatalogItem {
	id: string;
	name: string;
	description: string;
	languages: string[];
	extensions: string[];
	binary: string;
	installed: boolean;
	resolvedPath?: string;
	running: boolean;
	installerKind: "bun" | "brew" | "dotnet" | "manual";
	installCommand: string;
	canInstall: boolean;
	canUninstall: boolean;
}

export type DevServerFramework =
	| "vite"
	| "next"
	| "angular"
	| "storybook"
	| "fastapi"
	| "flask"
	| "django"
	| "node"
	| "go"
	| "rust"
	| "other";

/** One local listening port the browser can open. */
export interface DevServerPort {
	port: number;
	url: string;
	process: string;
	pid?: number;
	framework?: DevServerFramework;
}

/** Host-side read of a page, used when the agent needs text without a browser engine. */
export interface BrowserPageSnapshot {
	url: string;
	finalUrl: string;
	status: number;
	contentType: string;
	title: string;
	text: string;
	links: string[];
	truncated: boolean;
	elapsedMs: number;
}

export type BrowserConsoleLevel = "log" | "info" | "warn" | "error" | "debug";

export interface BrowserConsoleEntry {
	id: string;
	level: BrowserConsoleLevel;
	text: string;
	timestamp: number;
	url?: string;
	line?: number;
}

export interface BrowserNetworkEntry {
	id: string;
	url: string;
	method: string;
	status: number;
	resourceType: string;
	timestamp: number;
	durationMs: number;
	error?: string;
	blockedReason?: string;
	corsError?: string;
	requestHeaders?: Record<string, string>;
	responseHeaders?: Record<string, string>;
}

export interface BrowserStorageSnapshot {
	local: Array<{ key: string; value: string }>;
	session: Array<{ key: string; value: string }>;
}

export interface BrowserElementInfo {
	tag: string;
	id?: string;
	text: string;
	selector: string;
	role?: string;
	type?: string;
	href?: string;
	placeholder?: string;
	rect: { x: number; y: number; width: number; height: number };
}

export interface BrowserDialogState {
	dialogType: "alert" | "confirm" | "prompt" | "beforeunload";
	message: string;
	defaultValue?: string;
}

export interface BrowserEngineStatus {
	available: boolean;
	running: boolean;
	error?: string;
}

export interface BrowserFramePush {
	workspaceId: string;
	mimeType: "image/jpeg" | "image/png";
	data: string;
	width: number;
	height: number;
}

export interface BrowserConsolePush {
	workspaceId: string;
	entry: BrowserConsoleEntry;
}

export interface BrowserNetworkPush {
	workspaceId: string;
	entry: BrowserNetworkEntry;
}

export interface BrowserDialogPush {
	workspaceId: string;
	dialog: BrowserDialogState | null;
}

export type AndroidKeyEvent =
	"home" | "back" | "recents" | "volume_up" | "volume_down" | "enter" | "backspace";

export interface AndroidFramePush {
	mimeType: "image/jpeg" | "image/png";
	data: string;
	width: number;
	height: number;
}

export interface AndroidLogPush {
	lines: string[];
	reset?: boolean;
}

export const BROWSER_LIMITS = {
	urlLength: 4_096,
	tabs: 8,
	pageTextChars: 20_000,
	pageLinks: 100,
	pageBytes: 2 * 1024 * 1024,
} as const;

export type CaptureKind = "image" | "video";
export type CaptureMimeType = "image/png" | "image/jpeg" | "video/webm" | "video/mp4";

export const CAPTURE_LIMITS = {
	imageBytes: 8 * 1024 * 1024,
	videoBytes: 32 * 1024 * 1024,
	ttlMs: 24 * 60 * 60 * 1_000,
	maxDurationMs: 60_000,
	maxDimension: 10_000,
} as const;

/** One host-owned screenshot or recording that the composer can attach to a prompt. */
export interface MediaCapture {
	id: string;
	kind: CaptureKind;
	path: string;
	fileName: string;
	mimeType: CaptureMimeType;
	width: number;
	height: number;
	bytes: number;
	durationMs?: number;
}

/** A bounded still frame used for a screenshot or a video poster/storyboard. */
export interface CaptureFrame {
	mimeType: "image/png" | "image/jpeg";
	data: string;
	width: number;
	height: number;
}

export type SshAuthMethod = "password" | "key" | "agent";

/** Who may run what on a host. `readonly` accepts only allow-listed read commands; `ask` confirms each command with the person; `auto` runs without asking. */
export type SshPolicy = "readonly" | "ask" | "auto";

export type SshTunnelState = "stopped" | "starting" | "running" | "reconnecting" | "error";

export interface SshForward {
	id: string;
	/** Port opened on this machine (always bound to 127.0.0.1). */
	localPort: number;
	/** Host reached from the server, usually 127.0.0.1. */
	remoteHost: string;
	remotePort: number;
	label?: string;
}

export interface SshHost {
	id: string;
	/** Short name the agent uses. Never a credential. */
	alias: string;
	host: string;
	port: number;
	username: string;
	auth: SshAuthMethod;
	/** Private key path for `key` auth (the key itself is never read by the agent). */
	identityFile?: string;
	/** A password or key passphrase is stored in the OS keychain. The value is never sent to the UI or the agent. */
	hasSecret: boolean;
	policy: SshPolicy;
	/** Extra command prefixes the `readonly` policy accepts, on top of the built-in safe set. */
	allowedCommands: string[];
	/** Lets the agent open and close this host's tunnels. */
	allowAgentTunnels: boolean;
	forwards: SshForward[];
	/** Dynamic SOCKS5 proxy port on 127.0.0.1. */
	socksPort?: number;
	autoReconnect: boolean;
	checkIntervalSec: number;
	/** SHA256 fingerprint pinned on first successful connection. */
	hostKeyFingerprint?: string;
	createdAt: number;
	updatedAt: number;
}

export interface SshHostInput {
	id?: string;
	alias: string;
	host: string;
	port?: number;
	username: string;
	auth: SshAuthMethod;
	identityFile?: string;
	policy?: SshPolicy;
	allowedCommands?: string[];
	allowAgentTunnels?: boolean;
	forwards?: Array<Omit<SshForward, "id"> & { id?: string }>;
	socksPort?: number | null;
	autoReconnect?: boolean;
	checkIntervalSec?: number;
	/** Write-only. Empty string clears the stored secret; omit to keep it. */
	secret?: string;
}

export interface SshTunnelStatus {
	hostId: string;
	alias: string;
	state: SshTunnelState;
	since?: number;
	attempts: number;
	lastError?: string;
	forwards: SshForward[];
	socksPort?: number;
}

export interface SshExecResult {
	hostId: string;
	alias: string;
	command: string;
	exitCode: number | null;
	stdout: string;
	stderr: string;
	truncated: boolean;
	timedOut: boolean;
	redactions: number;
	durationMs: number;
}

export interface SshTestResult {
	ok: boolean;
	durationMs: number;
	error?: string;
	hostKeyFingerprint?: string;
	remoteInfo?: string;
}

export interface SshAuditEntry {
	id: string;
	at: number;
	hostId: string;
	alias: string;
	action:
		| "exec"
		| "tunnel.start"
		| "tunnel.stop"
		| "tunnel.forward.add"
		| "tunnel.forward.remove"
		| "test";
	detail: string;
	source: "user" | "agent";
	outcome: "ok" | "denied" | "declined" | "error";
	exitCode?: number | null;
	durationMs?: number;
}

export const SSH_LIMITS = {
	alias: 48,
	host: 253,
	username: 64,
	commandChars: 8_192,
	secretChars: 4_096,
	outputChars: 64 * 1024,
	timeoutMs: 120_000,
	defaultTimeoutMs: 30_000,
	maxForwards: 32,
	auditEntries: 500,
} as const;

export type HttpBodyType = "none" | "json" | "text" | "urlencoded";

export interface HttpRequestInput {
	method: string;
	url: string;
	headers?: Record<string, string>;
	query?: Record<string, string>;
	body?: string;
	bodyType?: HttpBodyType;
	timeoutMs?: number;
	/** Opt-in per-request TLS verification bypass (for self-signed local dev certs). Defaults to false. */
	skipTlsVerify?: boolean;
}

export interface HttpCookie {
	name: string;
	value: string;
	path?: string;
	domain?: string;
	secure?: boolean;
	httpOnly?: boolean;
}

export interface HttpResponseResult {
	id: string;
	status: number;
	statusText: string;
	headers: Record<string, string>;
	cookies: HttpCookie[];
	body: string;
	bodyTruncated: boolean;
	sizeBytes: number;
	durationMs: number;
	contentType: string;
	at: number;
}

export interface HttpHistoryEntry {
	id: string;
	workspaceId: string;
	method: string;
	url: string;
	status: number;
	statusText: string;
	durationMs: number;
	sizeBytes: number;
	at: number;
	source: "user" | "agent";
}

export interface HttpHistoryDetail extends HttpHistoryEntry {
	requestHeaders: Record<string, string>;
	requestBody: string;
	responseHeaders: Record<string, string>;
	responseBody: string;
	bodyTruncated: boolean;
}

export interface SavedHttpRequest {
	id: string;
	workspaceId: string;
	collection: string;
	name: string;
	request: HttpRequestInput;
	updatedAt: number;
}

export const HTTP_REQUEST_LIMITS = {
	urlLength: 8_192,
	headers: 64,
	headerNameLength: 256,
	headerValueLength: 8_192,
	bodyChars: 256 * 1024,
	responseChars: 1024 * 1024,
	historyPerWorkspace: 50,
	savedRequests: 200,
	timeoutMs: 120_000,
} as const;

export type MonitoredProcessKind =
	"host" | "terminal" | "dev-server" | "android" | "voice" | "other";

export interface MonitoredProcess {
	pid: number;
	ppid: number;
	name: string;
	command: string;
	rssBytes: number;
	cpuPercent: number;
	elapsedSeconds: number;
	kind: MonitoredProcessKind;
	workspaceId?: string;
}

export type SystemGpuBackend =
	"metal" | "direct3d" | "webkit-dmabuf" | "webkit-fallback" | "unknown";

export interface SystemHardwareProfile {
	platform: string;
	arch: string;
	gpuBackend: SystemGpuBackend;
	recommendedBrowserMode: BrowserPerformanceMode;
	recommendedMaxSandboxes: number;
}

export interface SystemResourceSnapshot {
	at: number;
	supported: boolean;
	note?: string;
	host: {
		totalBytes: number;
		freeBytes: number;
		usedBytes: number;
		cpuCount: number;
		loadAverage: number[];
		rssBytes: number;
	};
	hardware?: SystemHardwareProfile;
	processes: MonitoredProcess[];
	/** Running sandbox environments in scope; empty when the sandbox is off or stopped. */
	sandboxes: SandboxUsage[];
}

export interface MemoryCheckpointProcess {
	key: string;
	pid: number;
	name: string;
	rssBytes: number;
}

export interface MemoryCheckpoint {
	id: string;
	at: number;
	tag: string;
	description?: string;
	workspaceId?: string;
	totalRssBytes: number;
	/** Sandbox cgroup memory at capture time; absent when no sandbox was running. */
	sandboxBytes?: number;
	processes: MemoryCheckpointProcess[];
}

export type MemoryVerdict = "HEALTHY" | "WARNING" | "LEAK_DETECTED";

export interface MemoryLeakSuspect {
	pid: number;
	name: string;
	deltaBytes: number;
	growthPercent: number;
	checkpoints: number;
}

export interface MemoryAnalysis {
	verdict: MemoryVerdict;
	summary: string;
	recommendations: string[];
	suspects: MemoryLeakSuspect[];
	checkedAt: number;
}

export const SYSTEM_MONITOR_LIMITS = {
	processes: 400,
	commandChars: 500,
	checkpoints: 100,
	suspectGrowthBytes: 15 * 1024 * 1024,
	suspectGrowthPercent: 20,
} as const;

export interface GitControlWorktree {
	path: string;
	branch: string;
	head: string;
	isCurrent: boolean;
	detached: boolean;
	workspaceId?: string;
	workspaceName?: string;
}

export interface GitControlBranches {
	current: string;
	local: string[];
	remote: string[];
	worktrees?: GitControlWorktree[];
}

export interface GitControlFile {
	path: string;
	status: "added" | "modified" | "deleted" | "renamed" | "untracked";
	staged: boolean;
	unstaged: boolean;
}

export interface GitControlStatus {
	branch: string;
	files: GitControlFile[];
	ahead?: number;
	behind?: number;
	upstream?: string;
	inProgress?: "merge" | "revert" | "cherry-pick" | "rebase";
}

export interface GitControlStashEntry {
	ref: string;
	message: string;
	branch: string;
}

export interface GitControlOperationResult {
	output: string;
	conflicts?: boolean;
}

export interface GitControlLogEntry {
	sha: string;
	shortSha: string;
	subject: string;
	author: string;
	committedAt: string;
}

export interface GitControlCommitFile {
	path: string;
	status: "added" | "modified" | "deleted" | "renamed";
	added?: number;
	removed?: number;
}

export interface GitControlDiff {
	path: string;
	staged: boolean;
	diff: string;
	truncated: boolean;
}

export interface GitControlCommitResult {
	sha: string;
	subject: string;
}

export const GIT_CONTROL_LIMITS = {
	paths: 200,
	pathLength: 1_000,
	messageLength: 4_000,
	diffChars: 512 * 1024,
	logEntries: 50,
} as const;

export type DebugAdapterKind =
	| "node"
	| "bun"
	| "typescript"
	| "python"
	| "go"
	| "rust"
	| "dotnet"
	| "php"
	| "java"
	| "ruby"
	| "lldb"
	| "dap"
	| "shell";

export type DebugRequestKind = "launch" | "attach";

export type DebugAutoReason = "test" | "entrypoint" | "framework" | "script";

export interface DebugConfiguration {
	id: string;
	name: string;
	type: DebugAdapterKind;
	request: DebugRequestKind;
	program?: string;
	command?: string;
	args?: string[];
	cwd?: string;
	env?: Record<string, string>;
	port?: number;
	host?: string;
	stopOnEntry?: boolean;
	adapterCommand?: string;
	adapterArgs?: string[];
	compounds?: string[];
	detected?: boolean;
	framework?: string;
	autoReason?: DebugAutoReason;
}

export interface DebugAdapterAvailability {
	type: DebugAdapterKind;
	available: boolean;
	binaryPath?: string;
	installHint: string;
}

export interface DebugBreakpoint {
	id: string;
	path: string;
	line: number;
	enabled: boolean;
	condition?: string;
	logMessage?: string;
	verified?: boolean;
	message?: string;
}

export interface DebugStackFrame {
	id: number;
	name: string;
	path?: string;
	line: number;
	column: number;
}

export interface DebugScope {
	name: string;
	variablesReference: number;
	expensive?: boolean;
}

export interface DebugVariable {
	name: string;
	value: string;
	type?: string;
	variablesReference: number;
}

export interface DebugOutputEntry {
	id: string;
	category: "stdout" | "stderr" | "console" | "system";
	text: string;
	at: number;
}

export type DebugSessionMode = "run" | "debug";

export type DebugSessionStatus = "idle" | "starting" | "running" | "paused" | "stopped" | "error";

export interface DebugSessionSnapshot {
	sessionId: string;
	workspaceId: string;
	configId: string;
	configName: string;
	adapterType: DebugAdapterKind;
	mode: DebugSessionMode;
	status: DebugSessionStatus;
	pausedFrame?: DebugStackFrame;
	reason?: string;
	error?: string;
	startedAt: number;
	stoppedAt?: number;
}

export interface DebugEnvironmentInfo {
	kind: "host" | "sandbox";
	sandboxMode?: "off" | "project" | "stack" | "workspace";
	container?: string;
	runSupported: boolean;
	debugSupported: boolean;
	note?: string;
}

export interface DebugEvent {
	workspaceId: string;
	sessionId: string;
	kind: "snapshot" | "output" | "breakpoints" | "terminated" | "configs";
	snapshot?: DebugSessionSnapshot;
	output?: DebugOutputEntry;
	breakpoints?: DebugBreakpoint[];
	configs?: DebugConfiguration[];
	configPath?: string;
}

export type FileExecutableMatch = "extension" | "regex";

export type FileExecutablePlacement = "default" | "sandbox" | "host";

export interface FileExecutableRule {
	/** Stable id in `.thinkrail/executables.json`. */
	id: string;
	name: string;
	description?: string;
	/** Matches every file with this extension (with or without the leading dot, case-insensitive). */
	extension?: string;
	/** Alternative to `extension`: JavaScript regex tested against the workspace-relative POSIX path. */
	regex?: string;
	/** Command template. Supports {{file}}, {{dir}}, {{name}}, {{stem}}, {{ext}} and {{absFile}}. */
	command: string;
	/** Extra arguments appended after the rendered command, split safely by the host. */
	args?: string[];
	/** Working directory template; defaults to the workspace root. Supports the same tokens. */
	cwd?: string;
	/** Environment variables for the child process. */
	env?: Record<string, string>;
	/** Where the rule runs when the sandbox is active. `default` follows the sandbox policy. */
	placement?: FileExecutablePlacement;
	enabled: boolean;
	source?: "builtin" | "user" | "ai" | "prompt";
	createdAt?: number;
	updatedAt?: number;
}

export interface FileExecutableInput {
	id?: string;
	name: string;
	description?: string;
	extension?: string;
	regex?: string;
	command: string;
	args?: string[];
	cwd?: string;
	env?: Record<string, string>;
	placement?: FileExecutablePlacement;
	enabled?: boolean;
	source?: FileExecutableRule["source"];
}

export interface FileExecutableMatchResult {
	ruleId: string;
	ruleName: string;
	file: string;
	matchedBy: FileExecutableMatch;
	commandPreview: string;
	placement: FileExecutablePlacement;
	effectivePlacement: "host" | "sandbox";
}

export interface FileExecutableDetection {
	extension: string;
	/** Every extension sharing this row's command (grouped to avoid repeated commands). */
	extensions?: string[];
	matches: number;
	executable: boolean;
	suggestedCommand?: string;
	suggestedRuleId?: string;
	/** A built-in rule already covers this extension. */
	coveredBy?: string;
}

export interface FileExecutableEnvironment {
	workspaceId: string;
	sandboxActive: boolean;
	sandboxReady: boolean;
	sandboxMode?: "off" | "project" | "stack" | "workspace";
	container?: string;
	defaultPlacement: "host" | "sandbox";
	note?: string;
}

export type FileExecutableRunStatus = "starting" | "running" | "exited" | "error" | "stopped";

export interface FileExecutableRun {
	id: string;
	workspaceId: string;
	ruleId: string;
	ruleName: string;
	file: string;
	command: string;
	cwd: string;
	placement: "host" | "sandbox";
	status: FileExecutableRunStatus;
	startedAt: number;
	finishedAt?: number;
	exitCode?: number;
	error?: string;
}

export interface FileExecutableOutputEntry {
	id: string;
	runId: string;
	stream: "stdout" | "stderr" | "system";
	text: string;
	at: number;
}

export interface FileExecutionContext {
	workspaceId: string;
	environment: FileExecutableEnvironment;
	rules: FileExecutableRule[];
	builtinRules: FileExecutableRule[];
	runs: FileExecutableRun[];
	outputByRun: Record<string, FileExecutableOutputEntry[]>;
	analysisJobs: FileExecutablePromptJob[];
}

export type FileExecutableEvent =
	| { workspaceId: string; kind: "run"; run: FileExecutableRun }
	| { workspaceId: string; kind: "output"; runId: string; output: FileExecutableOutputEntry }
	| { workspaceId: string; kind: "rules" }
	| { workspaceId: string; kind: "job"; job: FileExecutablePromptJob };

export interface FileExecutableUpdateResult {
	rule: FileExecutableRule;
	rules: FileExecutableRule[];
}

export interface FileExecutableDetectionResult {
	scannedFiles: number;
	truncated: boolean;
	detections: FileExecutableDetection[];
	environment: FileExecutableEnvironment;
}

export interface FileExecutablePromptJob {
	id: string;
	workspaceId: string;
	prompt: string;
	status: "queued" | "running" | "completed" | "failed" | "cancelled";
	createdAt: number;
	updatedAt: number;
	createdRules: number;
	updatedRules: number;
	summary?: string;
	steps?: string[];
	error?: string;
}

export interface IdeSymbolItem {
	name: string;
	kind: string;
	path: string;
	line: number;
	column?: number;
	signature?: string;
}

export interface IdeReferenceItem {
	path: string;
	line: number;
	column: number;
	preview: string;
	kind: "definition" | "implementation" | "usage";
}

export type IdeNavigationSource = "lsp" | "index";

export type IdeUsagesMode = "references" | "implementations";

/** Browser event a code lens, keybinding or context-menu action fires so the file pane opens its
 * usages popup: `detail: { workspaceId, path, line, column, mode }`. */
export const IDE_USAGES_EVENT = "thinkrail:show-usages";

export interface IdeLocation {
	path: string;
	line: number;
	column: number;
	endLine?: number;
	endColumn?: number;
	preview?: string;
}

export interface IdeLocations {
	locations: IdeLocation[];
	source: IdeNavigationSource;
}

export interface IdeHoverRange {
	startLine: number;
	startColumn: number;
	endLine: number;
	endColumn: number;
}

export interface IdeHover {
	markdown: string;
	range?: IdeHoverRange;
	location?: IdeLocation;
	source: IdeNavigationSource;
}

export interface IdeDocumentLink {
	startLine: number;
	startColumn: number;
	endLine: number;
	endColumn: number;
	targetPath: string;
	tooltip?: string;
}

export interface GitChangelist {
	id: string;
	name: string;
	paths: string[];
}

export interface GitBlameLine {
	line: number;
	commit: string;
	shortHash: string;
	author: string;
	authorTime: number;
	dateLabel: string;
	summary: string;
}

export interface GitFileCommit {
	commit: string;
	shortHash: string;
	author: string;
	date: string;
	subject: string;
	files?: string[];
}

export type GitCommitCheckState = "success" | "failure" | "pending" | "none";

export interface GitCommitCheck {
	name: string;
	app?: string;
	status: "queued" | "in_progress" | "completed" | "pending" | "waiting" | "requested";
	conclusion?:
		| "success"
		| "failure"
		| "neutral"
		| "cancelled"
		| "skipped"
		| "timed_out"
		| "action_required"
		| "stale"
		| "startup_failure";
	url?: string;
	startedAt?: string;
	completedAt?: string;
}

export interface GitCommitChecks {
	sha: string;
	state: GitCommitCheckState;
	checks: GitCommitCheck[];
}

export type RunScope = "project" | "global";
export type RunEnvironment = "sandbox" | "host";
export type RunParamType =
	| "text"
	| "textarea"
	| "number"
	| "boolean"
	| "select"
	| "autocomplete"
	| "multiselect"
	| "pairs"
	| "secret";
export type RunExecutionState = "running" | "succeeded" | "failed" | "stopped";
export type RunReportDepth = "quick" | "advanced";
export type RunReportMode = "static" | "ai";
export type RunReportFormat = "inline" | "file";
export type RunReportStatus = "generating" | "ready" | "failed";

export interface RunReportConfig {
	enabled: boolean;
	depth: RunReportDepth;
	mode: RunReportMode;
	format: RunReportFormat;
	sourceFile?: string;
	aiPrompt?: string;
	model?: string;
	thinking?: string;
	acpSelection?: AcpModelSelection;
}

export interface RunParamOption {
	label: string;
	value: string;
}

export interface RunParamCondition {
	field: string;
	equals?: string | number | boolean | null;
	notEquals?: string | number | boolean | null;
	in?: Array<string | number | boolean | null>;
	notIn?: Array<string | number | boolean | null>;
	notEmpty?: boolean;
}

export interface RunParamPairConfig {
	fromLabel?: string;
	toLabel?: string;
	fromPlaceholder?: string;
	toPlaceholder?: string;
	fromOptions?: RunParamOption[];
	toOptions?: RunParamOption[];
	displaySeparator?: string;
	allowMultiple?: boolean;
	maxItems?: number;
	outputFormat?: "json" | "delimited";
	pairSeparator?: string;
	itemSeparator?: string;
}

export interface RunParamField {
	key: string;
	title: string;
	type: RunParamType;
	placeholder?: string;
	example?: string;
	description?: string;
	defaultValue?: string | number | boolean | null;
	required?: boolean;
	options?: RunParamOption[];
	visibleWhen?: RunParamCondition | RunParamCondition[];
	searchable?: boolean;
	separator?: string;
	pairs?: RunParamPairConfig;
}

function matchesRunConditionValue(
	actual: string | number | boolean | null | undefined,
	target: string | number | boolean | null,
	separator?: string,
): boolean {
	const normalizedActual = actual === undefined ? null : actual;
	if (normalizedActual === target) return true;
	if (normalizedActual !== null && target !== null) {
		const actualStr = String(normalizedActual);
		const targetStr = String(target);
		if (actualStr === targetStr) return true;
		if (separator && actualStr.includes(separator)) {
			return actualStr
				.split(separator)
				.map((part) => part.trim())
				.includes(targetStr);
		}
	}
	return false;
}

export function isRunParamVisible(
	field: Pick<RunParamField, "visibleWhen">,
	values: Record<string, string | number | boolean | null | undefined>,
	allFields?: ReadonlyArray<Pick<RunParamField, "key" | "type" | "separator">>,
): boolean {
	if (!field.visibleWhen) return true;
	const conditions = Array.isArray(field.visibleWhen) ? field.visibleWhen : [field.visibleWhen];
	for (const cond of conditions) {
		const sourceField = allFields?.find((candidate) => candidate.key === cond.field);
		const separator =
			sourceField?.type === "multiselect" ? (sourceField.separator ?? ",") : undefined;
		const actual = values[cond.field] ?? null;
		const isEmpty = actual === null || actual === "";
		if (cond.notEmpty !== undefined && cond.notEmpty && isEmpty) return false;
		if (cond.notEmpty === false && !isEmpty) return false;
		if (cond.equals !== undefined && !matchesRunConditionValue(actual, cond.equals, separator)) {
			return false;
		}
		if (
			cond.notEquals !== undefined &&
			matchesRunConditionValue(actual, cond.notEquals, separator)
		) {
			return false;
		}
		if (
			cond.in !== undefined &&
			!cond.in.some((item) => matchesRunConditionValue(actual, item, separator))
		) {
			return false;
		}
		if (cond.notIn?.some((item) => matchesRunConditionValue(actual, item, separator))) {
			return false;
		}
	}
	return true;
}

export interface RunSubScript {
	id: string;
	title: string;
	description?: string;
	script: string;
}

export interface RunParamsSchema {
	title?: string;
	description?: string;
	subScriptField?: string;
	fields: RunParamField[];
}

export interface RunExecutionRecord {
	executionId: string;
	runId: string;
	state: RunExecutionState;
	exitCode?: number | null;
	startedAt: number;
	finishedAt?: number;
	durationMs?: number;
	environment: RunEnvironment;
	subScriptId?: string;
	paramsSummary: Record<string, string>;
	output: string;
	outputTruncated?: boolean;
	reportStatus?: RunReportStatus;
	reportMarkdown?: string;
	reportPath?: string;
	reportError?: string;
}

export interface RunDefinition {
	id: string;
	title: string;
	description: string;
	scope: RunScope;
	projectId?: string;
	environment: RunEnvironment;
	tag: string;
	script: string;
	envText: string;
	paramsSchema: RunParamsSchema | null;
	subScripts: RunSubScript[];
	reportConfig?: RunReportConfig | null;
	createdAt: number;
	updatedAt: number;
	lastRun?: Pick<
		RunExecutionRecord,
		"executionId" | "state" | "exitCode" | "startedAt" | "durationMs" | "reportStatus"
	>;
}

export interface RunListResult {
	runs: RunDefinition[];
	tags: string[];
}

export interface RunAttachment {
	id: string;
	name: string;
	mimeType: string;
	size: number;
	/** Base64 payload without data: URL prefix. */
	data: string;
}

export interface RunDraft {
	draftId: string;
	status: "generating" | "ready" | "failed";
	title: string;
	summary: string;
	scope: RunScope;
	projectId?: string;
	environment: RunEnvironment;
	tag: string;
	script: string;
	envText: string;
	paramsSchema: RunParamsSchema | null;
	subScripts: RunSubScript[];
	reportConfig?: RunReportConfig | null;
	error?: string;
	rawResponse?: string;
	activity?: string;
	steps?: string[];
	revision: number;
	updatedAt: number;
}

export interface RunOutputEvent {
	executionId: string;
	runId: string;
	stream: "stdout" | "stderr";
	chunk: string;
}

export interface RunStateEvent {
	execution: RunExecutionRecord;
}

export interface RunGenerationEvent {
	draft: RunDraft;
}
