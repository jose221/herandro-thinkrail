import {
	RiAddLine,
	RiCheckLine,
	RiDeleteBinLine,
	RiEditLine,
	RiErrorWarningLine,
	RiHistoryLine,
	RiKey2Line,
	RiLockLine,
	RiPlayFill,
	RiRefreshLine,
	RiRouteLine,
	RiServerLine,
	RiShieldCheckLine,
	RiShieldKeyholeLine,
	RiStopFill,
	RiTerminalBoxLine,
} from "@remixicon/react";
import {
	SSH_PROTOCOL_VERSION,
	type SshAuditEntry,
	type SshAuthMethod,
	type SshExecResult,
	type SshHost,
	type SshHostInput,
	type SshPolicy,
	type SshTestResult,
	type SshTunnelStatus,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { randomId } from "../lib";
import { toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { ConfirmDialog } from "./ConfirmDialog";

type Tab = "hosts" | "console" | "audit";

interface BridgeDraft {
	id: string;
	localPort: string;
	remoteHost: string;
	remotePort: string;
	label: string;
}

interface HostFormDraft {
	id?: string;
	alias: string;
	host: string;
	port: string;
	username: string;
	auth: SshAuthMethod;
	identityFile: string;
	secret: string;
	clearSecret: boolean;
	hasSecret: boolean;
	policy: SshPolicy;
	allowedCommandsText: string;
	allowAgentTunnels: boolean;
	forwards: BridgeDraft[];
	socksPort: string;
	autoReconnect: boolean;
	checkIntervalSec: string;
}

const INPUT_CLASS =
	"h-control-m w-full min-w-0 rounded-md border border-transparent bg-control-bg px-8 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-elevated-bg focus-visible:focus-ring disabled:cursor-not-allowed disabled:bg-control-disabled-bg disabled:text-control-disabled-text";

const TEXTAREA_CLASS =
	"w-full min-w-0 rounded-md border border-transparent bg-control-bg p-8 text-text-default tr-code-text placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-elevated-bg focus-visible:focus-ring";

const SEGMENT_TRACK_CLASS = "grid grid-cols-3 gap-2 rounded-md bg-control-bg p-2";

const SEGMENT_ITEM_CLASS = (active: boolean) =>
	cn(
		"inline-flex h-24 items-center justify-center rounded-sm px-8 tr-text-metadata transition-colors focus-visible:focus-ring-inset",
		active
			? "bg-container-elevated-bg text-text-default"
			: "text-text-muted hover:text-text-default",
	);

const POLICY_KEYS: Record<SshPolicy, MessageKey> = {
	readonly: "ssh.policy.readonly",
	ask: "ssh.policy.ask",
	auto: "ssh.policy.auto",
};

const POLICY_DESC_KEYS: Record<SshPolicy, MessageKey> = {
	readonly: "ssh.policyDesc.readonly",
	ask: "ssh.policyDesc.ask",
	auto: "ssh.policyDesc.auto",
};

const AUTH_KEYS: Record<SshAuthMethod, MessageKey> = {
	password: "ssh.auth.password",
	key: "ssh.auth.key",
	agent: "ssh.auth.agent",
};

const OUTCOME_KEYS: Record<SshAuditEntry["outcome"], MessageKey> = {
	ok: "ssh.audit.outcome.ok",
	denied: "ssh.audit.outcome.denied",
	declined: "ssh.audit.outcome.declined",
	error: "ssh.audit.outcome.error",
};

const SOURCE_KEYS: Record<SshAuditEntry["source"], MessageKey> = {
	agent: "ssh.audit.source.agent",
	user: "ssh.audit.source.user",
};

const TUNNEL_STATE_KEYS: Record<Exclude<SshTunnelStatus["state"], "reconnecting">, MessageKey> = {
	stopped: "ssh.tunnel.stopped",
	starting: "ssh.tunnel.starting",
	running: "ssh.tunnel.running",
	error: "ssh.tunnel.error",
};

function emptyDraft(): HostFormDraft {
	return {
		alias: "",
		host: "",
		port: "22",
		username: "root",
		auth: "password",
		identityFile: "~/.ssh/id_ed25519",
		secret: "",
		clearSecret: false,
		hasSecret: false,
		policy: "ask",
		allowedCommandsText: "",
		allowAgentTunnels: false,
		forwards: [],
		socksPort: "",
		autoReconnect: true,
		checkIntervalSec: "15",
	};
}

function draftFromHost(host: SshHost): HostFormDraft {
	return {
		id: host.id,
		alias: host.alias,
		host: host.host,
		port: String(host.port),
		username: host.username,
		auth: host.auth,
		identityFile: host.identityFile ?? "~/.ssh/id_ed25519",
		secret: "",
		clearSecret: false,
		hasSecret: host.hasSecret,
		policy: host.policy,
		allowedCommandsText: host.allowedCommands.join("\n"),
		allowAgentTunnels: host.allowAgentTunnels,
		forwards: host.forwards.map((f) => ({
			id: f.id,
			localPort: String(f.localPort),
			remoteHost: f.remoteHost,
			remotePort: String(f.remotePort),
			label: f.label ?? "",
		})),
		socksPort: host.socksPort ? String(host.socksPort) : "",
		autoReconnect: host.autoReconnect,
		checkIntervalSec: String(host.checkIntervalSec),
	};
}

function policyBadgeClass(policy: SshPolicy): string {
	switch (policy) {
		case "readonly":
			return "bg-feedback-success-subtle text-feedback-success";
		case "ask":
			return "bg-feedback-warning-subtle text-feedback-warning";
		case "auto":
			return "bg-feedback-error-subtle text-feedback-error";
	}
}

function tunnelBadgeClass(state: SshTunnelStatus["state"]): string {
	switch (state) {
		case "running":
			return "bg-feedback-success-subtle text-feedback-success";
		case "starting":
		case "reconnecting":
			return "bg-feedback-warning-subtle text-feedback-warning";
		case "error":
			return "bg-feedback-error-subtle text-feedback-error";
		case "stopped":
			return "bg-control-bg text-text-muted";
	}
}

function buildHostInput(draft: HostFormDraft): SshHostInput {
	const parsedPort = Number.parseInt(draft.port, 10);
	const parsedInterval = Number.parseInt(draft.checkIntervalSec, 10);
	const parsedSocks = draft.socksPort.trim() ? Number.parseInt(draft.socksPort.trim(), 10) : null;
	return {
		...(draft.id ? { id: draft.id } : {}),
		alias: draft.alias.trim(),
		host: draft.host.trim(),
		port: Number.isFinite(parsedPort) ? parsedPort : 22,
		username: draft.username.trim(),
		auth: draft.auth,
		...(draft.auth === "key" ? { identityFile: draft.identityFile.trim() } : {}),
		policy: draft.policy,
		allowedCommands: draft.allowedCommandsText
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
		allowAgentTunnels: draft.allowAgentTunnels,
		forwards: draft.forwards.map((f) => ({
			id: f.id,
			localPort: Number.parseInt(f.localPort, 10),
			remoteHost: f.remoteHost.trim() || "127.0.0.1",
			remotePort: Number.parseInt(f.remotePort, 10),
			...(f.label.trim() ? { label: f.label.trim() } : {}),
		})),
		socksPort: parsedSocks,
		autoReconnect: draft.autoReconnect,
		checkIntervalSec: Number.isFinite(parsedInterval) ? parsedInterval : 15,
		...(draft.clearSecret
			? { secret: "" }
			: draft.secret.length > 0
				? { secret: draft.secret }
				: {}),
	};
}

function upsertTunnel(prev: SshTunnelStatus[], updated: SshTunnelStatus): SshTunnelStatus[] {
	return prev.some((item) => item.hostId === updated.hostId)
		? prev.map((item) => (item.hostId === updated.hostId ? updated : item))
		: [...prev, updated];
}

function outcomeBadgeClass(outcome: SshAuditEntry["outcome"]): string {
	switch (outcome) {
		case "ok":
			return "bg-feedback-success-subtle text-feedback-success";
		case "denied":
		case "declined":
			return "bg-feedback-warning-subtle text-feedback-warning";
		case "error":
			return "bg-feedback-error-subtle text-feedback-error";
	}
}

export function SshPane({ workspaceId: _workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((s) => s.protocolVersion);
	const supported = protocolVersion !== null && protocolVersion >= SSH_PROTOCOL_VERSION;

	const [tab, setTab] = useState<Tab>("hosts");
	const [hosts, setHosts] = useState<SshHost[]>([]);
	const [tunnels, setTunnels] = useState<SshTunnelStatus[]>([]);
	const [audit, setAudit] = useState<SshAuditEntry[]>([]);
	const [loading, setLoading] = useState(false);
	const [draft, setDraft] = useState<HostFormDraft | null>(null);
	const [saving, setSaving] = useState(false);
	const [testingId, setTestingId] = useState<string | null>(null);
	const [testResults, setTestResults] = useState<Record<string, SshTestResult>>({});
	const [tunnelBusyId, setTunnelBusyId] = useState<string | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<SshHost | null>(null);
	const [consoleHostId, setConsoleHostId] = useState("");
	const [consoleCommand, setConsoleCommand] = useState("");
	const [consoleRunning, setConsoleRunning] = useState(false);
	const [consoleResult, setConsoleResult] = useState<SshExecResult | null>(null);
	const [consoleError, setConsoleError] = useState<string | null>(null);

	const loadAll = useCallback(async () => {
		if (!supported) return;
		setLoading(true);
		try {
			const transport = getTransport();
			const [nextHosts, nextTunnels, nextAudit] = await Promise.all([
				transport.request("ssh.host.list", {}),
				transport.request("ssh.tunnel.status", {}),
				transport.request("ssh.audit", { limit: 100 }),
			]);
			setHosts(nextHosts);
			setTunnels(nextTunnels);
			setAudit(nextAudit);
			setConsoleHostId((current) =>
				current && nextHosts.some((h) => h.id === current) ? current : (nextHosts[0]?.id ?? ""),
			);
		} catch (error) {
			toast.error(errorText(error));
		}
		setLoading(false);
	}, [supported]);

	useEffect(() => {
		if (supported) void loadAll();
	}, [supported, loadAll]);

	const hasLiveTunnel = tunnels.some(
		(item) =>
			item.state === "running" || item.state === "starting" || item.state === "reconnecting",
	);

	useEffect(() => {
		if (!supported || !hasLiveTunnel) return;
		const timer = setInterval(() => {
			void getTransport()
				.request("ssh.tunnel.status", {})
				.then(setTunnels)
				.catch(() => {});
		}, 4000);
		return () => clearInterval(timer);
	}, [supported, hasLiveTunnel]);

	const activeTunnelCount = tunnels.filter((item) => item.state === "running").length;
	const tunnelByHost = new Map(tunnels.map((item) => [item.hostId, item]));

	const saveForm = async (event: FormEvent) => {
		event.preventDefault();
		if (!draft || saving) return;
		const input = buildHostInput(draft);
		setSaving(true);
		try {
			await getTransport().request("ssh.host.save", { host: input });
			setDraft(null);
			await loadAll();
		} catch (error) {
			toast.error(errorText(error));
		}
		setSaving(false);
	};

	const runTest = async (id: string) => {
		setTestingId(id);
		try {
			const res = await getTransport().request("ssh.host.test", { id });
			setTestResults((prev) => ({ ...prev, [id]: res }));
			await loadAll();
		} catch (error) {
			toast.error(errorText(error));
		}
		setTestingId(null);
	};

	const toggleTunnel = async (hostId: string, running: boolean) => {
		const method = running ? "ssh.tunnel.stop" : "ssh.tunnel.start";
		setTunnelBusyId(hostId);
		try {
			const updated = await getTransport().request(method, { id: hostId });
			setTunnels((prev) => upsertTunnel(prev, updated));
			const nextAudit = await getTransport().request("ssh.audit", { limit: 100 });
			setAudit(nextAudit);
		} catch (error) {
			toast.error(errorText(error));
		}
		setTunnelBusyId(null);
	};

	const deleteHost = async (host: SshHost) => {
		try {
			await getTransport().request("ssh.host.delete", { id: host.id });
			setConfirmDelete(null);
			await loadAll();
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	const runConsoleCommand = async (event: FormEvent) => {
		event.preventDefault();
		if (!consoleHostId || !consoleCommand.trim() || consoleRunning) return;
		setConsoleRunning(true);
		setConsoleError(null);
		try {
			const result = await getTransport().request("ssh.exec", {
				id: consoleHostId,
				command: consoleCommand.trim(),
			});
			setConsoleResult(result);
			const nextAudit = await getTransport().request("ssh.audit", { limit: 100 });
			setAudit(nextAudit);
		} catch (error) {
			setConsoleError(errorText(error));
		}
		setConsoleRunning(false);
	};

	const clearAudit = async () => {
		try {
			await getTransport().request("ssh.audit.clear", {});
			setAudit([]);
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	const updateForward = (index: number, patch: Partial<BridgeDraft>) => {
		setDraft((current) =>
			current
				? {
						...current,
						forwards: current.forwards.map((item, i) =>
							i === index ? { ...item, ...patch } : item,
						),
					}
				: null,
		);
	};

	return (
		<div
			data-testid="ssh-pane"
			className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-container-workspace-bg"
		>
			<header className="flex h-panel-header-row shrink-0 items-center gap-8 border-border-muted border-b bg-container-header-bg px-12">
				<RiServerLine className="size-16 shrink-0 text-text-muted" aria-hidden="true" />
				<h2 className="min-w-0 flex-1 truncate tr-title-compact text-text-default">
					{t("ssh.title")}
				</h2>
				{activeTunnelCount > 0 ? (
					<span className="inline-flex shrink-0 items-center gap-4 rounded-full bg-feedback-success-subtle px-8 py-2 text-feedback-success tr-text-metadata tabular-nums">
						<span className="size-6 rounded-full bg-feedback-success" aria-hidden="true" />
						{t("ssh.activeTunnels", { count: activeTunnelCount })}
					</span>
				) : null}
				<IconButton
					icon={RiRefreshLine}
					label={t("ssh.refresh")}
					variant="ghost"
					size="m"
					disabled={!supported || loading}
					onClick={() => void loadAll()}
				/>
			</header>

			{supported ? (
				<div className="flex shrink-0 items-center gap-4 bg-container-workspace-bg px-12 pt-8 pb-4">
					<Button
						type="button"
						variant="ghost"
						size="s"
						selected={tab === "hosts"}
						iconLeft={RiRouteLine}
						onClick={() => setTab("hosts")}
					>
						{t("ssh.tab.hosts")}
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="s"
						selected={tab === "console"}
						iconLeft={RiTerminalBoxLine}
						onClick={() => setTab("console")}
					>
						{t("ssh.tab.console")}
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="s"
						selected={tab === "audit"}
						iconLeft={RiHistoryLine}
						onClick={() => setTab("audit")}
					>
						{t("ssh.tab.audit")}
					</Button>
				</div>
			) : null}

			<div className="@container min-h-0 min-w-0 flex-1 overflow-auto p-12">
				{!supported ? (
					<p className="text-text-muted tr-text-ui">
						{protocolVersion === null ? t("ssh.loading") : t("ssh.hostTooOld")}
					</p>
				) : tab === "hosts" ? (
					<div className="mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-12">
						<div className="flex flex-wrap items-center justify-between gap-8">
							<p className="text-text-subtle tr-text-metadata">{t("ssh.subtitle")}</p>
							{!draft ? (
								<Button
									type="button"
									variant="primary"
									size="s"
									iconLeft={RiAddLine}
									onClick={() => setDraft(emptyDraft())}
									data-testid="ssh-add-host"
								>
									{t("ssh.addHost")}
								</Button>
							) : null}
						</div>

						{draft ? (
							<form
								onSubmit={(event) => void saveForm(event)}
								className="flex min-w-0 flex-col gap-12 rounded-lg bg-container-content-bg p-16"
							>
								<div className="flex items-center justify-between gap-8">
									<h3 className="tr-title-compact text-text-default">
										{draft.id
											? t("ssh.form.editTitle", { alias: draft.alias || "host" })
											: t("ssh.form.addTitle")}
									</h3>
									<RiShieldKeyholeLine className="size-16 text-text-subtle" aria-hidden="true" />
								</div>

								<div className="grid min-w-0 grid-cols-1 gap-8 @md:grid-cols-2">
									<label className="flex min-w-0 flex-col gap-4">
										<span className="text-text-subtle tr-text-metadata">{t("ssh.form.alias")}</span>
										<input
											required
											value={draft.alias}
											placeholder={t("ssh.form.aliasPlaceholder")}
											onChange={(e) => setDraft({ ...draft, alias: e.currentTarget.value })}
											className={INPUT_CLASS}
										/>
									</label>
									<label className="flex min-w-0 flex-col gap-4">
										<span className="text-text-subtle tr-text-metadata">{t("ssh.form.host")}</span>
										<input
											required
											value={draft.host}
											placeholder={t("ssh.form.hostPlaceholder")}
											onChange={(e) => setDraft({ ...draft, host: e.currentTarget.value })}
											className={INPUT_CLASS}
										/>
									</label>
									<label className="flex min-w-0 flex-col gap-4">
										<span className="text-text-subtle tr-text-metadata">
											{t("ssh.form.username")}
										</span>
										<input
											required
											value={draft.username}
											placeholder={t("ssh.form.usernamePlaceholder")}
											onChange={(e) => setDraft({ ...draft, username: e.currentTarget.value })}
											className={INPUT_CLASS}
										/>
									</label>
									<label className="flex min-w-0 flex-col gap-4">
										<span className="text-text-subtle tr-text-metadata">{t("ssh.form.port")}</span>
										<input
											required
											type="number"
											min={1}
											max={65535}
											value={draft.port}
											onChange={(e) => setDraft({ ...draft, port: e.currentTarget.value })}
											className={INPUT_CLASS}
										/>
									</label>
								</div>

								<div className="flex min-w-0 flex-col gap-6">
									<span className="text-text-subtle tr-text-metadata">{t("ssh.form.auth")}</span>
									<div className={SEGMENT_TRACK_CLASS}>
										{(["password", "key", "agent"] as const).map((method) => (
											<button
												key={method}
												type="button"
												aria-pressed={draft.auth === method}
												onClick={() => setDraft({ ...draft, auth: method })}
												className={SEGMENT_ITEM_CLASS(draft.auth === method)}
											>
												{t(AUTH_KEYS[method])}
											</button>
										))}
									</div>
								</div>

								{draft.auth === "key" ? (
									<label className="flex min-w-0 flex-col gap-4">
										<span className="text-text-subtle tr-text-metadata">
											{t("ssh.form.identityFile")}
										</span>
										<input
											required
											value={draft.identityFile}
											placeholder={t("ssh.form.identityFilePlaceholder")}
											onChange={(e) => setDraft({ ...draft, identityFile: e.currentTarget.value })}
											className={INPUT_CLASS}
										/>
									</label>
								) : null}

								{draft.auth !== "agent" ? (
									<div className="flex min-w-0 flex-col gap-4">
										<div className="flex flex-wrap items-center justify-between gap-6">
											<span className="text-text-subtle tr-text-metadata">
												{draft.auth === "password"
													? t("ssh.form.secretPassword")
													: t("ssh.form.secretPassphrase")}
											</span>
											{draft.hasSecret && !draft.clearSecret ? (
												<span className="inline-flex items-center gap-4 rounded-full bg-feedback-success-subtle px-6 py-2 text-feedback-success tr-text-metadata">
													<RiLockLine className="size-12" aria-hidden="true" />
													{t("ssh.form.secretStored")}
												</span>
											) : null}
										</div>
										<input
											type="password"
											value={draft.secret}
											disabled={draft.clearSecret}
											placeholder={
												draft.hasSecret
													? t("ssh.form.secretKeepPlaceholder")
													: t("ssh.form.secretPlaceholder")
											}
											onChange={(e) => setDraft({ ...draft, secret: e.currentTarget.value })}
											className={INPUT_CLASS}
										/>
										{draft.hasSecret && draft.auth === "key" ? (
											<label className="flex items-center gap-6 text-text-muted tr-text-metadata">
												<input
													type="checkbox"
													checked={draft.clearSecret}
													onChange={(e) =>
														setDraft({ ...draft, clearSecret: e.currentTarget.checked, secret: "" })
													}
												/>
												{t("ssh.form.clearSecret")}
											</label>
										) : null}
									</div>
								) : null}

								<div className="flex min-w-0 flex-col gap-6 pt-4">
									<span className="text-text-subtle tr-text-metadata">{t("ssh.form.policy")}</span>
									<div className={SEGMENT_TRACK_CLASS}>
										{(["readonly", "ask", "auto"] as const).map((policy) => (
											<button
												key={policy}
												type="button"
												aria-pressed={draft.policy === policy}
												onClick={() => setDraft({ ...draft, policy })}
												className={SEGMENT_ITEM_CLASS(draft.policy === policy)}
											>
												{t(POLICY_KEYS[policy])}
											</button>
										))}
									</div>
									<p className="text-text-subtle tr-text-metadata">
										{t(POLICY_DESC_KEYS[draft.policy])}
									</p>
									{draft.policy === "readonly" ? (
										<label className="flex min-w-0 flex-col gap-4">
											<span className="text-text-subtle tr-text-metadata">
												{t("ssh.form.allowedCommands")}
											</span>
											<textarea
												rows={2}
												value={draft.allowedCommandsText}
												placeholder={t("ssh.form.allowedCommandsPlaceholder")}
												onChange={(e) =>
													setDraft({ ...draft, allowedCommandsText: e.currentTarget.value })
												}
												className={TEXTAREA_CLASS}
											/>
										</label>
									) : null}
									<label className="flex items-center gap-6 text-text-default tr-text-metadata">
										<input
											type="checkbox"
											checked={draft.allowAgentTunnels}
											onChange={(e) =>
												setDraft({ ...draft, allowAgentTunnels: e.currentTarget.checked })
											}
										/>
										{t("ssh.form.allowAgentTunnels")}
									</label>
								</div>

								<div className="flex min-w-0 flex-col gap-8 pt-4">
									<div className="flex flex-wrap items-center justify-between gap-6">
										<span className="tr-text-eyebrow text-text-subtle">
											{t("ssh.form.bridges")}
										</span>
										<Button
											type="button"
											variant="ghost"
											size="s"
											iconLeft={RiAddLine}
											onClick={() =>
												setDraft({
													...draft,
													forwards: [
														...draft.forwards,
														{
															id: randomId("fwd"),
															localPort: "",
															remoteHost: "127.0.0.1",
															remotePort: "",
															label: "",
														},
													],
												})
											}
										>
											{t("ssh.form.addBridge")}
										</Button>
									</div>

									{draft.forwards.map((forward, index) => (
										<div
											key={forward.id}
											className="grid min-w-0 grid-cols-2 items-end gap-6 rounded-md bg-container-workspace-bg p-8 @lg:grid-cols-[1fr_1.4fr_1fr_1.2fr_auto]"
										>
											<label className="flex min-w-0 flex-col gap-2">
												<span className="text-text-subtle tr-text-metadata">
													{t("ssh.form.localPort")}
												</span>
												<input
													required
													type="number"
													min={1}
													max={65535}
													placeholder="5434"
													value={forward.localPort}
													onChange={(e) =>
														updateForward(index, { localPort: e.currentTarget.value })
													}
													className={INPUT_CLASS}
												/>
											</label>
											<label className="flex min-w-0 flex-col gap-2">
												<span className="text-text-subtle tr-text-metadata">
													{t("ssh.form.remoteHost")}
												</span>
												<input
													required
													value={forward.remoteHost}
													onChange={(e) =>
														updateForward(index, { remoteHost: e.currentTarget.value })
													}
													className={INPUT_CLASS}
												/>
											</label>
											<label className="flex min-w-0 flex-col gap-2">
												<span className="text-text-subtle tr-text-metadata">
													{t("ssh.form.remotePort")}
												</span>
												<input
													required
													type="number"
													min={1}
													max={65535}
													placeholder="5432"
													value={forward.remotePort}
													onChange={(e) =>
														updateForward(index, { remotePort: e.currentTarget.value })
													}
													className={INPUT_CLASS}
												/>
											</label>
											<label className="flex min-w-0 flex-col gap-2">
												<span className="text-text-subtle tr-text-metadata">
													{t("ssh.form.bridgeLabel")}
												</span>
												<input
													placeholder={t("ssh.form.bridgeLabelPlaceholder")}
													value={forward.label}
													onChange={(e) => updateForward(index, { label: e.currentTarget.value })}
													className={INPUT_CLASS}
												/>
											</label>
											<IconButton
												icon={RiDeleteBinLine}
												label={t("ssh.form.removeBridge")}
												variant="ghost"
												size="m"
												onClick={() =>
													setDraft({
														...draft,
														forwards: draft.forwards.filter((_, i) => i !== index),
													})
												}
											/>
										</div>
									))}

									<div className="grid min-w-0 grid-cols-1 gap-8 @md:grid-cols-2">
										<label className="flex min-w-0 flex-col gap-4">
											<span className="text-text-subtle tr-text-metadata">
												{t("ssh.form.socksPort")}
											</span>
											<input
												type="number"
												min={1}
												max={65535}
												placeholder={t("ssh.form.socksPortPlaceholder")}
												value={draft.socksPort}
												onChange={(e) => setDraft({ ...draft, socksPort: e.currentTarget.value })}
												className={INPUT_CLASS}
											/>
										</label>
										<label className="flex min-w-0 flex-col gap-4">
											<span className="text-text-subtle tr-text-metadata">
												{t("ssh.form.checkInterval")}
											</span>
											<input
												type="number"
												min={5}
												max={300}
												value={draft.checkIntervalSec}
												onChange={(e) =>
													setDraft({ ...draft, checkIntervalSec: e.currentTarget.value })
												}
												className={INPUT_CLASS}
											/>
										</label>
									</div>

									<label className="flex items-center gap-6 text-text-default tr-text-metadata">
										<input
											type="checkbox"
											checked={draft.autoReconnect}
											onChange={(e) =>
												setDraft({ ...draft, autoReconnect: e.currentTarget.checked })
											}
										/>
										{t("ssh.form.autoReconnect")}
									</label>
								</div>

								<div className="flex flex-wrap items-center justify-end gap-8 pt-4">
									<Button type="button" variant="ghost" size="m" onClick={() => setDraft(null)}>
										{t("ssh.form.cancel")}
									</Button>
									<Button type="submit" variant="primary" size="m" disabled={saving}>
										{t("ssh.form.save")}
									</Button>
								</div>
							</form>
						) : null}

						{hosts.length === 0 && !draft ? (
							<div className="flex flex-col items-center gap-8 rounded-lg bg-container-content-bg p-24 text-center">
								<div className="flex size-40 items-center justify-center rounded-full bg-control-bg text-text-muted">
									<RiShieldKeyholeLine className="size-20" aria-hidden="true" />
								</div>
								<div className="flex max-w-md flex-col gap-4">
									<p className="tr-title-compact text-text-default">{t("ssh.emptyTitle")}</p>
									<p className="text-text-subtle tr-text-metadata">{t("ssh.emptyBody")}</p>
								</div>
								<Button
									type="button"
									variant="primary"
									size="m"
									iconLeft={RiAddLine}
									onClick={() => setDraft(emptyDraft())}
								>
									{t("ssh.addHost")}
								</Button>
							</div>
						) : null}

						<div className="grid min-w-0 grid-cols-1 gap-8 @3xl:grid-cols-2">
							{hosts.map((host) => {
								const tunnel = tunnelByHost.get(host.id);
								const hasTunnels = host.forwards.length > 0 || Boolean(host.socksPort);
								const tunnelActive =
									tunnel?.state === "running" ||
									tunnel?.state === "starting" ||
									tunnel?.state === "reconnecting";
								const testResult = testResults[host.id];
								return (
									<article
										key={host.id}
										className="flex min-w-0 flex-col gap-8 rounded-lg bg-container-content-bg p-12"
									>
										<div className="flex min-w-0 items-start justify-between gap-8">
											<div className="min-w-0 flex-1">
												<div className="flex flex-wrap items-center gap-6">
													<h3 className="truncate tr-title-compact text-text-default">
														{host.alias}
													</h3>
													<span
														className={cn(
															"rounded-full px-6 py-2 tr-text-metadata",
															policyBadgeClass(host.policy),
														)}
													>
														{t(POLICY_KEYS[host.policy])}
													</span>
													{host.hasSecret ? (
														<span className="inline-flex items-center gap-4 rounded-full bg-control-bg px-6 py-2 text-text-muted tr-text-metadata">
															<RiLockLine className="size-12" aria-hidden="true" />
															{t("ssh.card.keychain")}
														</span>
													) : null}
												</div>
												<p className="mt-2 truncate tr-code-text text-text-muted">
													{host.username}@{host.host}:{host.port} · {t(AUTH_KEYS[host.auth])}
												</p>
											</div>
											<div className="flex shrink-0 items-center gap-4">
												<IconButton
													icon={RiEditLine}
													label={t("ssh.card.edit")}
													variant="ghost"
													size="s"
													onClick={() => setDraft(draftFromHost(host))}
												/>
												<IconButton
													icon={RiDeleteBinLine}
													label={t("ssh.card.delete")}
													variant="ghost"
													size="s"
													onClick={() => setConfirmDelete(host)}
												/>
											</div>
										</div>

										<div className="flex flex-wrap items-center justify-between gap-6 text-text-subtle tr-text-metadata">
											<span className="inline-flex items-center gap-4">
												{host.hostKeyFingerprint ? (
													<RiShieldCheckLine
														className="size-12 text-feedback-success"
														aria-hidden="true"
													/>
												) : (
													<RiKey2Line className="size-12" aria-hidden="true" />
												)}
												{host.hostKeyFingerprint
													? t("ssh.card.pinnedKey")
													: t("ssh.card.unpinnedKey")}
											</span>
											<div className="flex items-center gap-6">
												{host.allowAgentTunnels ? (
													<span className="rounded-sm bg-control-bg px-6 py-2 text-text-muted">
														{t("ssh.card.agentTunnelsOn")}
													</span>
												) : null}
												<Button
													type="button"
													variant="ghost"
													size="s"
													disabled={testingId === host.id}
													onClick={() => void runTest(host.id)}
												>
													{testingId === host.id ? t("ssh.card.testing") : t("ssh.card.test")}
												</Button>
											</div>
										</div>

										{testResult ? (
											<div
												className={cn(
													"flex items-center gap-6 rounded-sm px-8 py-6 tr-text-metadata",
													testResult.ok
														? "bg-feedback-success-subtle text-feedback-success"
														: "bg-feedback-error-subtle text-feedback-error",
												)}
											>
												{testResult.ok ? (
													<RiCheckLine className="size-14 shrink-0" aria-hidden="true" />
												) : (
													<RiErrorWarningLine className="size-14 shrink-0" aria-hidden="true" />
												)}
												<span className="min-w-0 flex-1 break-words">
													{testResult.ok
														? t("ssh.test.ok", {
																durationMs: testResult.durationMs,
																info: testResult.remoteInfo ?? "OK",
															})
														: (testResult.error ?? t("ssh.tunnel.error"))}
												</span>
											</div>
										) : null}

										{hasTunnels ? (
											<div className="flex min-w-0 flex-col gap-8 pt-4">
												<div className="flex flex-wrap items-center justify-between gap-6">
													<div className="flex items-center gap-6">
														<span className="tr-text-eyebrow text-text-subtle">
															{t("ssh.card.tunnels")}
														</span>
														<span
															className={cn(
																"rounded-full px-6 py-2 tr-text-metadata",
																tunnelBadgeClass(tunnel?.state ?? "stopped"),
															)}
														>
															{tunnel?.state === "reconnecting"
																? t("ssh.tunnel.reconnecting", { attempts: tunnel.attempts })
																: t(TUNNEL_STATE_KEYS[tunnel?.state ?? "stopped"])}
														</span>
													</div>
													<Button
														type="button"
														variant={tunnelActive ? "ghost" : "soft-primary"}
														size="s"
														iconLeft={tunnelActive ? RiStopFill : RiPlayFill}
														disabled={tunnelBusyId === host.id}
														onClick={() => void toggleTunnel(host.id, Boolean(tunnelActive))}
													>
														{tunnelActive ? t("ssh.card.tunnelStop") : t("ssh.card.tunnelStart")}
													</Button>
												</div>

												<div className="flex flex-wrap gap-6">
													{host.forwards.map((forward) => (
														<span
															key={forward.id}
															className="inline-flex items-center gap-4 rounded-sm bg-control-bg px-6 py-2 tr-code-text text-text-default"
														>
															127.0.0.1:{forward.localPort} → {forward.remoteHost}:
															{forward.remotePort}
															{forward.label ? (
																<span className="text-text-subtle">({forward.label})</span>
															) : null}
														</span>
													))}
													{host.socksPort ? (
														<span className="inline-flex items-center gap-4 rounded-sm bg-control-bg px-6 py-2 tr-code-text text-text-default">
															{t("ssh.card.socksForward", { port: host.socksPort })}
														</span>
													) : null}
												</div>

												{tunnel?.lastError ? (
													<p className="rounded-sm bg-feedback-error-subtle px-8 py-6 text-feedback-error tr-text-metadata break-words">
														{tunnel.lastError}
													</p>
												) : null}
											</div>
										) : null}
									</article>
								);
							})}
						</div>
					</div>
				) : tab === "console" ? (
					<div className="mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-12">
						{hosts.length === 0 ? (
							<p className="text-text-muted tr-text-ui">{t("ssh.console.noHosts")}</p>
						) : (
							<>
								<form
									onSubmit={(event) => void runConsoleCommand(event)}
									className="flex min-w-0 flex-col gap-8 @md:flex-row @md:items-end"
								>
									<label className="flex min-w-0 flex-col gap-4 @md:w-44">
										<span className="text-text-muted tr-text-metadata">
											{t("ssh.console.selectHost")}
										</span>
										<select
											value={consoleHostId}
											onChange={(e) => setConsoleHostId(e.currentTarget.value)}
											className={INPUT_CLASS}
										>
											{hosts.map((host) => (
												<option key={host.id} value={host.id}>
													{host.alias}
												</option>
											))}
										</select>
									</label>
									<label className="flex min-w-0 flex-1 flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">{t("ssh.tab.console")}</span>
										<input
											value={consoleCommand}
											placeholder={t("ssh.console.commandPlaceholder")}
											onChange={(e) => setConsoleCommand(e.currentTarget.value)}
											className={INPUT_CLASS}
										/>
									</label>
									<Button
										type="submit"
										variant="primary"
										size="m"
										iconLeft={RiPlayFill}
										disabled={consoleRunning || !consoleCommand.trim() || !consoleHostId}
									>
										{consoleRunning ? t("ssh.console.running") : t("ssh.console.run")}
									</Button>
								</form>

								{consoleError ? (
									<p className="rounded-sm bg-feedback-error-subtle px-12 py-8 text-feedback-error tr-text-metadata">
										{consoleError}
									</p>
								) : null}

								{consoleResult ? (
									<div className="flex min-w-0 flex-col gap-8 rounded-lg bg-container-content-bg p-12">
										<div className="flex flex-wrap items-center gap-6 tr-text-metadata">
											<span
												className={cn(
													"rounded-full px-6 py-2",
													consoleResult.exitCode === 0
														? "bg-feedback-success-subtle text-feedback-success"
														: "bg-feedback-error-subtle text-feedback-error",
												)}
											>
												{t("ssh.console.exit", {
													code: String(consoleResult.exitCode ?? "signal"),
												})}
											</span>
											<span className="text-text-subtle tabular-nums">
												{t("ssh.console.duration", { ms: consoleResult.durationMs })}
											</span>
											{consoleResult.redactions > 0 ? (
												<span className="rounded-full bg-feedback-warning-subtle px-6 py-2 text-feedback-warning">
													{t("ssh.console.redacted", { count: consoleResult.redactions })}
												</span>
											) : null}
											{consoleResult.truncated ? (
												<span className="text-feedback-warning">{t("ssh.console.truncated")}</span>
											) : null}
											{consoleResult.timedOut ? (
												<span className="text-feedback-error">{t("ssh.console.timedOut")}</span>
											) : null}
										</div>
										{consoleResult.stdout ? (
											<pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-container-terminal-bg p-12 tr-code-text text-text-default">
												{consoleResult.stdout}
											</pre>
										) : null}
										{consoleResult.stderr ? (
											<pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-feedback-error-subtle p-12 tr-code-text text-feedback-error">
												{consoleResult.stderr}
											</pre>
										) : null}
										{!consoleResult.stdout && !consoleResult.stderr ? (
											<p className="text-text-subtle tr-text-metadata">
												{t("ssh.console.emptyOutput")}
											</p>
										) : null}
									</div>
								) : null}
							</>
						)}
					</div>
				) : (
					<div className="mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-12">
						<div className="flex items-center justify-between gap-8">
							<span className="tr-text-eyebrow text-text-muted">{t("ssh.tab.audit")}</span>
							{audit.length > 0 ? (
								<Button type="button" variant="ghost" size="s" onClick={() => void clearAudit()}>
									{t("ssh.audit.clear")}
								</Button>
							) : null}
						</div>
						{audit.length === 0 ? (
							<p className="text-text-muted tr-text-ui">{t("ssh.audit.empty")}</p>
						) : (
							<ul className="flex min-w-0 flex-col gap-6">
								{audit.map((entry) => (
									<li
										key={entry.id}
										className="flex min-w-0 flex-col gap-4 rounded-md bg-container-content-bg p-8"
									>
										<div className="flex flex-wrap items-center gap-6 tr-text-metadata">
											<span className="tr-title-compact text-text-default">{entry.alias}</span>
											<span className="rounded-sm bg-control-bg px-6 py-2 text-text-muted">
												{t(SOURCE_KEYS[entry.source])}
											</span>
											<span
												className={cn("rounded-full px-6 py-2", outcomeBadgeClass(entry.outcome))}
											>
												{t(OUTCOME_KEYS[entry.outcome])}
											</span>
											<span className="text-text-subtle">{entry.action}</span>
											<span className="ml-auto text-text-subtle tabular-nums">
												{new Date(entry.at).toLocaleTimeString()}
											</span>
										</div>
										{entry.detail ? (
											<code className="block break-all tr-code-text text-text-muted">
												{entry.detail}
											</code>
										) : null}
									</li>
								))}
							</ul>
						)}
					</div>
				)}
			</div>

			{confirmDelete ? (
				<ConfirmDialog
					open
					onOpenChange={(open) => {
						if (!open) setConfirmDelete(null);
					}}
					title={t("ssh.delete.title", { alias: confirmDelete.alias })}
					description={t("ssh.delete.body")}
					confirmLabel={t("ssh.delete.confirm")}
					destructive
					onConfirm={() => void deleteHost(confirmDelete)}
				/>
			) : null}
		</div>
	);
}
