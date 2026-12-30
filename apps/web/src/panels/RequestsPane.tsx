import {
	RiAddLine,
	RiCameraLine,
	RiChatUploadLine,
	RiCheckLine,
	RiDeleteBinLine,
	RiFileCopyLine,
	RiLockUnlockLine,
	RiMarkPenLine,
	RiPlayFill,
	RiRefreshLine,
	RiSaveLine,
	RiSendPlaneFill,
	RiShieldCheckLine,
	RiSparklingLine,
} from "@remixicon/react";
import {
	HTTP_REQUEST_LIMITS,
	type HttpBodyType,
	type HttpHistoryDetail,
	type HttpHistoryEntry,
	type HttpResponseResult,
	type SavedHttpRequest,
	WORKSPACE_TOOLS_PROTOCOL_VERSION,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { isImeComposing } from "@thinkrail/ui/keyboard";
import { cn } from "@thinkrail/ui/utils";
import { type ParseError, parse, printParseErrorCode } from "jsonc-parser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyText, randomId } from "../lib";
import { activeChatSessionId } from "../lib/activeChatSession";
import { announceMediaCapture } from "../lib/mediaCapture";
import { selectWorkspaceById, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { ConfirmDialog } from "./ConfirmDialog";
import { DebugConsoleHighlightsDialog } from "./DebugConsoleHighlightsDialog";
import {
	ansiStyleClasses,
	type ConsoleHighlightPrefs,
	defaultHttpResponseHighlightRules,
	HTTP_RESPONSE_HIGHLIGHT_STORAGE_KEY,
	highlightConsoleLine,
	highlightLineClasses,
	highlightMatchClasses,
	loadConsoleHighlightPrefs,
	saveConsoleHighlightPrefs,
} from "./debugConsoleHighlight";
import { JsonTableView, JsonTreeView, PrettyJsonView, tryParseJson } from "./JsonResponseViewer";

type AuthType = "none" | "bearer" | "basic" | "apiKey";
type RequestTab = "params" | "headers" | "body" | "auth";
type ResponseViewMode = "pretty" | "tree" | "table" | "raw";
type View = "request" | "history" | "saved";

const MAX_RESPONSE_TO_CHAT_CHARS = 24_000;

const RESPONSE_VIEW_LABELS: Record<ResponseViewMode, MessageKey> = {
	pretty: "requests.responseModePretty",
	tree: "requests.responseModeTree",
	table: "requests.responseModeTable",
	raw: "requests.responseModeRaw",
};

interface Row {
	id: string;
	key: string;
	value: string;
}

interface Draft {
	method: string;
	url: string;
	headers: Row[];
	params: Row[];
	bodyType: HttpBodyType;
	body: string;
	authType: AuthType;
	authValue: string;
	authUser: string;
	authPassword: string;
	authHeader: string;
	skipTlsVerify: boolean;
}

interface JsonIssue {
	message: string;
	line: number;
	column: number;
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

const REQUEST_TABS: Record<RequestTab, MessageKey> = {
	params: "requests.params",
	headers: "requests.headers",
	body: "requests.body",
	auth: "requests.auth",
};

const BODY_TYPES: Record<HttpBodyType, MessageKey> = {
	none: "requests.bodyNone",
	json: "requests.bodyJson",
	text: "requests.bodyText",
	urlencoded: "requests.bodyUrlencoded",
};

const AUTH_TYPES: Record<AuthType, MessageKey> = {
	none: "requests.authNone",
	bearer: "requests.authBearer",
	basic: "requests.authBasic",
	apiKey: "requests.authApiKey",
};

const VIEW_LABELS: Record<View, MessageKey> = {
	request: "requests.requestTab",
	history: "requests.history",
	saved: "requests.collections",
};

const INPUT_CLASS =
	"min-h-28 min-w-0 rounded-md border-0 bg-container-elevated-bg px-12 tr-text-ui text-text-default placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring disabled:bg-control-disabled-bg disabled:text-control-disabled-text";

function row(): Row {
	return { id: randomId("row"), key: "", value: "" };
}

function emptyDraft(): Draft {
	return {
		method: "GET",
		url: "",
		headers: [row()],
		params: [row()],
		bodyType: "none",
		body: "",
		authType: "none",
		authValue: "",
		authUser: "",
		authPassword: "",
		authHeader: "X-API-Key",
		skipTlsVerify: false,
	};
}

function pair(rows: Row[]): Record<string, string> {
	const record: Record<string, string> = {};
	for (const item of rows) {
		if (item.key.trim() !== "") record[item.key.trim()] = item.value;
	}
	return record;
}

function rowsFrom(record: Record<string, string>): Row[] {
	const entries = Object.entries(record ?? {}).filter(([, value]) => value !== "[redacted]");
	return entries.length === 0
		? [row()]
		: entries.map(([key, value]) => ({ id: randomId("row"), key, value }));
}

function bodyTypeFromHeaders(headers: Record<string, string>): HttpBodyType {
	const contentType = Object.entries(headers).find(
		([key]) => key.toLowerCase() === "content-type",
	)?.[1];
	if (!contentType) return "none";
	if (contentType.includes("json")) return "json";
	if (contentType.includes("urlencoded")) return "urlencoded";
	return "text";
}

function buildRequest(draft: Draft) {
	const headers = pair(draft.headers);
	if (draft.authType === "bearer" && draft.authValue.trim()) {
		headers.Authorization = `Bearer ${draft.authValue.trim()}`;
	} else if (draft.authType === "basic") {
		headers.Authorization = `Basic ${btoa(`${draft.authUser}:${draft.authPassword}`)}`;
	} else if (draft.authType === "apiKey" && draft.authValue.trim()) {
		headers[draft.authHeader.trim() || "X-API-Key"] = draft.authValue.trim();
	}
	return {
		method: draft.method,
		url: draft.url,
		headers,
		query: pair(draft.params),
		...(draft.bodyType === "none" ? {} : { body: draft.body, bodyType: draft.bodyType }),
		...(draft.skipTlsVerify ? { skipTlsVerify: true } : {}),
	};
}

function statusTone(status: number): string {
	if (status === 0) return "text-feedback-error";
	if (status >= 200 && status < 300) return "text-feedback-success";
	if (status >= 300 && status < 400) return "text-primary";
	if (status >= 400 && status < 500) return "text-feedback-warning";
	return "text-feedback-error";
}

function contentTypeOf(headers: Record<string, string>): string {
	return Object.entries(headers).find(([key]) => key.toLowerCase() === "content-type")?.[1] ?? "";
}

function prettyBody(body: string, contentType: string): string {
	if (!/json/i.test(contentType)) return body;
	try {
		return JSON.stringify(JSON.parse(body), null, 2);
	} catch {
		return body;
	}
}

function formatBytes(bytes: number): string {
	if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${bytes} B`;
}

function jsonIssue(value: string): JsonIssue | null {
	if (value.trim() === "") return null;
	const errors: ParseError[] = [];
	parse(value, errors, { allowTrailingComma: false, disallowComments: true });
	const first = errors[0];
	if (!first) return null;
	const before = value.slice(0, first.offset);
	const line = before.split("\n").length;
	const column = first.offset - before.lastIndexOf("\n");
	return { message: printParseErrorCode(first.error), line, column };
}

function formatJson(value: string): string | null {
	const errors: ParseError[] = [];
	const parsed: unknown = parse(value, errors, {
		allowTrailingComma: false,
		disallowComments: true,
	});
	if (errors.length > 0) return null;
	return JSON.stringify(parsed, null, 2) ?? null;
}

async function curlFor(draft: Draft): Promise<string> {
	const request = buildRequest(draft);
	const url = new URL(request.url);
	for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
	const lines = [
		`curl -sS${request.skipTlsVerify ? " -k" : ""} -X ${request.method} '${url.toString()}'`,
	];
	for (const [key, value] of Object.entries(request.headers ?? {})) {
		lines.push(`  -H '${key}: ${value.replaceAll("'", "'\\''")}'`);
	}
	if (request.body) lines.push(`  --data '${request.body.replaceAll("'", "'\\''")}'`);
	return lines.join(" \\\n");
}

function KeyValueRows({
	rows,
	onChange,
	keyPlaceholder,
	valuePlaceholder,
	addLabel,
}: {
	rows: Row[];
	onChange: (rows: Row[]) => void;
	keyPlaceholder: string;
	valuePlaceholder: string;
	addLabel: string;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-4">
			{rows.map((item) => (
				<div key={item.id} className="flex min-w-0 items-center gap-4">
					<input
						className={cn(INPUT_CLASS, "min-h-24 flex-1")}
						value={item.key}
						placeholder={keyPlaceholder}
						onChange={(event) =>
							onChange(
								rows.map((candidate) =>
									candidate.id === item.id
										? { ...candidate, key: event.currentTarget.value }
										: candidate,
								),
							)
						}
					/>
					<input
						className={cn(INPUT_CLASS, "min-h-24 flex-[2]")}
						value={item.value}
						placeholder={valuePlaceholder}
						onChange={(event) =>
							onChange(
								rows.map((candidate) =>
									candidate.id === item.id
										? { ...candidate, value: event.currentTarget.value }
										: candidate,
								),
							)
						}
					/>
					<IconButton
						icon={RiDeleteBinLine}
						label={addLabel}
						variant="ghost"
						size="s"
						onClick={() => onChange(rows.filter((candidate) => candidate.id !== item.id))}
					/>
				</div>
			))}
			<div>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiAddLine}
					onClick={() => onChange([...rows, row()])}
				>
					{addLabel}
				</Button>
			</div>
		</div>
	);
}

export function RequestsPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const supported = protocolVersion !== null && protocolVersion >= WORKSPACE_TOOLS_PROTOCOL_VERSION;
	const [draft, setDraft] = useState<Draft>(emptyDraft);
	const [tab, setTab] = useState<RequestTab>("params");
	const [view, setView] = useState<View>("request");
	const [history, setHistory] = useState<HttpHistoryEntry[]>([]);
	const [saved, setSaved] = useState<SavedHttpRequest[]>([]);
	const [historyQuery, setHistoryQuery] = useState("");
	const [savedQuery, setSavedQuery] = useState("");
	const [response, setResponse] = useState<HttpResponseResult | null>(null);
	const [responseMode, setResponseMode] = useState<ResponseViewMode>("pretty");
	const parsedResponse = useMemo(
		() => (response ? tryParseJson(response.body) : { ok: false as const }),
		[response],
	);
	const effectiveResponseMode: ResponseViewMode = parsedResponse.ok ? responseMode : "raw";

	const copyResponseBody = async () => {
		if (!response) return;
		const text =
			parsedResponse.ok && effectiveResponseMode !== "raw"
				? parsedResponse.formatted
				: response.body;
		if (await copyText(text)) toast.success(t("requests.copiedResponse"));
		else toast.error(t("requests.copyFailed"));
	};

	const sendResponseToChat = () => {
		if (!response) return;
		const sessionId = activeChatSessionId(workspaceId);
		if (!sessionId) {
			toast.error(t("requests.noActiveChat"));
			return;
		}
		const fullBody = parsedResponse.ok ? parsedResponse.formatted : response.body;
		const truncated = fullBody.length > MAX_RESPONSE_TO_CHAT_CHARS;
		const snippet = truncated
			? `${fullBody.slice(0, MAX_RESPONSE_TO_CHAT_CHARS)}\n${t("requests.sendToChatTruncated", { limit: MAX_RESPONSE_TO_CHAT_CHARS })}`
			: fullBody;
		const lang = parsedResponse.ok ? "json" : "text";
		const header = t("requests.sendToChatNote", {
			method: draft.method,
			url: draft.url.trim() || "—",
			status: response.status || "—",
			statusText: response.statusText,
			ms: response.durationMs,
			size: formatBytes(response.sizeBytes),
		});
		announceMediaCapture({
			workspaceId,
			sessionId,
			device: "http",
			url: draft.url.trim(),
			note: `${header}\n\`\`\`${lang}\n${snippet}\n\`\`\``,
		});
		toast.success(t("requests.responseSentToChat"));
	};

	const captureVisualCard = () => {
		if (!response) return;
		const workspace = selectWorkspaceById(useAppStore.getState(), workspaceId);
		const projectId = workspace?.projectId;
		if (!projectId) return;
		const reqHeaders: Record<string, string> = {};
		for (const row of draft.headers) {
			if (row.key.trim()) reqHeaders[row.key.trim()] = row.value;
		}
		const run = async () => {
			const asset = await getTransport().request("studio.media.captureHttp", {
				projectId,
				workspaceId,
				scope: "project",
				method: draft.method,
				url: draft.url.trim(),
				status: response.status,
				statusText: response.statusText,
				durationMs: response.durationMs,
				requestHeaders: reqHeaders,
				requestBody: draft.body,
				responseHeaders: response.headers,
				responseBody: parsedResponse.ok ? parsedResponse.formatted : response.body,
			});
			toast.success(t("studio.media.httpCardSaved", { title: asset.title }));
		};
		void run().catch((err) => toast.error(errorText(err)));
	};
	const [highlightPrefs, setHighlightPrefs] = useState<ConsoleHighlightPrefs>(() =>
		loadConsoleHighlightPrefs(
			HTTP_RESPONSE_HIGHLIGHT_STORAGE_KEY,
			defaultHttpResponseHighlightRules,
		),
	);
	const [highlightsOpen, setHighlightsOpen] = useState(false);

	const updateHighlightPrefs = useCallback((next: ConsoleHighlightPrefs) => {
		setHighlightPrefs(next);
		saveConsoleHighlightPrefs(next, HTTP_RESPONSE_HIGHLIGHT_STORAGE_KEY);
	}, []);
	const [sending, setSending] = useState(false);
	const [sendFailed, setSendFailed] = useState(false);
	const [loadingList, setLoadingList] = useState(false);
	const [clearOpen, setClearOpen] = useState(false);
	const [saveName, setSaveName] = useState("");
	const [saveCollection, setSaveCollection] = useState("");
	const [savedId, setSavedId] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [urlOpen, setUrlOpen] = useState(false);
	const [urlActive, setUrlActive] = useState(0);
	const urlInput = useRef<HTMLInputElement>(null);
	const bodyRef = useRef<HTMLTextAreaElement>(null);
	const caretTarget = useRef<number | null>(null);

	const patch = (value: Partial<Draft>) => setDraft((current) => ({ ...current, ...value }));
	const bodyIssue = useMemo(
		() => (draft.bodyType === "json" ? jsonIssue(draft.body) : null),
		[draft.body, draft.bodyType],
	);

	const loadLists = useCallback(async () => {
		if (!supported) return;
		setLoadingList(true);
		try {
			const [nextHistory, nextSaved] = await Promise.all([
				getTransport().request("http.request.history", {
					workspaceId,
					limit: HTTP_REQUEST_LIMITS.historyPerWorkspace,
				}),
				getTransport().request("http.request.saved.list", { workspaceId }),
			]);
			setHistory(nextHistory);
			setSaved(nextSaved);
		} catch {}
		setLoadingList(false);
	}, [supported, workspaceId]);

	useEffect(() => {
		if (!supported) return;
		void loadLists();
	}, [loadLists, supported]);

	useEffect(() => {
		const target = caretTarget.current;
		const element = bodyRef.current;
		if (target === null || element === null) return;
		element.selectionStart = target;
		element.selectionEnd = target;
		caretTarget.current = null;
	}, [draft.body]);

	const urlOptions = useMemo(() => {
		const seen = new Set<string>();
		for (const entry of history) {
			if (entry.url) seen.add(entry.url);
		}
		for (const entry of saved) {
			if (entry.request.url) seen.add(entry.request.url);
		}
		return [...seen].slice(0, 50);
	}, [history, saved]);

	const urlSuggestions = useMemo(() => {
		const query = draft.url.trim().toLowerCase();
		return urlOptions
			.filter((url) => query === "" || url.toLowerCase().includes(query))
			.slice(0, 8);
	}, [draft.url, urlOptions]);

	const filteredHistory = useMemo(() => {
		const query = historyQuery.trim().toLowerCase();
		return history.filter(
			(entry) =>
				query === "" ||
				entry.url.toLowerCase().includes(query) ||
				entry.method.toLowerCase().includes(query),
		);
	}, [history, historyQuery]);

	const filteredSaved = useMemo(() => {
		const query = savedQuery.trim().toLowerCase();
		return saved.filter(
			(entry) =>
				query === "" ||
				entry.name.toLowerCase().includes(query) ||
				entry.collection.toLowerCase().includes(query) ||
				entry.request.url.toLowerCase().includes(query),
		);
	}, [saved, savedQuery]);

	const send = async () => {
		if (!supported || sending || draft.url.trim() === "") return;
		setSending(true);
		setSendFailed(false);
		setResponse(null);
		try {
			const result = await getTransport().request("http.request.send", {
				workspaceId,
				request: buildRequest(draft),
				source: "user",
			});
			setResponse(result);
			await loadLists();
		} catch (error) {
			setSendFailed(true);
			toast.error(errorText(error, t("requests.sendFailed")));
		}
		setSending(false);
	};

	const openDetail = async (entry: HttpHistoryEntry) => {
		try {
			const detail: HttpHistoryDetail = await getTransport().request("http.request.historyDetail", {
				workspaceId,
				id: entry.id,
			});
			setDraft({
				method: detail.method,
				url: detail.url,
				headers: rowsFrom(detail.requestHeaders),
				params: [row()],
				bodyType: bodyTypeFromHeaders(detail.requestHeaders),
				body: detail.requestBody,
				authType: "none",
				authValue: "",
				authUser: "",
				authPassword: "",
				authHeader: "X-API-Key",
				skipTlsVerify: false,
			});
			setResponse({
				id: detail.id,
				status: detail.status,
				statusText: detail.statusText,
				headers: detail.responseHeaders,
				cookies: [],
				body: detail.responseBody,
				bodyTruncated: detail.bodyTruncated,
				sizeBytes: detail.sizeBytes,
				durationMs: detail.durationMs,
				contentType: contentTypeOf(detail.responseHeaders),
				at: detail.at,
			});
			setView("request");
			setTab("params");
			setSavedId(null);
		} catch (error) {
			toast.error(errorText(error, t("requests.loadFailed")));
		}
	};

	const openSaved = (entry: SavedHttpRequest) => {
		const request = entry.request;
		setDraft({
			method: request.method,
			url: request.url,
			headers: rowsFrom(request.headers ?? {}),
			params: rowsFrom(request.query ?? {}),
			bodyType: request.bodyType ?? "none",
			body: request.body ?? "",
			authType: "none",
			authValue: "",
			authUser: "",
			authPassword: "",
			authHeader: "X-API-Key",
			skipTlsVerify: request.skipTlsVerify === true,
		});
		setSaveName(entry.name);
		setSaveCollection(entry.collection);
		setSavedId(entry.id);
		setResponse(null);
		setView("request");
		setTab("params");
	};

	const save = async () => {
		if (!supported || saving) return;
		const name = saveName.trim();
		const collection = saveCollection.trim() || t("requests.defaultCollection");
		if (name === "") return;
		const idParam = savedId ? { id: savedId } : {};
		setSaving(true);
		try {
			const record = await getTransport().request("http.request.saved.save", {
				workspaceId,
				collection,
				name,
				...idParam,
				request: buildRequest(draft),
			});
			setSaved((current) => [record, ...current.filter((entry) => entry.id !== record.id)]);
			setSaveName(record.name);
			setSavedId(record.id);
			toast.success(t("requests.savedToast"));
		} catch (error) {
			toast.error(errorText(error, t("requests.saveFailed")));
		}
		setSaving(false);
	};

	const removeSaved = async (entry: SavedHttpRequest) => {
		try {
			await getTransport().request("http.request.saved.delete", {
				workspaceId,
				id: entry.id,
			});
			setSaved((current) => current.filter((candidate) => candidate.id !== entry.id));
		} catch (error) {
			toast.error(errorText(error, t("requests.deleteFailed")));
		}
	};

	const removeHistory = async (entry: HttpHistoryEntry) => {
		try {
			await getTransport().request("http.request.historyClear", {
				workspaceId,
				id: entry.id,
			});
			setHistory((current) => current.filter((candidate) => candidate.id !== entry.id));
		} catch (error) {
			toast.error(errorText(error, t("requests.deleteFailed")));
		}
	};

	const clearHistory = async () => {
		try {
			await getTransport().request("http.request.historyClear", { workspaceId });
			setHistory([]);
		} catch (error) {
			toast.error(errorText(error, t("requests.deleteFailed")));
		}
	};

	const copyCurl = async () => {
		try {
			if (await copyText(await curlFor(draft))) toast.success(t("requests.copied"));
		} catch {
			toast.error(t("requests.copyFailed"));
		}
	};

	const chooseUrl = (url: string) => {
		patch({ url });
		setUrlOpen(false);
		urlInput.current?.focus();
	};

	const newRequest = () => {
		setDraft(emptyDraft());
		setResponse(null);
		setSavedId(null);
		setSaveName("");
		setSaveCollection("");
		setView("request");
		setTab("params");
	};

	const onUrlKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (isImeComposing(event.nativeEvent)) return;
		if (urlOpen && urlSuggestions.length > 0) {
			if (event.key === "ArrowDown") {
				event.preventDefault();
				setUrlActive((current) => (current + 1) % urlSuggestions.length);
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				setUrlActive((current) => (current - 1 + urlSuggestions.length) % urlSuggestions.length);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setUrlOpen(false);
				return;
			}
			if (event.key === "Enter") {
				const suggestion = urlSuggestions[urlActive];
				if (suggestion && suggestion !== draft.url) {
					event.preventDefault();
					chooseUrl(suggestion);
					return;
				}
			}
		}
		if (event.key === "Enter") void send();
	};

	const onBodyKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (isImeComposing(event.nativeEvent)) return;
		if (draft.bodyType !== "json") return;
		const element = event.currentTarget;
		if (element.selectionStart !== element.selectionEnd) return;
		const start = element.selectionStart;
		const next = element.value[start];
		const insertPair = (opening: string, closing: string) => {
			event.preventDefault();
			caretTarget.current = start + opening.length;
			patch({
				body: `${element.value.slice(0, start)}${opening}${closing}${element.value.slice(start)}`,
			});
		};
		if (event.key === '"' && next === '"') {
			event.preventDefault();
			element.selectionStart = start + 1;
			element.selectionEnd = start + 1;
			return;
		}
		if ((event.key === "}" && next === "}") || (event.key === "]" && next === "]")) {
			event.preventDefault();
			element.selectionStart = start + 1;
			element.selectionEnd = start + 1;
			return;
		}
		if (event.key === '"') insertPair('"', '"');
		else if (event.key === "{") insertPair("{", "}");
		else if (event.key === "[") insertPair("[", "]");
	};

	const formatBody = () => {
		const formatted = formatJson(draft.body);
		if (formatted !== null) patch({ body: formatted });
	};

	const responseHeaders = useMemo(
		() => Object.entries(response?.headers ?? {}).sort(([a], [b]) => a.localeCompare(b)),
		[response],
	);

	return (
		<div
			data-testid="requests-pane"
			className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
		>
			<header className="flex h-panel-header-row shrink-0 items-center gap-8 border-border-muted border-b bg-container-workspace-bg px-12">
				<RiSendPlaneFill className="size-16 shrink-0 text-text-muted" aria-hidden="true" />
				<h2 className="min-w-0 flex-1 truncate tr-title-compact text-text-default">
					{t("requests.title")}
				</h2>
				<Button
					variant="ghost"
					size="m"
					iconLeft={RiRefreshLine}
					disabled={!supported || loadingList}
					onClick={() => void loadLists()}
				>
					{t("requests.refresh")}
				</Button>
			</header>

			{!supported ? (
				<div className="min-h-0 min-w-0 flex-1 overflow-auto p-panel-inset">
					<p className="text-text-muted tr-text-ui">
						{protocolVersion === null ? t("requests.loading") : t("requests.hostTooOld")}
					</p>
				</div>
			) : (
				<div className="flex min-h-0 min-w-0 flex-1 flex-col">
					<div role="tablist" className="flex shrink-0 gap-2 border-border-muted border-b px-8">
						{(["request", "history", "saved"] as const).map((candidate) => {
							const count =
								candidate === "history"
									? history.length
									: candidate === "saved"
										? saved.length
										: null;
							return (
								<button
									key={candidate}
									type="button"
									role="tab"
									aria-selected={view === candidate}
									data-testid={`requests-view-${candidate}`}
									onClick={() => setView(candidate)}
									className={cn(
										"flex items-center gap-4 border-b-2 px-8 py-6 tr-text-metadata",
										view === candidate
											? "border-primary text-text-default"
											: "border-transparent text-text-muted hover:text-text-default",
									)}
								>
									{t(VIEW_LABELS[candidate])}
									{count === null ? null : (
										<span className="rounded-full bg-control-bg-selected px-4 tr-text-metadata text-text-muted">
											{count}
										</span>
									)}
								</button>
							);
						})}
						<Button variant="ghost" size="s" className="my-2 ml-auto shrink-0" onClick={newRequest}>
							{t("requests.new")}
						</Button>
					</div>

					{view === "request" ? (
						<div className="min-h-0 min-w-0 flex-1 overflow-auto p-panel-inset">
							<div className="flex min-w-0 flex-col gap-12">
								<div className="flex min-w-0 flex-wrap items-center gap-4">
									<select
										className={cn(INPUT_CLASS, "min-h-32 w-[6.5rem] shrink-0 tr-code-text")}
										value={draft.method}
										onChange={(event) => patch({ method: event.currentTarget.value })}
										aria-label={t("requests.method")}
									>
										{METHODS.map((method) => (
											<option key={method} value={method}>
												{method}
											</option>
										))}
									</select>
									<div className="relative min-w-0 flex-1">
										<input
											ref={urlInput}
											className={cn(INPUT_CLASS, "min-h-32 w-full tr-code-text")}
											value={draft.url}
											onChange={(event) => {
												patch({ url: event.currentTarget.value });
												setUrlOpen(true);
												setUrlActive(0);
											}}
											onFocus={() => {
												setUrlOpen(true);
												setUrlActive(0);
											}}
											onBlur={() => window.setTimeout(() => setUrlOpen(false), 120)}
											onKeyDown={onUrlKeyDown}
											placeholder={t("requests.urlPlaceholder")}
											aria-label={t("requests.url")}
											role="combobox"
											aria-autocomplete="list"
											aria-controls="requests-url-suggestions"
											aria-expanded={urlOpen && urlSuggestions.length > 0}
											data-testid="requests-url"
											spellCheck={false}
											maxLength={HTTP_REQUEST_LIMITS.urlLength}
										/>
										{urlOpen && urlSuggestions.length > 0 ? (
											<div
												id="requests-url-suggestions"
												role="listbox"
												aria-label={t("requests.urlSuggestions")}
												className="absolute inset-x-0 top-full z-20 mt-2 max-h-48 overflow-auto rounded-md border border-border-muted bg-container-elevated-bg shadow-lg"
											>
												{urlSuggestions.map((url, index) => (
													<button
														key={url}
														type="button"
														role="option"
														aria-selected={index === urlActive}
														onMouseDown={(event) => {
															event.preventDefault();
															chooseUrl(url);
														}}
														onMouseEnter={() => setUrlActive(index)}
														className={cn(
															"block w-full truncate px-8 py-4 text-left tr-code-text",
															index === urlActive
																? "bg-primary-subtle text-text-default"
																: "text-text-muted",
														)}
														title={url}
													>
														{url}
													</button>
												))}
											</div>
										) : null}
									</div>
									<Button
										variant="primary"
										size="m"
										iconLeft={RiPlayFill}
										loading={sending}
										disabled={sending || draft.url.trim() === ""}
										onClick={() => void send()}
										data-testid="requests-send"
									>
										{sending ? t("requests.sending") : t("requests.send")}
									</Button>
									<IconButton
										icon={RiFileCopyLine}
										label={t("requests.copyCurl")}
										variant="ghost"
										size="m"
										onClick={() => void copyCurl()}
									/>
								</div>

								<div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-border-muted border-b">
									<div className="flex min-w-0 flex-wrap gap-2">
										{(Object.keys(REQUEST_TABS) as RequestTab[]).map((candidate) => (
											<button
												key={candidate}
												type="button"
												className={cn(
													"border-b-2 px-8 py-4 tr-text-metadata",
													tab === candidate
														? "border-primary text-text-default"
														: "border-transparent text-text-muted hover:text-text-default",
												)}
												onClick={() => setTab(candidate)}
											>
												{t(REQUEST_TABS[candidate])}
											</button>
										))}
									</div>
									<button
										type="button"
										data-testid="requests-skip-tls"
										aria-pressed={draft.skipTlsVerify}
										title={t("requests.skipTlsVerifyHint")}
										onClick={() => patch({ skipTlsVerify: !draft.skipTlsVerify })}
										className={cn(
											"mb-2 flex shrink-0 items-center gap-4 rounded-sm px-6 py-2 tr-text-metadata transition-colors hover:bg-control-bg-hovered",
											draft.skipTlsVerify
												? "bg-control-bg text-feedback-warning"
												: "text-text-subtle hover:text-text-default",
										)}
									>
										{draft.skipTlsVerify ? (
											<RiLockUnlockLine className="size-12" />
										) : (
											<RiShieldCheckLine className="size-12" />
										)}
										<span>{t("requests.skipTlsVerify")}</span>
									</button>
								</div>

								<div className="min-w-0">
									{tab === "params" ? (
										<KeyValueRows
											rows={draft.params}
											onChange={(params) => patch({ params })}
											keyPlaceholder={t("requests.key")}
											valuePlaceholder={t("requests.value")}
											addLabel={t("requests.addParam")}
										/>
									) : null}
									{tab === "headers" ? (
										<KeyValueRows
											rows={draft.headers}
											onChange={(headers) => patch({ headers })}
											keyPlaceholder={t("requests.key")}
											valuePlaceholder={t("requests.value")}
											addLabel={t("requests.addHeader")}
										/>
									) : null}
									{tab === "body" ? (
										<div className="flex min-w-0 flex-col gap-4">
											<div className="flex flex-wrap items-center gap-2">
												{(Object.keys(BODY_TYPES) as HttpBodyType[]).map((candidate) => (
													<Button
														key={candidate}
														variant="ghost"
														size="s"
														selected={draft.bodyType === candidate}
														onClick={() => patch({ bodyType: candidate })}
													>
														{t(BODY_TYPES[candidate])}
													</Button>
												))}
												{draft.bodyType === "json" ? (
													<Button
														variant="ghost"
														size="s"
														iconLeft={RiSparklingLine}
														disabled={draft.body.trim() === "" || bodyIssue !== null}
														onClick={formatBody}
													>
														{t("requests.formatJson")}
													</Button>
												) : null}
											</div>
											{draft.bodyType !== "none" ? (
												<>
													<textarea
														ref={bodyRef}
														className={cn(
															INPUT_CLASS,
															"min-h-[12rem] w-full py-4 tr-code-text",
															bodyIssue ? "border-feedback-error" : "",
														)}
														value={draft.body}
														onChange={(event) => patch({ body: event.currentTarget.value })}
														onKeyDown={onBodyKeyDown}
														onBlur={() => {
															if (draft.bodyType === "json" && bodyIssue === null) formatBody();
														}}
														aria-invalid={bodyIssue !== null}
														placeholder={
															draft.bodyType === "json" ? t("requests.jsonPlaceholder") : ""
														}
														spellCheck={false}
														maxLength={HTTP_REQUEST_LIMITS.bodyChars}
													/>
													{bodyIssue ? (
														<p role="alert" className="text-feedback-error tr-text-metadata">
															{t("requests.jsonError", {
																line: bodyIssue.line,
																column: bodyIssue.column,
																message: bodyIssue.message,
															})}
														</p>
													) : draft.body.trim() !== "" && draft.bodyType === "json" ? (
														<p className="flex items-center gap-2 text-feedback-success tr-text-metadata">
															<RiCheckLine className="size-12" /> {t("requests.jsonValid")}
														</p>
													) : null}
												</>
											) : (
												<p className="text-text-muted tr-text-metadata">{t("requests.noBody")}</p>
											)}
										</div>
									) : null}
									{tab === "auth" ? (
										<div className="flex min-w-0 flex-col gap-8">
											<div className="flex flex-wrap gap-2">
												{(Object.keys(AUTH_TYPES) as AuthType[]).map((candidate) => (
													<Button
														key={candidate}
														variant="ghost"
														size="s"
														selected={draft.authType === candidate}
														onClick={() => patch({ authType: candidate })}
													>
														{t(AUTH_TYPES[candidate])}
													</Button>
												))}
											</div>
											{draft.authType === "bearer" || draft.authType === "apiKey" ? (
												<div className="flex min-w-0 flex-col gap-4">
													{draft.authType === "apiKey" ? (
														<input
															className={INPUT_CLASS}
															value={draft.authHeader}
															onChange={(event) => patch({ authHeader: event.currentTarget.value })}
															placeholder={t("requests.apiKeyHeaderPlaceholder")}
															aria-label={t("requests.authHeader")}
														/>
													) : null}
													<input
														className={INPUT_CLASS}
														type="password"
														value={draft.authValue}
														onChange={(event) => patch({ authValue: event.currentTarget.value })}
														placeholder={t("requests.authToken")}
														aria-label={t("requests.authToken")}
														autoComplete="off"
													/>
												</div>
											) : null}
											{draft.authType === "basic" ? (
												<div className="flex min-w-0 flex-wrap gap-4">
													<input
														className={cn(INPUT_CLASS, "flex-1")}
														value={draft.authUser}
														onChange={(event) => patch({ authUser: event.currentTarget.value })}
														placeholder={t("requests.authUser")}
														aria-label={t("requests.authUser")}
														autoComplete="off"
													/>
													<input
														className={cn(INPUT_CLASS, "flex-1")}
														type="password"
														value={draft.authPassword}
														onChange={(event) => patch({ authPassword: event.currentTarget.value })}
														placeholder={t("requests.authPassword")}
														aria-label={t("requests.authPassword")}
														autoComplete="off"
													/>
												</div>
											) : null}
											{draft.authType === "none" ? (
												<p className="text-text-muted tr-text-metadata">
													{t("requests.authNoneHint")}
												</p>
											) : null}
										</div>
									) : null}
								</div>

								<div className="flex min-w-0 flex-wrap items-center gap-4 border-border-muted border-t pt-8">
									<input
										className={cn(INPUT_CLASS, "min-h-28 flex-[2]")}
										value={saveName}
										onChange={(event) => setSaveName(event.currentTarget.value)}
										placeholder={t("requests.saveName")}
										aria-label={t("requests.saveName")}
										maxLength={160}
									/>
									<input
										className={cn(INPUT_CLASS, "min-h-28 flex-1")}
										value={saveCollection}
										onChange={(event) => setSaveCollection(event.currentTarget.value)}
										placeholder={t("requests.defaultCollection")}
										aria-label={t("requests.saveCollection")}
										maxLength={120}
									/>
									<Button
										variant="ghost"
										size="m"
										iconLeft={RiSaveLine}
										loading={saving}
										disabled={saving || saveName.trim() === "" || draft.url.trim() === ""}
										onClick={() => void save()}
									>
										{t("requests.save")}
									</Button>
								</div>

								{sendFailed ? (
									<p role="alert" className="text-feedback-error tr-text-metadata">
										{t("requests.sendFailed")}
									</p>
								) : null}

								<section
									aria-label={t("requests.response")}
									className="flex min-w-0 flex-col gap-8 rounded-md bg-container-elevated-bg"
								>
									<div className="flex min-w-0 flex-wrap items-center gap-8 border-border-muted border-b px-8 py-6">
										<h3 className="tr-title-compact text-text-default">{t("requests.response")}</h3>
										{response ? (
											<>
												<span
													data-testid="requests-status"
													className={cn("tr-code-text", statusTone(response.status))}
												>
													{response.status || "—"} {response.statusText}
												</span>
												<span className="text-text-subtle tr-text-metadata">
													{t("requests.timing", {
														ms: response.durationMs,
														size: formatBytes(response.sizeBytes),
													})}
												</span>
												{response.bodyTruncated ? (
													<span className="text-feedback-warning tr-text-metadata">
														{t("requests.truncated")}
													</span>
												) : null}
											</>
										) : (
											<span className="text-text-subtle tr-text-metadata">
												{t("requests.emptyResponse")}
											</span>
										)}
										<div className="ml-auto flex flex-wrap items-center gap-2">
											{response ? (
												<>
													{parsedResponse.ok ? (
														<fieldset
															aria-label={t("requests.response")}
															className="m-0 flex items-center gap-2 rounded-sm border-0 bg-control-bg p-2"
														>
															{(Object.keys(RESPONSE_VIEW_LABELS) as ResponseViewMode[]).map(
																(mode) => (
																	<button
																		key={mode}
																		type="button"
																		data-testid={`requests-response-mode-${mode}`}
																		aria-pressed={effectiveResponseMode === mode}
																		onClick={() => setResponseMode(mode)}
																		className={cn(
																			"rounded-xs px-6 py-2 tr-text-metadata transition-colors",
																			effectiveResponseMode === mode
																				? "bg-container-elevated-bg text-text-default"
																				: "text-text-subtle hover:text-text-default",
																		)}
																	>
																		{t(RESPONSE_VIEW_LABELS[mode])}
																	</button>
																),
															)}
														</fieldset>
													) : null}
													<IconButton
														size="s"
														variant="ghost"
														icon={RiFileCopyLine}
														label={t("requests.copyResponse")}
														tooltip={t("requests.copyResponse")}
														data-testid="requests-copy-response"
														onClick={() => void copyResponseBody()}
													/>
													<IconButton
														size="s"
														variant="ghost"
														icon={RiCameraLine}
														label={t("studio.media.captureHttp")}
														tooltip={t("studio.media.captureHttp")}
														onClick={captureVisualCard}
													/>
													<IconButton
														size="s"
														variant="ghost"
														icon={RiChatUploadLine}
														label={t("requests.sendToChat")}
														tooltip={t("requests.sendToChat")}
														data-testid="requests-send-to-chat"
														onClick={sendResponseToChat}
													/>
												</>
											) : null}
											<IconButton
												size="s"
												variant="ghost"
												selected={highlightsOpen || highlightPrefs.enabled}
												icon={RiMarkPenLine}
												label={t("debug.highlights.button")}
												tooltip={t("debug.highlights.button")}
												data-testid="requests-highlights-toggle"
												onClick={() => setHighlightsOpen(true)}
											/>
										</div>
									</div>
									{response ? (
										<div className="min-w-0 px-8 pb-8">
											{parsedResponse.ok && effectiveResponseMode === "pretty" ? (
												<PrettyJsonView formatted={parsedResponse.formatted} />
											) : parsedResponse.ok && effectiveResponseMode === "tree" ? (
												<JsonTreeView value={parsedResponse.value} />
											) : parsedResponse.ok && effectiveResponseMode === "table" ? (
												<JsonTableView value={parsedResponse.value} />
											) : (
												<div className="max-h-[26rem] min-w-0 overflow-auto rounded-sm bg-sunken p-8 tr-code-text text-text-default">
													{prettyBody(response.body, response.contentType)
														.split("\n")
														.map((line, idx) => {
															const highlighted = highlightConsoleLine(
																line,
																highlightPrefs.rules,
																highlightPrefs.enabled,
															);
															return (
																<pre
																	key={`${idx}-${line.slice(0, 24)}`}
																	className={cn(
																		"whitespace-pre-wrap break-words rounded-xs px-4 py-2 tr-code-text transition-colors hover:bg-control-bg-hovered",
																		highlighted.lineRule
																			? highlightLineClasses(highlighted.lineRule)
																			: "text-text-default",
																	)}
																>
																	{highlighted.segments.map((seg, segIdx) => {
																		const classes = cn(
																			ansiStyleClasses(seg.ansi),
																			seg.highlight ? highlightMatchClasses(seg.highlight) : "",
																		);
																		return classes ? (
																			<span key={segIdx} className={classes}>
																				{seg.text}
																			</span>
																		) : (
																			seg.text
																		);
																	})}
																</pre>
															);
														})}
												</div>
											)}
											{responseHeaders.length > 0 ? (
												<details className="mt-8">
													<summary className="cursor-pointer text-text-muted tr-text-metadata">
														{t("requests.responseHeaders")} ({responseHeaders.length})
													</summary>
													<dl className="mt-4 grid min-w-0 grid-cols-[minmax(8rem,auto)_1fr] gap-x-8 gap-y-2">
														{responseHeaders.map(([key, value]) => (
															<div key={key} className="contents">
																<dt className="truncate tr-code-text text-text-muted">{key}</dt>
																<dd className="break-all tr-code-text text-text-default">
																	{value}
																</dd>
															</div>
														))}
													</dl>
												</details>
											) : null}
											{response.cookies.length > 0 ? (
												<p className="mt-8 text-text-subtle tr-text-metadata">
													{t("requests.cookies", { count: response.cookies.length })}
												</p>
											) : null}
										</div>
									) : null}
								</section>
							</div>
						</div>
					) : view === "history" ? (
						<div className="min-h-0 min-w-0 flex-1 overflow-auto">
							<div className="flex min-w-0 flex-wrap items-center gap-4 border-border-muted border-b p-8">
								<input
									className={cn(INPUT_CLASS, "min-h-28 flex-1")}
									value={historyQuery}
									onChange={(event) => setHistoryQuery(event.currentTarget.value)}
									placeholder={t("requests.searchHistory")}
									aria-label={t("requests.searchHistory")}
								/>
								{history.length > 0 ? (
									<Button variant="ghost" size="m" tone="danger" onClick={() => setClearOpen(true)}>
										{t("requests.clear")}
									</Button>
								) : null}
							</div>
							{filteredHistory.length === 0 ? (
								<p className="p-12 text-text-muted tr-text-metadata">
									{history.length === 0 ? t("requests.emptyHistory") : t("requests.emptySearch")}
								</p>
							) : (
								<div className="flex min-w-0 flex-col">
									{filteredHistory.map((entry) => (
										<div
											key={entry.id}
											className="flex min-w-0 items-center gap-4 border-border-muted border-b px-8 py-4 last:border-b-0 hover:bg-control-bg-hovered"
										>
											<span className="w-40 shrink-0 tr-code-text text-text-muted">
												{entry.method}
											</span>
											<button
												type="button"
												className="min-w-0 flex-1 truncate text-left tr-text-metadata hover:text-primary"
												onClick={() => void openDetail(entry)}
												title={entry.url}
											>
												{entry.url}
											</button>
											<span className={cn("shrink-0 tr-text-metadata", statusTone(entry.status))}>
												{entry.status || "—"}
											</span>
											<span className="shrink-0 text-text-subtle tr-text-metadata">
												{t("requests.timing", {
													ms: entry.durationMs,
													size: formatBytes(entry.sizeBytes),
												})}
											</span>
											<IconButton
												icon={RiDeleteBinLine}
												label={t("requests.deleteEntry")}
												variant="ghost"
												size="s"
												onClick={() => void removeHistory(entry)}
											/>
										</div>
									))}
								</div>
							)}
						</div>
					) : (
						<div className="min-h-0 min-w-0 flex-1 overflow-auto">
							<div className="border-border-muted border-b p-8">
								<input
									className={cn(INPUT_CLASS, "min-h-28 w-full")}
									value={savedQuery}
									onChange={(event) => setSavedQuery(event.currentTarget.value)}
									placeholder={t("requests.searchSaved")}
									aria-label={t("requests.searchSaved")}
								/>
							</div>
							{filteredSaved.length === 0 ? (
								<p className="p-12 text-text-muted tr-text-metadata">
									{saved.length === 0 ? t("requests.emptySaved") : t("requests.emptySearch")}
								</p>
							) : (
								<div className="flex min-w-0 flex-col">
									{filteredSaved.map((entry) => (
										<div
											key={entry.id}
											className="flex min-w-0 items-center gap-4 border-border-muted border-b px-8 py-4 last:border-b-0 hover:bg-control-bg-hovered"
										>
											<span className="w-32 shrink-0 truncate text-text-subtle tr-text-metadata">
												{entry.collection}
											</span>
											<button
												type="button"
												className="min-w-0 flex-1 truncate text-left tr-text-metadata hover:text-primary"
												onClick={() => openSaved(entry)}
												title={entry.request.url}
											>
												{entry.name}
											</button>
											<span className="shrink-0 tr-code-text text-text-subtle">
												{entry.request.method}
											</span>
											<IconButton
												icon={RiDeleteBinLine}
												label={t("requests.delete")}
												variant="ghost"
												size="s"
												onClick={() => void removeSaved(entry)}
											/>
										</div>
									))}
								</div>
							)}
						</div>
					)}
				</div>
			)}

			<DebugConsoleHighlightsDialog
				open={highlightsOpen}
				onOpenChange={setHighlightsOpen}
				prefs={highlightPrefs}
				onChange={updateHighlightPrefs}
				defaultRules={defaultHttpResponseHighlightRules}
				testId="requests-highlights-modal"
			/>

			<ConfirmDialog
				open={clearOpen}
				onOpenChange={setClearOpen}
				title={t("requests.clearTitle")}
				description={t("requests.clearDescription")}
				confirmLabel={t("requests.clear")}
				destructive
				confirmTestId="requests-clear-confirm"
				onConfirm={() => void clearHistory()}
			/>
		</div>
	);
}
