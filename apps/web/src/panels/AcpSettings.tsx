import {
	RiAddLine,
	RiArrowDownSLine,
	RiArrowRightSLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiEditLine,
	RiExternalLinkLine,
	RiFileCopyLine,
	RiLoginBoxLine,
	RiLogoutBoxRLine,
	RiRefreshLine,
	RiShieldCheckLine,
	RiStore2Line,
	RiTerminalBoxLine,
	RiToolsLine,
} from "@remixicon/react";
import type {
	AcpAuthMethodSummary,
	AcpAuthStatusEvent,
	AcpClientCheckResult,
	AcpClientConfig,
	AcpConfigOption,
	AcpStoreCatalog,
	AcpStoreEntry,
} from "@thinkrail/contracts";
import {
	ACP_AUTH_PROTOCOL_VERSION,
	ACP_MODEL_CATALOG_PROTOCOL_VERSION,
	ACP_START_TIMEOUT_MAX_MS,
	ACP_START_TIMEOUT_MIN_MS,
	ACP_START_TIMEOUT_PROTOCOL_VERSION,
	ACP_STORE_PROTOCOL_VERSION,
	isAcpClientCatalog,
	isAcpClientConfig,
	isAcpStartTimeoutMs,
	WS_CHANNELS,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Switch } from "@thinkrail/ui/switch";
import { Textarea } from "@thinkrail/ui/textarea";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { CLAUDE_USAGE_URL } from "@/chat/assistantFailure";
import { SettingsNotice } from "@/settingsKit";
import { toast, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import { fileName, isRecord } from "../lib/utils";
import { AcpStorePanel, formatHostOsLabel } from "./AcpStorePanel";

const AcpAuthTerminal = lazy(() => import("./AcpAuthTerminal"));

const INPUT_CLASS =
	"h-32 w-full min-w-0 rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus:border-control-border-active focus-visible:focus-ring";

interface AcpFormDraft {
	mode: "add" | "edit";
	originalId?: string;
	id: string;
	name: string;
	command: string;
	argsText: string;
	enabled: boolean;
}

interface AcpLiveAuthState {
	step?: "connecting" | "waiting-browser" | "verifying";
	url?: string;
	code?: string;
}

type AcpLogoutFeedback = {
	kind: "success" | "unsupported" | "failed";
	clientName: string;
};

const ACP_PRESETS: ReadonlyArray<{
	labelKey: MessageKey;
	id: string;
	name: string;
	command: string;
	args: string[];
}> = [
	{
		labelKey: "settings.acp.presetAntigravityCli",
		id: "antigravity",
		name: "Antigravity",
		command: "agy",
		args: ["acp"],
	},
	{
		labelKey: "settings.acp.presetAntigravityAdapter",
		id: "antigravity",
		name: "Antigravity",
		command: "antigravity-acp",
		args: [],
	},
	{
		labelKey: "settings.acp.presetOpenCode",
		id: "opencode",
		name: "OpenCode",
		command: "opencode",
		args: ["acp"],
	},
	{
		labelKey: "settings.acp.presetClaude",
		id: "claude",
		name: "Claude Agent",
		command: "claude-agent-acp",
		args: [],
	},
	{
		labelKey: "settings.acp.presetDroid",
		id: "droid",
		name: "Droid",
		command: "droid",
		args: ["exec", "--output-format", "acp"],
	},
	{
		labelKey: "settings.acp.presetCustom",
		id: "",
		name: "",
		command: "",
		args: [],
	},
];

function catalogJson(value: unknown): string {
	return JSON.stringify(value, null, 2);
}

function formatQuotaReset(raw: string): string {
	const ms = Date.parse(raw);
	if (Number.isNaN(ms)) return raw;
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(ms));
}

function quotaRemainingClass(remaining: string): string {
	const pct = Number.parseInt(remaining, 10);
	if (Number.isNaN(pct) || pct >= 50) return "text-feedback-success";
	if (pct >= 20) return "text-feedback-warning";
	return "text-feedback-error";
}

function quotaWindowBadge(window: string): string | null {
	if (/five\s*hour|5\s*h/i.test(window)) return "5h";
	if (/weekly|week/i.test(window)) return "7d";
	return null;
}

function parseCatalogDraft(raw: string): { parsed: AcpClientConfig[] | null; valid: boolean } {
	try {
		const value: unknown = JSON.parse(raw);
		if (isAcpClientCatalog(value)) return { parsed: value, valid: true };
		return { parsed: null, valid: false };
	} catch {
		return { parsed: null, valid: false };
	}
}

function slugifyClientId(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^[^a-z0-9]+|-+$/g, "")
		.slice(0, 64);
}

function uniqueClientId(base: string, existing: readonly AcpClientConfig[]): string {
	const cleanBase = slugifyClientId(base) || "acp-agent";
	const used = new Set(existing.map((c) => c.id));
	if (!used.has(cleanBase)) return cleanBase;
	let suffix = 2;
	while (used.has(`${cleanBase}-${suffix}`)) suffix++;
	return `${cleanBase}-${suffix}`;
}

function isAcpAuthStatusEvent(value: unknown): value is AcpAuthStatusEvent {
	if (!isRecord(value) || typeof value.clientId !== "string") return false;
	if (value.type === "status") {
		return (
			value.step === "connecting" || value.step === "waiting-browser" || value.step === "verifying"
		);
	}
	if (value.type === "url") {
		return typeof value.url === "string";
	}
	return false;
}

function checkFailureKey(client: AcpClientConfig, result: AcpClientCheckResult): MessageKey {
	const executable = fileName(client.command);
	if (executable === "agy" && !client.args.includes("acp") && result.issue !== "executable") {
		return "settings.acp.antigravityCliNotAcp";
	}
	if (
		client.id === "antigravity" &&
		executable === "antigravity-acp" &&
		result.issue === "executable"
	) {
		return "settings.acp.antigravityAdapterMissing";
	}
	if (result.issue === "executable") return "settings.acp.checkExecutableFailed";
	if (result.issue === "protocol") return "settings.acp.checkProtocolFailed";
	if (result.issue === "timeout") return "settings.acp.checkTimeout";
	return "settings.acp.checkFailed";
}

async function persistAcpSettings(config: {
	acpClients: AcpClientConfig[];
	acpStartTimeoutMs?: number;
}): Promise<boolean> {
	try {
		await getTransport().request("settings.update", { config });
		return true;
	} catch {
		return false;
	}
}

async function requestClientLogout(
	clientId: string,
): Promise<"success" | "unsupported" | "failed"> {
	try {
		const res = await getTransport().request("acp.client.logout", { clientId });
		if (res.ok) return "success";
		return res.supported ? "failed" : "unsupported";
	} catch {
		return "failed";
	}
}

export function AcpSettings() {
	const t = useT();
	const clients = useAppStore((state) => state.acpClients);
	const acpStartTimeoutMs = useAppStore((state) => state.acpStartTimeoutMs);
	const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const canListModels =
		protocolVersion !== null && protocolVersion >= ACP_MODEL_CATALOG_PROTOCOL_VERSION;
	const canLoginInline = protocolVersion !== null && protocolVersion >= ACP_AUTH_PROTOCOL_VERSION;
	const canConfigureStartTimeout =
		protocolVersion !== null && protocolVersion >= ACP_START_TIMEOUT_PROTOCOL_VERSION;
	const canUseStore = protocolVersion !== null && protocolVersion >= ACP_STORE_PROTOCOL_VERSION;
	const savedStartTimeoutSeconds = Math.round(acpStartTimeoutMs / 1000);
	const minStartTimeoutSeconds = Math.ceil(ACP_START_TIMEOUT_MIN_MS / 1000);
	const maxStartTimeoutSeconds = Math.floor(ACP_START_TIMEOUT_MAX_MS / 1000);
	const [draft, setDraft] = useState(() => catalogJson(clients));
	const [startTimeoutDraft, setStartTimeoutDraft] = useState(() =>
		String(savedStartTimeoutSeconds),
	);
	const [saving, setSaving] = useState(false);
	const [checkingId, setCheckingId] = useState<string | null>(null);
	const [loggingOutId, setLoggingOutId] = useState<string | null>(null);
	const [authenticating, setAuthenticating] = useState<{
		clientId: string;
		methodId: string;
	} | null>(null);
	const [authTerminal, setAuthTerminal] = useState<{
		clientId: string;
		methodId: string;
		workspaceId?: string;
	} | null>(null);
	const [authResults, setAuthResults] = useState<Record<string, "success" | "failed">>({});
	const [authLive, setAuthLive] = useState<Record<string, AcpLiveAuthState>>({});
	const [logoutFeedback, setLogoutFeedback] = useState<Record<string, AcpLogoutFeedback>>({});
	const [checkResults, setCheckResults] = useState<Record<string, AcpClientCheckResult>>({});
	const [loadingModelsId, setLoadingModelsId] = useState<string | null>(null);
	const [modelCatalogs, setModelCatalogs] = useState<
		Record<string, { workspaceId: string; options: AcpConfigOption[] }>
	>({});
	const [modelCatalogErrors, setModelCatalogErrors] = useState<Record<string, string>>({});
	const [saveFailed, setSaveFailed] = useState(false);
	const [formDraft, setFormDraft] = useState<AcpFormDraft | null>(null);
	const [formError, setFormError] = useState(false);
	const [expandedAuthClients, setExpandedAuthClients] = useState<Record<string, boolean>>({});
	const [showAdvanced, setShowAdvanced] = useState(false);
	const [showStore, setShowStore] = useState(false);
	const [storeCatalog, setStoreCatalog] = useState<AcpStoreCatalog | null>(null);
	const [storeLoading, setStoreLoading] = useState(false);
	const [installingStoreId, setInstallingStoreId] = useState<string | null>(null);
	const [uninstallingStoreId, setUninstallingStoreId] = useState<string | null>(null);
	const [installingClaudeCli, setInstallingClaudeCli] = useState(false);
	const [claudeCliLoginOpen, setClaudeCliLoginOpen] = useState(false);

	const loadStoreCatalog = useCallback(
		(force = false) => {
			if (!canUseStore) return;
			setStoreLoading(true);
			void getTransport()
				.request("acp.store.list", force ? { force: true } : {})
				.then((next) => setStoreCatalog(next))
				.catch(() => {
					if (force) toast.error(t("settings.acp.storeLoadFailed"));
				})
				.finally(() => setStoreLoading(false));
		},
		[canUseStore, t],
	);

	useEffect(() => {
		void loadStoreCatalog(false);
	}, [loadStoreCatalog, clients]);

	useEffect(() => {
		setDraft(catalogJson(clients));
		setStartTimeoutDraft(String(savedStartTimeoutSeconds));
		setCheckResults({});
		setAuthenticating(null);
		setAuthTerminal(null);
		setAuthResults({});
		setAuthLive({});
		setModelCatalogs({});
		setModelCatalogErrors({});
	}, [clients, savedStartTimeoutSeconds]);

	useEffect(() => {
		if (protocolVersion === null) return;
		const enabledClients = clients.filter((c) => c.enabled);
		if (enabledClients.length === 0) return;
		let cancelled = false;
		for (const client of enabledClients) {
			void getTransport()
				.request("acp.client.check", { clientId: client.id })
				.then((result) => {
					if (!cancelled) {
						setCheckResults((current) => ({ ...current, [client.id]: result }));
					}
				})
				.catch(() => {});
		}
		return () => {
			cancelled = true;
		};
	}, [clients, protocolVersion]);

	useEffect(() => {
		return getTransport().subscribe(WS_CHANNELS.acpAuthEvent, (raw) => {
			if (!isAcpAuthStatusEvent(raw)) return;
			setAuthLive((current) => {
				const prev = current[raw.clientId] ?? {};
				if (raw.type === "status") {
					return { ...current, [raw.clientId]: { ...prev, step: raw.step } };
				}
				return {
					...current,
					[raw.clientId]: {
						...prev,
						url: raw.url,
						...(raw.code ? { code: raw.code } : {}),
					},
				};
			});
		});
	}, []);

	const { parsed, valid } = parseCatalogDraft(draft);
	const parsedStartTimeoutSeconds = /^\d+$/.test(startTimeoutDraft)
		? Number(startTimeoutDraft)
		: null;
	const startTimeoutMs =
		parsedStartTimeoutSeconds === null ? null : parsedStartTimeoutSeconds * 1000;
	const startTimeoutInvalid = startTimeoutMs === null || !isAcpStartTimeoutMs(startTimeoutMs);
	const dirty =
		draft !== catalogJson(clients) ||
		(canConfigureStartTimeout && startTimeoutDraft !== String(savedStartTimeoutSeconds));
	const busy =
		saving ||
		checkingId !== null ||
		loggingOutId !== null ||
		loadingModelsId !== null ||
		authenticating !== null ||
		authTerminal !== null ||
		installingStoreId !== null ||
		uninstallingStoreId !== null ||
		installingClaudeCli ||
		claudeCliLoginOpen;

	const storeByClientId = useMemo(() => {
		const map = new Map<string, AcpStoreEntry>();
		for (const agent of storeCatalog?.agents ?? []) {
			if (!map.has(agent.clientId)) map.set(agent.clientId, agent);
		}
		return map;
	}, [storeCatalog]);

	const missingRecommended = useMemo(() => {
		if (!storeCatalog) return [];
		const configuredIds = new Set(clients.map((c) => c.id));
		return storeCatalog.agents.filter(
			(agent) => agent.featured && !configuredIds.has(agent.clientId),
		);
	}, [clients, storeCatalog]);

	const installFromStore = (entry: AcpStoreEntry) => {
		if (busy || dirty || !canUseStore) return;
		setInstallingStoreId(entry.id);
		void getTransport()
			.request("acp.store.install", {
				registryId: entry.id,
				...(entry.preferredMethod ? { method: entry.preferredMethod } : {}),
			})
			.then((res) => {
				setStoreCatalog(res.catalog);
				toast.success(t("settings.acp.storeInstalled", { name: entry.name }));
			})
			.catch(() => {
				toast.error(t("settings.acp.storeInstallFailed", { name: entry.name }));
			})
			.finally(() => setInstallingStoreId(null));
	};

	const uninstallFromStore = (entry: AcpStoreEntry) => {
		if (busy || dirty || !canUseStore) return;
		setUninstallingStoreId(entry.id);
		void getTransport()
			.request("acp.store.uninstall", { registryId: entry.id })
			.then((catalog) => {
				setStoreCatalog(catalog);
				toast.success(t("settings.acp.storeUninstalled", { name: entry.name }));
			})
			.catch(() => {
				toast.error(t("settings.acp.storeUninstallFailed", { name: entry.name }));
			})
			.finally(() => setUninstallingStoreId(null));
	};

	const activateFromSystem = async (entry: AcpStoreEntry) => {
		if (busy || dirty) return;
		const existing = clients.find((item) => item.id === entry.clientId);
		const nextClient: AcpClientConfig = existing
			? { ...existing, enabled: true }
			: {
					id: entry.clientId,
					name: entry.name,
					command: entry.command,
					args: entry.args,
					enabled: true,
				};
		const nextList = existing
			? clients.map((item) => (item.id === entry.clientId ? nextClient : item))
			: [...clients, nextClient];
		if (!isAcpClientCatalog(nextList)) return;
		setSaving(true);
		const ok = await persistAcpSettings({ acpClients: nextList });
		setSaving(false);
		if (!ok) {
			toast.error(t("settings.acp.saveFailed"));
			return;
		}
		toast.success(t("settings.acp.activated", { name: nextClient.name }));
	};

	const installClaudeCli = () => {
		if (busy || dirty || !canUseStore) return;
		setInstallingClaudeCli(true);
		void getTransport()
			.request("acp.store.installClaudeCli", {})
			.then((catalog) => {
				setStoreCatalog(catalog);
				toast.success(t("settings.acp.claudeCliInstalled"));
			})
			.catch(() => {
				toast.error(t("settings.acp.claudeCliInstallFailed"));
			})
			.finally(() => setInstallingClaudeCli(false));
	};

	const save = async () => {
		if (
			!valid ||
			!parsed ||
			(canConfigureStartTimeout && (startTimeoutInvalid || startTimeoutMs === null)) ||
			!dirty ||
			busy
		) {
			return;
		}
		setSaving(true);
		setSaveFailed(false);
		const ok = await persistAcpSettings({
			acpClients: parsed,
			...(canConfigureStartTimeout && startTimeoutMs !== null
				? { acpStartTimeoutMs: startTimeoutMs }
				: {}),
		});
		setSaving(false);
		if (!ok) {
			setSaveFailed(true);
			toast.error(t("settings.acp.saveFailed"));
		}
	};

	const openAddForm = () => {
		setFormError(false);
		setFormDraft({
			mode: "add",
			id: uniqueClientId("antigravity", clients),
			name: "Antigravity",
			command: "agy",
			argsText: "acp",
			enabled: true,
		});
	};

	const openEditForm = (client: AcpClientConfig) => {
		setFormError(false);
		setFormDraft({
			mode: "edit",
			originalId: client.id,
			id: client.id,
			name: client.name,
			command: client.command,
			argsText: client.args.join(" "),
			enabled: client.enabled,
		});
	};

	const applyPreset = (preset: (typeof ACP_PRESETS)[number]) => {
		setFormError(false);
		setFormDraft((prev) => ({
			mode: prev?.mode ?? "add",
			...(prev?.originalId ? { originalId: prev.originalId } : {}),
			id: preset.id ? uniqueClientId(preset.id, clients) : "",
			name: preset.name,
			command: preset.command,
			argsText: preset.args.join(" "),
			enabled: true,
		}));
	};

	const submitForm = async () => {
		if (!formDraft || busy) return;
		const args = formDraft.argsText
			.trim()
			.split(/\s+/)
			.filter((part) => part.length > 0);
		const candidate: AcpClientConfig = {
			id: formDraft.id.trim(),
			name: formDraft.name.trim(),
			command: formDraft.command.trim(),
			args,
			enabled: formDraft.enabled,
		};
		const nextList =
			formDraft.mode === "edit"
				? clients.map((item) => (item.id === formDraft.originalId ? candidate : item))
				: [...clients, candidate];
		if (!isAcpClientConfig(candidate) || !isAcpClientCatalog(nextList)) {
			setFormError(true);
			return;
		}
		setFormError(false);
		setSaving(true);
		const ok = await persistAcpSettings({ acpClients: nextList });
		setSaving(false);
		if (!ok) {
			toast.error(t("settings.acp.saveFailed"));
			return;
		}
		toast.success(
			formDraft.mode === "edit"
				? t("settings.acp.updated", { name: candidate.name })
				: t("settings.acp.added", { name: candidate.name }),
		);
		setFormDraft(null);
	};

	const deleteClient = async (client: AcpClientConfig) => {
		if (busy) return;
		const nextList = clients.filter((item) => item.id !== client.id);
		setSaving(true);
		const ok = await persistAcpSettings({ acpClients: nextList });
		setSaving(false);
		if (!ok) {
			toast.error(t("settings.acp.saveFailed"));
			return;
		}
		if (formDraft?.originalId === client.id) setFormDraft(null);
		toast.success(t("settings.acp.deleted", { name: client.name }));
	};

	const toggleClientEnabled = async (client: AcpClientConfig, enabled: boolean) => {
		if (busy) return;
		const nextList = clients.map((item) => (item.id === client.id ? { ...item, enabled } : item));
		setSaving(true);
		const ok = await persistAcpSettings({ acpClients: nextList });
		setSaving(false);
		if (!ok) {
			toast.error(t("settings.acp.saveFailed"));
		}
	};

	const check = (clientId: string): Promise<AcpClientCheckResult | null> => {
		if (dirty || busy) return Promise.resolve(null);
		setCheckingId(clientId);
		setAuthResults((current) => {
			const next = { ...current };
			delete next[clientId];
			return next;
		});
		return getTransport()
			.request("acp.client.check", { clientId })
			.then((result) => {
				setCheckResults((current) => ({ ...current, [clientId]: result }));
				return result;
			})
			.catch(() => {
				const fallback: AcpClientCheckResult = { available: false, issue: "handshake" };
				setCheckResults((current) => ({
					...current,
					[clientId]: fallback,
				}));
				return fallback;
			})
			.finally(() => setCheckingId(null));
	};

	const startLogin = (client: AcpClientConfig) => {
		if (dirty || busy || !client.enabled) return;
		const existing = checkResults[client.id];
		const resolveCheck = existing ? Promise.resolve(existing) : check(client.id);
		void resolveCheck.then((current) => {
			const methods = current?.available ? (current.authMethods ?? []) : [];
			if (methods.length === 1 && methods[0] && methods[0].type !== "terminal") {
				loginWithAgent(client.id, methods[0].id);
			}
		});
	};

	const listModels = useCallback(
		(clientId: string) => {
			const workspaceId = useAppStore.getState().activeWorkspaceId;
			if (dirty || checkingId || loadingModelsId || !workspaceId || !canListModels) {
				return;
			}
			setLoadingModelsId(clientId);
			setModelCatalogErrors((current) => ({ ...current, [clientId]: "" }));
			void getTransport()
				.request("acp.client.models", { workspaceId, clientId })
				.then((options) =>
					setModelCatalogs((current) => ({
						...current,
						[clientId]: {
							workspaceId,
							options: options.filter((option) => option.category === "model"),
						},
					})),
				)
				.catch(() =>
					setModelCatalogErrors((current) => ({
						...current,
						[clientId]: workspaceId,
					})),
				)
				.finally(() => setLoadingModelsId(null));
		},
		[canListModels, checkingId, dirty, loadingModelsId],
	);

	const loginWithAgent = (clientId: string, methodId: string) => {
		if (dirty || busy) return;
		setAuthenticating({ clientId, methodId });
		setAuthLive((current) => ({ ...current, [clientId]: { step: "connecting" } }));
		setLogoutFeedback((current) => {
			const next = { ...current };
			delete next[clientId];
			return next;
		});
		setAuthResults((current) => {
			const next = { ...current };
			delete next[clientId];
			return next;
		});
		let succeeded = false;
		void getTransport()
			.request("acp.client.authenticate", { clientId, methodId }, { timeoutMs: 11 * 60 * 1000 })
			.then(() => {
				succeeded = true;
				setAuthResults((current) => ({ ...current, [clientId]: "success" }));
				toast.success(t("settings.acp.loginSucceeded"));
			})
			.catch(() => setAuthResults((current) => ({ ...current, [clientId]: "failed" })))
			.finally(() => {
				setAuthenticating(null);
				if (succeeded) {
					listModels(clientId);
					void getTransport()
						.request("acp.client.check", { clientId })
						.then((res) => setCheckResults((current) => ({ ...current, [clientId]: res })))
						.catch(() => {});
				}
			});
	};

	const cancelAgentLogin = () => {
		if (!authenticating) return;
		const clientId = authenticating.clientId;
		void getTransport()
			.request("acp.client.authenticate.cancel", { clientId })
			.catch(() => {});
	};

	const logoutClient = async (client: AcpClientConfig) => {
		if (dirty || busy || !client.enabled) return;
		setLoggingOutId(client.id);
		setLogoutFeedback((current) => {
			const next = { ...current };
			delete next[client.id];
			return next;
		});
		const outcome = await requestClientLogout(client.id);
		setLoggingOutId(null);
		setLogoutFeedback((current) => ({
			...current,
			[client.id]: { kind: outcome, clientName: client.name },
		}));
		if (outcome === "success") {
			setAuthResults((current) => {
				const next = { ...current };
				delete next[client.id];
				return next;
			});
			setAuthLive((current) => {
				const next = { ...current };
				delete next[client.id];
				return next;
			});
			setModelCatalogs((current) => {
				const next = { ...current };
				delete next[client.id];
				return next;
			});
			toast.success(t("settings.acp.logoutSucceeded", { name: client.name }));
			void getTransport()
				.request("acp.client.check", { clientId: client.id })
				.then((res) => setCheckResults((current) => ({ ...current, [client.id]: res })))
				.catch(() => {});
		} else if (outcome === "unsupported") {
			toast.info(t("settings.acp.logoutUnsupported", { name: client.name }));
		} else {
			toast.error(t("settings.acp.logoutFailed"));
		}
	};

	const showTerminalLogin = (clientId: string, methodId: string) => {
		if (dirty || busy) return;
		setLogoutFeedback((current) => {
			const next = { ...current };
			delete next[clientId];
			return next;
		});
		setAuthResults((current) => {
			const next = { ...current };
			delete next[clientId];
			return next;
		});
		setAuthTerminal({
			clientId,
			methodId,
			...(activeWorkspaceId ? { workspaceId: activeWorkspaceId } : {}),
		});
	};

	const completeTerminalLogin = useCallback(
		(success: boolean) => {
			if (!authTerminal) return;
			const { clientId } = authTerminal;
			setAuthTerminal(null);
			setAuthResults((current) => ({
				...current,
				[clientId]: success ? "success" : "failed",
			}));
			if (success) listModels(clientId);
		},
		[authTerminal, listModels],
	);

	return (
		<section data-testid="settings-acp" className="flex min-w-0 flex-col gap-16">
			<div className="flex flex-wrap items-start justify-between gap-8">
				<div className="flex min-w-0 flex-1 flex-col gap-4">
					<h3 className="tr-title-section text-text-default">{t("settings.acp.title")}</h3>
					<p className="text-text-muted tr-text-metadata">{t("settings.acp.description")}</p>
					<p className="text-text-muted tr-text-metadata">{t("settings.acp.installHint")}</p>
					{storeCatalog ? (
						<p data-testid="acp-host-os" className="text-text-subtle tr-text-metadata">
							{formatHostOsLabel(storeCatalog.host, t)}
						</p>
					) : null}
				</div>
				<div className="flex flex-wrap items-center gap-6">
					{canUseStore ? (
						<Button
							type="button"
							variant={showStore ? "primary" : "outline"}
							size="m"
							iconLeft={RiStore2Line}
							disabled={busy || dirty}
							onClick={() => {
								const next = !showStore;
								setShowStore(next);
								if (next && !storeCatalog) void loadStoreCatalog(false);
							}}
							data-testid="acp-store-toggle"
						>
							{showStore ? t("settings.acp.storeButtonClose") : t("settings.acp.storeButton")}
						</Button>
					) : null}
					<Button
						type="button"
						variant="primary"
						size="m"
						iconLeft={RiAddLine}
						disabled={busy || dirty}
						onClick={openAddForm}
						data-testid="acp-client-add"
					>
						{t("settings.acp.addClient")}
					</Button>
				</div>
			</div>

			{showStore && canUseStore ? (
				<AcpStorePanel
					catalog={storeCatalog}
					loading={storeLoading}
					busy={busy || dirty}
					installingId={installingStoreId}
					uninstallingId={uninstallingStoreId}
					onRefresh={() => void loadStoreCatalog(true)}
					onInstall={(entry) => void installFromStore(entry)}
					onUninstall={(entry) => void uninstallFromStore(entry)}
					onActivateFromSystem={(entry) => void activateFromSystem(entry)}
				/>
			) : null}

			{missingRecommended.length > 0 ? (
				<div
					data-testid="acp-recommended"
					className="flex min-w-0 flex-col gap-8 rounded-md border border-border-default bg-container-content-bg p-12"
				>
					<span className="tr-text-label-pill text-text-muted">
						{t("settings.acp.recommendedTitle")}
					</span>
					<ul className="flex min-w-0 flex-col gap-8">
						{missingRecommended.map((entry) => (
							<li
								key={entry.id}
								className="flex min-w-0 flex-wrap items-center justify-between gap-8 rounded-sm border border-border-default bg-control-bg px-12 py-8"
							>
								<div className="flex min-w-0 flex-1 flex-wrap items-center gap-8">
									<span className="tr-title-compact text-text-default">{entry.name}</span>
									<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-muted">
										{entry.installed
											? t("settings.acp.detectedPathBadge")
											: t("settings.acp.notInstalledBadge")}
									</span>
								</div>
								<div className="flex flex-wrap items-center gap-6">
									{entry.installed ? (
										<Button
											type="button"
											variant="primary"
											size="s"
											disabled={busy || dirty}
											onClick={() => void activateFromSystem(entry)}
										>
											{t("settings.acp.activate")}
										</Button>
									) : entry.preferredMethod !== null ? (
										<Button
											type="button"
											variant="primary"
											size="s"
											iconLeft={RiDownloadLine}
											disabled={busy || dirty}
											onClick={() => void installFromStore(entry)}
										>
											{installingStoreId === entry.id
												? t("settings.acp.storeInstalling")
												: t("settings.acp.installFromStore")}
										</Button>
									) : null}
								</div>
							</li>
						))}
					</ul>
				</div>
			) : null}

			<SettingsNotice variant="warning" testId="settings-acp-v2-warning">
				{t("settings.acp.v2Warning")}
			</SettingsNotice>

			{formDraft ? (
				<div
					data-testid="acp-client-form"
					className="flex min-w-0 flex-col gap-12 rounded-sm border border-border-default bg-control-bg p-12"
				>
					<div className="flex flex-wrap items-center justify-between gap-8">
						<span className="tr-title-compact text-text-default">
							{formDraft.mode === "edit"
								? t("settings.acp.editFormTitle", { name: formDraft.name || formDraft.id })
								: t("settings.acp.addFormTitle")}
						</span>
						{formDraft.mode === "add" ? (
							<div className="flex flex-wrap gap-4">
								{ACP_PRESETS.map((preset) => (
									<Button
										key={preset.labelKey}
										type="button"
										variant="outline"
										size="s"
										onClick={() => applyPreset(preset)}
									>
										{t(preset.labelKey)}
									</Button>
								))}
							</div>
						) : null}
					</div>

					<div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
						<label className="flex min-w-0 flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">
								{t("settings.acp.fieldName")}
							</span>
							<input
								type="text"
								value={formDraft.name}
								onChange={(event) => {
									const nextName = event.currentTarget.value;
									setFormError(false);
									setFormDraft((prev) =>
										prev
											? {
													...prev,
													name: nextName,
													...(prev.mode === "add" && !prev.id
														? { id: uniqueClientId(nextName, clients) }
														: {}),
												}
											: null,
									);
								}}
								data-testid="acp-form-name"
								className={INPUT_CLASS}
							/>
						</label>
						<label className="flex min-w-0 flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">{t("settings.acp.fieldId")}</span>
							<input
								type="text"
								value={formDraft.id}
								onChange={(event) => {
									setFormError(false);
									const val = event.currentTarget.value;
									setFormDraft((prev) => (prev ? { ...prev, id: val } : null));
								}}
								data-testid="acp-form-id"
								className={INPUT_CLASS}
							/>
						</label>
					</div>

					<div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
						<label className="flex min-w-0 flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">
								{t("settings.acp.fieldCommand")}
							</span>
							<input
								type="text"
								value={formDraft.command}
								onChange={(event) => {
									setFormError(false);
									const val = event.currentTarget.value;
									setFormDraft((prev) => (prev ? { ...prev, command: val } : null));
								}}
								data-testid="acp-form-command"
								className={INPUT_CLASS}
							/>
						</label>
						<label className="flex min-w-0 flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">
								{t("settings.acp.fieldArgs")}
							</span>
							<input
								type="text"
								value={formDraft.argsText}
								onChange={(event) => {
									setFormError(false);
									const val = event.currentTarget.value;
									setFormDraft((prev) => (prev ? { ...prev, argsText: val } : null));
								}}
								data-testid="acp-form-args"
								className={INPUT_CLASS}
							/>
						</label>
					</div>

					<div className="flex items-center justify-between gap-8">
						<span className="tr-text-ui text-text-default">{t("settings.acp.fieldEnabled")}</span>
						<Switch
							label={t("settings.acp.fieldEnabled")}
							checked={formDraft.enabled}
							onCheckedChange={(checked) =>
								setFormDraft((prev) => (prev ? { ...prev, enabled: checked } : null))
							}
						/>
					</div>

					{formError ? (
						<p role="alert" className="text-feedback-error tr-text-metadata">
							{t("settings.acp.formInvalid")}
						</p>
					) : null}

					<div className="flex justify-end gap-8">
						<Button
							type="button"
							variant="ghost"
							size="m"
							onClick={() => setFormDraft(null)}
							disabled={saving}
						>
							{t("common.cancel")}
						</Button>
						<Button
							type="button"
							variant="primary"
							size="m"
							disabled={saving}
							onClick={() => void submitForm()}
							data-testid="acp-form-submit"
						>
							{saving ? t("settings.acp.saving") : t("common.save")}
						</Button>
					</div>
				</div>
			) : null}

			<ul className="flex min-w-0 flex-col gap-12">
				{clients.map((client) => {
					const result = checkResults[client.id];
					const detected = storeCatalog?.detectedClients[client.id];
					const storeEntry = storeByClientId.get(client.id);
					const isClaudeClient =
						client.id === "claude" || fileName(client.command).toLowerCase().includes("claude");
					const authMethods: AcpAuthMethodSummary[] = result?.authMethods ?? [];
					const clientModelCatalog = modelCatalogs[client.id];
					const liveAuth = authLive[client.id];
					const logoutState = logoutFeedback[client.id];
					const isAuthenticatingThis = authenticating?.clientId === client.id;
					const isSignedIn = Boolean(result?.available && result.authenticated === true);
					const isReady = Boolean(
						client.enabled && result?.available && result.authenticated !== false,
					);
					const isNotInstalled = Boolean(
						(detected && !detected.installed) ||
							(result && !result.available && result.issue === "executable"),
					);
					const showAuthSection =
						canLoginInline &&
						result?.available &&
						result.authMethods &&
						(!isSignedIn ||
							expandedAuthClients[client.id] === true ||
							isAuthenticatingThis ||
							authTerminal?.clientId === client.id ||
							authResults[client.id] !== undefined);
					return (
						<li
							key={client.id}
							data-testid={`acp-client-${client.id}`}
							className="flex min-w-0 flex-col gap-12 rounded-md border border-border-default bg-control-bg px-16 py-12"
						>
							<div className="flex min-w-0 flex-col gap-8">
								<div className="flex min-w-0 items-start justify-between gap-8">
									<div className="flex min-w-0 flex-1 flex-wrap items-center gap-8">
										<span className="break-words tr-title-compact text-text-default">
											{client.name}
										</span>
										{result?.available && result.agentTitle ? (
											<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-muted">
												{result.agentVersion
													? `${result.agentTitle} v${result.agentVersion}`
													: result.agentTitle}
											</span>
										) : null}
										{isReady && !isSignedIn ? (
											<span
												data-testid={`acp-client-ready-badge-${client.id}`}
												className="inline-flex items-center gap-4 rounded-sm border border-feedback-success bg-feedback-success-subtle px-6 py-2 tr-text-metadata text-feedback-success"
											>
												<RiShieldCheckLine className="size-12 shrink-0" aria-hidden="true" />
												{t("settings.acp.readyBadge")}
											</span>
										) : null}
										{isSignedIn ? (
											<span
												data-testid={`acp-client-auth-badge-${client.id}`}
												className="inline-flex items-center gap-4 rounded-sm border border-feedback-success bg-feedback-success-subtle px-6 py-2 tr-text-metadata text-feedback-success"
											>
												<RiShieldCheckLine className="size-12 shrink-0" aria-hidden="true" />
												{result?.accountLabel
													? t("settings.acp.authActiveAccount", {
															account: result.accountLabel,
														})
													: t("settings.acp.authActive")}
											</span>
										) : null}
										{result?.available && result.authenticated === false ? (
											<span
												data-testid={`acp-client-auth-badge-${client.id}`}
												className="rounded-sm border border-feedback-warning bg-feedback-warning-subtle px-6 py-2 tr-text-metadata text-feedback-warning"
											>
												{t("settings.acp.notSignedIn")}
											</span>
										) : null}
										{!result && client.enabled ? (
											<span className="rounded-sm border border-border-default px-6 py-2 tr-text-metadata text-text-muted">
												{t("settings.acp.checking")}
											</span>
										) : null}
										{!client.enabled && detected?.installed ? (
											<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-default">
												{detected.managed
													? t("settings.acp.installedManagedBadge")
													: t("settings.acp.detectedPathBadge")}
											</span>
										) : null}
										{isNotInstalled ? (
											<span
												data-testid={`acp-client-installed-badge-${client.id}`}
												className="rounded-sm border border-border-default px-6 py-2 tr-text-metadata text-text-muted"
											>
												{t("settings.acp.notInstalledBadge")}
											</span>
										) : null}
										{!client.enabled && !isNotInstalled && !detected?.installed ? (
											<span className="rounded-sm border border-border-default px-6 py-2 tr-text-metadata text-text-muted">
												{t("settings.acp.disabledBadge")}
											</span>
										) : null}
									</div>
									<div className="flex shrink-0 items-center gap-4">
										<Switch
											label={t("settings.acp.fieldEnabled")}
											checked={client.enabled}
											disabled={busy || dirty}
											onCheckedChange={(checked) => void toggleClientEnabled(client, checked)}
										/>
										<IconButton
											size="m"
											variant="ghost"
											icon={RiEditLine}
											label={t("settings.acp.editClient")}
											tooltip={t("settings.acp.editClient")}
											disabled={dirty || busy}
											onClick={() => openEditForm(client)}
											data-testid={`acp-client-edit-${client.id}`}
										/>
										<IconButton
											size="m"
											variant="destructive"
											icon={RiDeleteBinLine}
											label={t("settings.acp.deleteClient")}
											tooltip={t("settings.acp.deleteClient")}
											disabled={dirty || busy}
											onClick={() => void deleteClient(client)}
											data-testid={`acp-client-delete-${client.id}`}
										/>
									</div>
								</div>

								<code className="block min-w-0 break-all tr-code-text text-text-subtle">
									{[client.command, ...client.args].join(" ")}
								</code>

								{isSignedIn ? (
									<div
										data-testid={`acp-client-account-${client.id}`}
										className="flex min-w-0 flex-col gap-12 rounded-sm border border-border-default bg-container-content-bg p-12"
									>
										<div className="flex flex-wrap items-center justify-between gap-8">
											<div className="flex min-w-0 flex-col gap-2">
												<span className="tr-text-label-pill text-text-muted">
													{t("settings.acp.accountHeading")}
												</span>
												<div className="flex flex-wrap items-center gap-8">
													{result?.accountLabel ? (
														<span className="tr-text-ui text-text-default">
															{result.accountLabel}
														</span>
													) : null}
													{result?.accountPlan ? (
														<span className="rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-muted">
															{t("settings.acp.planLabel")}: {result.accountPlan}
														</span>
													) : null}
												</div>
											</div>
											{result?.mcpHttpSupported ? (
												<span className="inline-flex items-center gap-4 rounded-sm border border-border-default bg-control-bg px-8 py-4 tr-text-metadata text-text-default">
													<RiToolsLine
														className="size-12 shrink-0 text-feedback-success"
														aria-hidden="true"
													/>
													{t("settings.acp.toolsBridged")}
												</span>
											) : null}
										</div>

										{result?.accountQuotas && result.accountQuotas.length > 0 ? (
											<div className="flex min-w-0 flex-col gap-6 border-border-default border-t pt-8">
												<span className="tr-text-label-pill text-text-muted">
													{t("settings.acp.quotasHeading")}
												</span>
												<div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
													{result.accountQuotas.map((quota) => {
														const windowTag = quotaWindowBadge(quota.window);
														return (
															<div
																key={`${quota.label}-${quota.window}`}
																className="flex min-w-0 flex-col gap-4 rounded-sm border border-border-default bg-control-bg px-12 py-8"
															>
																<div className="flex items-center justify-between gap-8">
																	<div className="flex min-w-0 items-center gap-6">
																		<span className="truncate tr-text-ui text-text-default">
																			{quota.label}
																		</span>
																		{windowTag ? (
																			<span className="shrink-0 rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-code-text-small text-text-muted">
																				{windowTag}
																			</span>
																		) : null}
																	</div>
																	<span
																		className={`shrink-0 tr-code-text-small ${quotaRemainingClass(quota.remaining)}`}
																	>
																		{quota.remaining}
																	</span>
																</div>
																<div className="flex flex-wrap items-center justify-between gap-4 tr-text-metadata text-text-muted">
																	<span>{quota.window}</span>
																	{quota.resetsAt ? (
																		<span>
																			{t("settings.acp.resetsAt", {
																				date: formatQuotaReset(quota.resetsAt),
																			})}
																		</span>
																	) : null}
																</div>
															</div>
														);
													})}
												</div>
											</div>
										) : isClaudeClient ? (
											<div className="flex flex-wrap items-center justify-between gap-8 border-border-default border-t pt-8">
												<a
													href={CLAUDE_USAGE_URL}
													target="_blank"
													rel="noopener noreferrer"
													className="inline-flex items-center gap-4 tr-text-metadata text-primary underline underline-offset-2"
												>
													{t("settings.acp.viewClaudeUsage")}
													<RiExternalLinkLine className="size-12 shrink-0" aria-hidden="true" />
												</a>
											</div>
										) : null}
									</div>
								) : null}

								<div className="flex flex-wrap items-center gap-6 border-border-default border-t pt-8">
									{!client.enabled && detected?.installed ? (
										<Button
											type="button"
											variant="primary"
											size="m"
											disabled={dirty || busy}
											onClick={() => void toggleClientEnabled(client, true)}
											data-testid={`acp-client-activate-${client.id}`}
										>
											{t("settings.acp.activate")}
										</Button>
									) : null}
									{isNotInstalled &&
									storeEntry &&
									storeEntry.preferredMethod !== null &&
									canUseStore ? (
										<Button
											type="button"
											variant="primary"
											size="m"
											iconLeft={RiDownloadLine}
											disabled={dirty || busy}
											onClick={() => void installFromStore(storeEntry)}
											data-testid={`acp-client-install-${client.id}`}
										>
											{installingStoreId === storeEntry.id
												? t("settings.acp.storeInstalling")
												: t("settings.acp.installFromStore")}
										</Button>
									) : null}
									<Button
										type="button"
										variant="outline"
										size="m"
										iconLeft={RiRefreshLine}
										disabled={dirty || busy || !client.enabled}
										onClick={() => void check(client.id)}
										data-testid={`acp-client-check-${client.id}`}
									>
										{checkingId === client.id
											? t("settings.acp.checking")
											: t("settings.acp.refreshStatus")}
									</Button>
									{canLoginInline && !isSignedIn ? (
										<Button
											type="button"
											variant="primary"
											size="m"
											iconLeft={RiLoginBoxLine}
											disabled={dirty || !client.enabled || busy}
											onClick={() => void startLogin(client)}
											data-testid={`acp-client-login-${client.id}`}
										>
											{t("settings.acp.login")}
										</Button>
									) : null}
									{canLoginInline && isSignedIn ? (
										<Button
											type="button"
											variant="outline"
											size="m"
											iconLeft={RiLoginBoxLine}
											disabled={dirty || !client.enabled || busy}
											onClick={() =>
												setExpandedAuthClients((prev) => ({
													...prev,
													[client.id]: !prev[client.id],
												}))
											}
										>
											{expandedAuthClients[client.id]
												? t("settings.acp.hideSignIn")
												: t("settings.acp.changeSignIn")}
										</Button>
									) : null}
									{canLoginInline && isSignedIn ? (
										<Button
											type="button"
											variant="outline"
											size="m"
											iconLeft={RiLogoutBoxRLine}
											disabled={dirty || !client.enabled || busy}
											onClick={() => void logoutClient(client)}
											data-testid={`acp-client-logout-${client.id}`}
										>
											{loggingOutId === client.id
												? t("settings.acp.loggingOut")
												: t("settings.acp.logout")}
										</Button>
									) : null}
									{canListModels ? (
										<Button
											type="button"
											variant="outline"
											size="m"
											disabled={dirty || busy || !activeWorkspaceId || !client.enabled}
											onClick={() => void listModels(client.id)}
											data-testid={`acp-client-models-button-${client.id}`}
										>
											{loadingModelsId === client.id
												? t("settings.acp.modelsLoading")
												: t("settings.acp.models")}
										</Button>
									) : null}
								</div>
							</div>
							<div className="flex min-w-0 flex-col gap-8">
								{isClaudeClient && storeCatalog ? (
									<div
										data-testid="acp-claude-companion"
										className="flex min-w-0 flex-col gap-8 rounded-sm border border-border-default bg-container-content-bg p-12"
									>
										<div className="flex flex-wrap items-center justify-between gap-8">
											<span className="tr-text-label-pill text-text-muted">
												{t("settings.acp.claudeCompanionTitle")}
											</span>
											<div className="flex flex-wrap items-center gap-6">
												<span
													className={
														storeCatalog.host.claudeCliInstalled
															? "rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-default"
															: "rounded-sm border border-feedback-warning bg-feedback-warning-subtle px-6 py-2 tr-text-metadata text-feedback-warning"
													}
												>
													{storeCatalog.host.claudeCliInstalled
														? t("settings.acp.claudeCliInstalled")
														: t("settings.acp.claudeCliMissing")}
												</span>
												{storeCatalog.host.claudeCliAuthenticated ? (
													<span className="inline-flex items-center gap-4 rounded-sm border border-feedback-success bg-feedback-success-subtle px-6 py-2 tr-text-metadata text-feedback-success">
														<RiShieldCheckLine className="size-12 shrink-0" aria-hidden="true" />
														{storeCatalog.host.claudeCliPlan
															? t("settings.acp.claudeCliSignedInPlan", {
																	plan: storeCatalog.host.claudeCliPlan,
																})
															: t("settings.acp.claudeCliSignedIn")}
													</span>
												) : null}
											</div>
										</div>
										{!storeCatalog.host.claudeCliInstalled ? (
											<div className="flex flex-wrap items-center gap-8">
												{storeCatalog.host.hasNpm ? (
													<Button
														type="button"
														variant="outline"
														size="s"
														iconLeft={RiDownloadLine}
														disabled={busy || dirty}
														onClick={() => void installClaudeCli()}
														data-testid="acp-claude-cli-install"
													>
														{installingClaudeCli
															? t("settings.acp.claudeCliInstalling")
															: t("settings.acp.claudeCliInstall")}
													</Button>
												) : (
													<p className="tr-text-metadata text-text-muted">
														{t("settings.acp.claudeCliNpmMissing")}
													</p>
												)}
											</div>
										) : !storeCatalog.host.claudeCliAuthenticated ? (
											<div className="flex flex-wrap items-center gap-8">
												<Button
													type="button"
													variant="primary"
													size="s"
													iconLeft={RiTerminalBoxLine}
													disabled={busy || dirty}
													onClick={() => setClaudeCliLoginOpen(true)}
													data-testid="acp-claude-cli-login"
												>
													{t("settings.acp.claudeCliSignIn")}
												</Button>
											</div>
										) : null}
										{claudeCliLoginOpen ? (
											<div className="flex min-w-0 flex-col gap-4">
												<Suspense
													fallback={
														<p role="status" className="tr-text-metadata text-text-muted">
															{t("settings.acp.terminalLoading")}
														</p>
													}
												>
													<AcpAuthTerminal
														clientId="claude"
														methodId="claude-cli"
														claudeCliAuth
														onExit={(success) => {
															setClaudeCliLoginOpen(false);
															void loadStoreCatalog(false);
															if (success) {
																toast.success(t("settings.acp.loginSucceeded"));
																if (client.enabled) void check(client.id);
															} else {
																toast.error(t("settings.acp.loginFailed"));
															}
														}}
													/>
												</Suspense>
												<Button
													type="button"
													variant="outline"
													size="s"
													className="self-start"
													onClick={() => setClaudeCliLoginOpen(false)}
												>
													{t("settings.acp.cancelLogin")}
												</Button>
											</div>
										) : null}
									</div>
								) : null}
								{result && !result.available ? (
									<span
										data-testid={`acp-client-status-${client.id}`}
										className="text-feedback-error tr-text-metadata"
									>
										{t(checkFailureKey(client, result))}
									</span>
								) : null}
								{logoutState ? (
									<p
										role={logoutState.kind === "failed" ? "alert" : "status"}
										data-testid={`acp-client-logout-result-${client.id}`}
										className={
											logoutState.kind === "success"
												? "text-feedback-success tr-text-metadata"
												: logoutState.kind === "unsupported"
													? "text-feedback-warning tr-text-metadata"
													: "text-feedback-error tr-text-metadata"
										}
									>
										{logoutState.kind === "success"
											? t("settings.acp.logoutSucceeded", { name: logoutState.clientName })
											: logoutState.kind === "unsupported"
												? t("settings.acp.logoutUnsupported", { name: logoutState.clientName })
												: t("settings.acp.logoutFailed")}
									</p>
								) : null}
								{showAuthSection ? (
									<div
										data-testid={`acp-client-auth-${client.id}`}
										className="flex min-w-0 flex-col gap-8 rounded-sm border border-border-default p-8"
									>
										<span className="tr-text-label-pill text-text-muted">
											{t("settings.acp.authMethodsTitle")}
										</span>
										{authMethods.length === 0 ? (
											<p className="break-words tr-text-metadata text-text-muted">
												{t("settings.acp.noAuthMethods")}
											</p>
										) : (
											<ul className="flex min-w-0 flex-col gap-8">
												{authMethods.map((method) => (
													<li
														key={method.id}
														className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
													>
														<div className="flex min-w-0 flex-col gap-2">
															<span className="break-words tr-text-ui text-text-default">
																{method.name}
															</span>
															{method.description ? (
																<span className="break-words tr-text-metadata text-text-muted">
																	{method.description}
																</span>
															) : null}
														</div>
														<Button
															type="button"
															variant="outline"
															size="m"
															disabled={dirty || !client.enabled || busy}
															onClick={() =>
																method.type === "terminal"
																	? showTerminalLogin(client.id, method.id)
																	: loginWithAgent(client.id, method.id)
															}
															data-testid={`acp-client-auth-method-${client.id}-${method.id}`}
														>
															{method.type === "terminal"
																? t("settings.acp.loginInTerminal")
																: t("settings.acp.loginWithAgent")}
														</Button>
													</li>
												))}
											</ul>
										)}
										{isAuthenticatingThis ? (
											<div className="flex min-w-0 flex-col gap-8 rounded-sm border border-border-default bg-container-content-bg p-8">
												<div className="flex flex-wrap items-center justify-between gap-4">
													<p role="status" className="tr-text-metadata text-text-default">
														{liveAuth?.step === "connecting"
															? t("settings.acp.authWaitingConnecting")
															: liveAuth?.step === "waiting-browser"
																? t("settings.acp.authWaitingBrowser")
																: t("settings.acp.loginWorking")}
													</p>
													<Button
														type="button"
														variant="outline"
														size="s"
														onClick={cancelAgentLogin}
														data-testid={`acp-client-auth-cancel-${client.id}`}
													>
														{t("settings.acp.cancelLogin")}
													</Button>
												</div>
												{liveAuth?.url ? (
													<div
														data-testid={`acp-client-auth-url-${client.id}`}
														className="flex min-w-0 flex-col gap-6 border-border-default border-t pt-8"
													>
														<span className="tr-text-metadata text-text-muted">
															{t("settings.acp.authUrlHint")}
														</span>
														<a
															href={liveAuth.url}
															target="_blank"
															rel="noopener noreferrer"
															className="break-all tr-code-text-small text-primary underline"
														>
															{liveAuth.url}
														</a>
														{liveAuth.code ? (
															<div className="flex flex-wrap items-center gap-6">
																<span className="tr-text-metadata text-text-muted">
																	{t("settings.acp.authCodeLabel")}
																</span>
																<code className="rounded-sm border border-border-default bg-control-bg px-8 py-2 tr-code-text text-text-default">
																	{liveAuth.code}
																</code>
																<Button
																	type="button"
																	size="s"
																	variant="outline"
																	iconLeft={RiFileCopyLine}
																	onClick={() => {
																		void navigator.clipboard.writeText(liveAuth.code ?? "");
																		toast.success(t("settings.acp.codeCopied"));
																	}}
																>
																	{t("settings.acp.authCopyCode")}
																</Button>
															</div>
														) : null}
														<div className="flex flex-wrap items-center gap-6">
															<Button
																type="button"
																size="s"
																variant="primary"
																iconLeft={RiExternalLinkLine}
																onClick={() =>
																	window.open(liveAuth.url, "_blank", "noopener,noreferrer")
																}
															>
																{t("settings.acp.authOpenUrl")}
															</Button>
															<Button
																type="button"
																size="s"
																variant="outline"
																iconLeft={RiFileCopyLine}
																onClick={() => {
																	void navigator.clipboard.writeText(liveAuth.url ?? "");
																	toast.success(t("settings.acp.urlCopied"));
																}}
															>
																{t("settings.acp.authCopyUrl")}
															</Button>
														</div>
													</div>
												) : liveAuth?.step === "waiting-browser" ? (
													<p className="tr-text-metadata text-text-muted">
														{t("settings.acp.authWaitingNoUrlHint")}
													</p>
												) : null}
											</div>
										) : null}
										{authTerminal?.clientId === client.id ? (
											<div className="flex min-w-0 flex-col gap-4">
												<Suspense
													fallback={
														<p role="status" className="tr-text-metadata text-text-muted">
															{t("settings.acp.terminalLoading")}
														</p>
													}
												>
													<AcpAuthTerminal
														clientId={client.id}
														methodId={authTerminal.methodId}
														{...(authTerminal.workspaceId
															? { workspaceId: authTerminal.workspaceId }
															: {})}
														onExit={completeTerminalLogin}
													/>
												</Suspense>
												<Button
													type="button"
													variant="outline"
													size="s"
													className="self-start"
													onClick={() => setAuthTerminal(null)}
													data-testid={`acp-client-auth-terminal-cancel-${client.id}`}
												>
													{t("settings.acp.cancelLogin")}
												</Button>
											</div>
										) : null}
										{authResults[client.id] ? (
											<p
												role={authResults[client.id] === "failed" ? "alert" : "status"}
												data-testid={`acp-client-auth-result-${client.id}`}
												className={
													authResults[client.id] === "success"
														? "text-feedback-success tr-text-metadata"
														: "text-feedback-error tr-text-metadata"
												}
											>
												{authResults[client.id] === "success"
													? t("settings.acp.loginSucceeded")
													: t("settings.acp.loginFailed")}
											</p>
										) : null}
									</div>
								) : null}
								{modelCatalogErrors[client.id] === activeWorkspaceId ? (
									<span
										role="alert"
										data-testid={`acp-client-models-error-${client.id}`}
										className="text-feedback-error tr-text-metadata"
									>
										{t("settings.acp.modelsFailed")}
									</span>
								) : null}
								{clientModelCatalog?.workspaceId === activeWorkspaceId ? (
									<div
										data-testid={`acp-client-models-${client.id}`}
										className="flex min-w-0 flex-col gap-8 rounded-sm border border-border-default p-8"
									>
										<span className="tr-text-label-pill text-text-muted">
											{t("settings.acp.modelsTitle")}
										</span>
										{clientModelCatalog.options.length === 0 ? (
											<p className="break-words tr-text-metadata text-text-muted">
												{t("settings.acp.modelsEmpty")}
											</p>
										) : (
											<ul className="flex min-w-0 flex-col gap-8">
												{clientModelCatalog.options.map((option) => (
													<li
														key={option.id}
														className="flex min-w-0 flex-col gap-6 rounded-sm bg-container-content-bg p-12"
													>
														<span className="break-words text-text-default tr-text-metadata">
															{option.name}
														</span>
														<div className="flex min-w-0 flex-wrap gap-6">
															{option.options.map(({ value, name }) => (
																<span
																	key={value}
																	className="max-w-full break-words rounded-sm border border-border-default bg-control-bg px-8 py-4 text-text-default tr-text-metadata"
																>
																	{name || value}
																</span>
															))}
														</div>
													</li>
												))}
											</ul>
										)}
									</div>
								) : null}
							</div>
						</li>
					);
				})}
			</ul>

			<div className="flex min-w-0 flex-col gap-8 border-border-default border-t pt-12">
				<button
					type="button"
					onClick={() => setShowAdvanced((prev) => !prev)}
					className="flex items-center gap-6 self-start tr-text-ui text-text-muted hover:text-text-default focus-visible:focus-ring"
				>
					{showAdvanced || dirty ? (
						<RiArrowDownSLine className="size-16 shrink-0" aria-hidden="true" />
					) : (
						<RiArrowRightSLine className="size-16 shrink-0" aria-hidden="true" />
					)}
					<span>{t("settings.acp.advancedToggle")}</span>
				</button>

				{showAdvanced || dirty ? (
					<div className="flex min-w-0 flex-col gap-12 rounded-sm border border-border-default bg-control-bg p-12">
						{canConfigureStartTimeout ? (
							<div className="flex min-w-0 flex-col gap-4">
								<label htmlFor="acp-start-timeout" className="tr-text-ui text-text-default">
									{t("settings.acp.startTimeoutLabel")}
								</label>
								<p id="acp-start-timeout-hint" className="text-text-muted tr-text-metadata">
									{t("settings.acp.startTimeoutHint")}
								</p>
								<input
									id="acp-start-timeout"
									type="number"
									min={minStartTimeoutSeconds}
									max={maxStartTimeoutSeconds}
									step={1}
									inputMode="numeric"
									value={startTimeoutDraft}
									aria-invalid={startTimeoutInvalid}
									aria-describedby={
										startTimeoutInvalid
											? "acp-start-timeout-hint acp-start-timeout-error"
											: "acp-start-timeout-hint"
									}
									disabled={busy}
									onChange={(event) => {
										setStartTimeoutDraft(event.currentTarget.value);
										setSaveFailed(false);
									}}
									data-testid="acp-start-timeout-input"
									data-settings-draft-input
									className="h-32 w-80 rounded-sm border border-control-border-default bg-container-content-bg px-8 tr-text-ui text-text-default focus:border-control-border-active focus-visible:focus-ring aria-invalid:border-feedback-error"
								/>
								{startTimeoutInvalid ? (
									<p
										id="acp-start-timeout-error"
										role="alert"
										className="text-feedback-error tr-text-metadata"
									>
										{t("settings.acp.startTimeoutInvalid", {
											min: minStartTimeoutSeconds,
											max: maxStartTimeoutSeconds,
										})}
									</p>
								) : null}
							</div>
						) : null}

						<div className="flex min-w-0 flex-col gap-8">
							<label htmlFor="acp-clients-json" className="tr-text-ui text-text-default">
								{t("settings.acp.jsonLabel")}
							</label>
							<p id="acp-clients-json-hint" className="text-text-muted tr-text-metadata">
								{t("settings.acp.jsonHint")}
							</p>
							<SettingsNotice variant="warning" testId="settings-acp-args-security">
								{t("settings.acp.argsSecurityHint")}
							</SettingsNotice>
							<Textarea
								id="acp-clients-json"
								data-testid="acp-clients-json"
								data-settings-draft-input
								aria-describedby="acp-clients-json-hint"
								aria-invalid={!valid}
								rows={8}
								value={draft}
								spellCheck={false}
								disabled={busy}
								onChange={(event) => {
									setDraft(event.currentTarget.value);
									setSaveFailed(false);
								}}
								className="min-h-128 w-full min-w-0 resize-y px-8 py-8 tr-code-text"
							/>
							{!valid ? (
								<p role="alert" className="text-feedback-error tr-text-metadata">
									{t("settings.acp.invalidJson")}
								</p>
							) : null}
							{saveFailed ? (
								<p role="alert" className="text-feedback-error tr-text-metadata">
									{t("settings.acp.saveFailed")}
								</p>
							) : null}
						</div>

						<p className="text-text-muted tr-text-metadata">{t("settings.acp.modelCatalogHint")}</p>

						<div className="flex justify-end">
							<Button
								type="button"
								variant="primary"
								size="m"
								disabled={!valid || startTimeoutInvalid || !dirty || busy}
								onClick={() => void save()}
								data-testid="acp-clients-save"
							>
								{saving ? t("settings.acp.saving") : t("settings.acp.save")}
							</Button>
						</div>
					</div>
				) : null}
			</div>
		</section>
	);
}
