import {
	RiAddLine,
	RiCloseLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiExternalLinkLine,
	RiFileListLine,
	RiGlobalLine,
	RiLinksLine,
	RiPlayLine,
	RiRefreshLine,
	RiShieldCheckLine,
	RiStopLine,
	RiTerminalLine,
} from "@remixicon/react";
import {
	SANDBOX_MAX_ENVIRONMENTS,
	SANDBOX_PROTOCOL_VERSION,
	type SandboxEnginePlatform,
	type SandboxEnvironment,
	type SandboxMode,
	type SandboxPruneResult,
	type SandboxSettings as SandboxSettingsData,
	type SandboxStatus,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Input } from "@thinkrail/ui/input";
import { isImeComposing } from "@thinkrail/ui/keyboard";
import { Switch } from "@thinkrail/ui/switch";
import { useCallback, useEffect, useState } from "react";
import {
	SettingsChoice,
	type SettingsChoiceOption,
	SettingsNotice,
	SettingsPage,
	SettingsRow,
} from "@/settingsKit";
import { toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";

const MODES: readonly SandboxMode[] = ["project", "workspace", "off"];

const MODE_LABELS: Record<SandboxMode, MessageKey> = {
	off: "settings.sandbox.mode.off",
	project: "settings.sandbox.mode.project",
	stack: "settings.sandbox.mode.stack",
	workspace: "settings.sandbox.mode.workspace",
};

const STATE_LABELS: Record<SandboxEnvironment["state"], MessageKey> = {
	stopped: "settings.sandbox.state.stopped",
	starting: "settings.sandbox.state.starting",
	running: "settings.sandbox.state.running",
	idle: "settings.sandbox.state.idle",
	stopping: "settings.sandbox.state.stopping",
	error: "settings.sandbox.state.error",
};

const PLATFORM_LABELS: Record<SandboxEnginePlatform, MessageKey> = {
	darwin: "settings.sandbox.engine.os.darwin",
	win32: "settings.sandbox.engine.os.win32",
	linux: "settings.sandbox.engine.os.linux",
};

export function SandboxSettings() {
	const t = useT();
	const protocolVersion = useAppStore((s) => s.protocolVersion);
	const supported = protocolVersion !== null && protocolVersion >= SANDBOX_PROTOCOL_VERSION;
	const [status, setStatus] = useState<SandboxStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [engineOutput, setEngineOutput] = useState<string | null>(null);
	const [denialsBusy, setDenialsBusy] = useState<string | null>(null);
	const [denials, setDenials] = useState<Record<string, string[]>>({});
	const [domain, setDomain] = useState("");
	const [privateCidr, setPrivateCidr] = useState("");
	const [linkSourceId, setLinkSourceId] = useState("");
	const [linkTargetId, setLinkTargetId] = useState("");
	const [linkPort, setLinkPort] = useState("");
	const [linkAlias, setLinkAlias] = useState("");
	const [maxEnvDraft, setMaxEnvDraft] = useState("");
	const [lastPrune, setLastPrune] = useState<SandboxPruneResult | null>(null);

	const load = useCallback(() => {
		if (!supported) {
			setLoading(false);
			return;
		}
		setLoading(true);
		getTransport()
			.request("sandbox.status", {})
			.then(
				(next) => {
					setStatus(next);
					setMaxEnvDraft(String(next.settings.maxEnvironments));
					setFailed(false);
				},
				() => setFailed(true),
			)
			.finally(() => setLoading(false));
	}, [supported]);

	useEffect(() => {
		load();
	}, [load]);

	if (!supported) {
		return (
			<SettingsPage
				testId="settings-sandbox"
				title={t("settings.sandbox.title")}
				description={t("settings.sandbox.description")}
			>
				<SettingsNotice variant="info" rowId="sandbox-host-too-old" testId="sandbox-host-too-old">
					{t("settings.sandbox.hostTooOld")}
				</SettingsNotice>
			</SettingsPage>
		);
	}

	const update = (patch: Partial<SandboxSettingsData>) => {
		setBusy("settings");
		getTransport()
			.request("sandbox.settings.update", patch)
			.then(
				(next) => {
					setStatus(next);
					setMaxEnvDraft(String(next.settings.maxEnvironments));
				},
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.changeFailed"));
					load();
				},
			)
			.finally(() => setBusy(null));
	};

	const saveMaxEnvironments = () => {
		if (!status) return;
		const parsed = Number.parseInt(maxEnvDraft.trim(), 10);
		if (
			!Number.isInteger(parsed) ||
			parsed < SANDBOX_MAX_ENVIRONMENTS.min ||
			parsed > SANDBOX_MAX_ENVIRONMENTS.max
		) {
			setMaxEnvDraft(String(status.settings.maxEnvironments));
			return;
		}
		if (parsed === status.settings.maxEnvironments) return;
		update({ maxEnvironments: parsed });
	};

	const pruneCache = () => {
		setBusy("prune");
		getTransport()
			.request("sandbox.prune", {})
			.then(
				(result) => {
					setStatus(result.status);
					setLastPrune(result);
					toast.success(
						t("settings.sandbox.prune.done", {
							orphans: result.orphansRemoved,
							images: result.imagesRemoved,
							imagesReclaimed: result.imagesReclaimed,
							buildCache: result.buildCacheReclaimed,
						}),
					);
				},
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.prune.failed"));
				},
			)
			.finally(() => setBusy(null));
	};

	const handleEngineAction = (action: "install" | "start") => {
		const busyKey = action === "install" ? "engine-install" : "engine-start";
		setBusy(busyKey);
		setEngineOutput(null);
		getTransport()
			.request(action === "install" ? "sandbox.engine.install" : "sandbox.engine.start", {})
			.then(
				(res) => {
					setStatus(res.status);
					if (res.output) setEngineOutput(res.output);
					if (res.ok && res.status.engine.available) {
						toast.success(
							t(
								action === "install"
									? "settings.sandbox.engine.installedToast"
									: "settings.sandbox.engine.startedToast",
							),
						);
					} else if (!res.ok) {
						toast.error(
							t(
								action === "install"
									? "settings.sandbox.engine.installFailed"
									: "settings.sandbox.engine.startFailed",
							),
						);
					}
				},
				(error: unknown) => {
					const message = errorText(error);
					setEngineOutput(message);
					toast.error(
						message,
						t(
							action === "install"
								? "settings.sandbox.engine.installFailed"
								: "settings.sandbox.engine.startFailed",
						),
					);
				},
			)
			.finally(() => setBusy(null));
	};

	const setEnabled = (enabled: boolean) => update({ enabled });
	const setMode = (mode: SandboxMode) => {
		if (mode !== status?.settings.defaultMode) update({ defaultMode: mode });
	};

	const addDomain = () => {
		if (!status) return;
		const next = domain.trim().toLowerCase().replace(/\.$/, "");
		if (!next || status.settings.network.allow.includes(next)) return;
		update({
			network: { ...status.settings.network, allow: [...status.settings.network.allow, next] },
		});
		setDomain("");
	};

	const removeDomain = (entry: string) => {
		if (!status) return;
		update({
			network: {
				...status.settings.network,
				allow: status.settings.network.allow.filter((item) => item !== entry),
			},
		});
	};

	const privateCidrs = status?.settings.network.privateCidrs ?? [];

	const addPrivateCidr = () => {
		if (!status) return;
		const next = privateCidr.trim();
		if (!next || privateCidrs.includes(next)) return;
		update({
			network: { ...status.settings.network, privateCidrs: [...privateCidrs, next] },
		});
		setPrivateCidr("");
	};

	const removePrivateCidr = (entry: string) => {
		if (!status) return;
		update({
			network: {
				...status.settings.network,
				privateCidrs: privateCidrs.filter((item) => item !== entry),
			},
		});
	};

	const links = status?.links ?? [];
	const parsedLinkPort = Number.parseInt(linkPort.trim(), 10);
	const canCreateLink =
		Boolean(linkSourceId && linkTargetId && linkSourceId !== linkTargetId) &&
		Number.isInteger(parsedLinkPort) &&
		parsedLinkPort > 0 &&
		parsedLinkPort <= 65535 &&
		linkAlias.trim().length > 0;

	const createLink = () => {
		if (!canCreateLink) return;
		setBusy("links");
		getTransport()
			.request("sandbox.links.create", {
				sourceEnvironmentId: linkSourceId,
				targetEnvironmentId: linkTargetId,
				targetPort: parsedLinkPort,
				alias: linkAlias.trim(),
			})
			.then(
				() => {
					setLinkPort("");
					setLinkAlias("");
					load();
				},
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.changeFailed"));
				},
			)
			.finally(() => setBusy(null));
	};

	const removeLink = (id: string) => {
		setBusy(id);
		getTransport()
			.request("sandbox.links.remove", { id })
			.then(
				() => load(),
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.actionFailed"));
				},
			)
			.finally(() => setBusy(null));
	};

	const run = (environment: SandboxEnvironment, action: "start" | "stop" | "remove") => {
		setBusy(environment.id);
		const req =
			action === "start"
				? getTransport().request(
						"sandbox.start",
						environment.state === "error" && environment.workspaceIds[0]
							? { workspaceId: environment.workspaceIds[0] }
							: { environmentId: environment.id },
					)
				: action === "stop"
					? getTransport().request("sandbox.stop", { environmentId: environment.id })
					: getTransport().request("sandbox.remove", { environmentId: environment.id });
		req
			.then(
				() => load(),
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.actionFailed"));
					load();
				},
			)
			.finally(() => setBusy(null));
	};

	const loadDenials = (environment: SandboxEnvironment) => {
		setDenialsBusy(environment.id);
		getTransport()
			.request("sandbox.denials", { environmentId: environment.id, limit: 100 })
			.then(
				(result) => setDenials((current) => ({ ...current, [environment.id]: result.lines })),
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.denials.failed"));
				},
			)
			.finally(() => setDenialsBusy(null));
	};

	const modeOptions: SettingsChoiceOption<SandboxMode>[] = MODES.map((mode) => ({
		id: mode,
		label: t(MODE_LABELS[mode]),
	}));

	const engine = status?.engine;
	const engineState = engine?.state ?? (engine?.available ? "ready" : "missing");
	const engineDescription = engine
		? engine.available
			? t("settings.sandbox.engine.ready", { version: engine.version ?? "—" })
			: engineState === "daemon-stopped"
				? t("settings.sandbox.engine.daemonStopped")
				: (engine.detail ?? t("settings.sandbox.engine.missing"))
		: "";
	const engineBusy = busy === "engine-install" || busy === "engine-start";

	return (
		<SettingsPage
			testId="settings-sandbox"
			title={t("settings.sandbox.title")}
			description={t("settings.sandbox.description")}
		>
			{loading && !status ? (
				<SettingsNotice variant="neutral" rowId="sandbox-loading" testId="sandbox-loading">
					{t("settings.sandbox.loading")}
				</SettingsNotice>
			) : null}
			{failed && !status ? (
				<SettingsNotice
					variant="error"
					rowId="sandbox-failed"
					testId="sandbox-load-failed"
					action={
						<Button variant="outline" size="s" onClick={load}>
							{t("common.retry")}
						</Button>
					}
				>
					{t("settings.sandbox.loadFailed")}
				</SettingsNotice>
			) : null}
			{status && engine ? (
				<div className="flex flex-col gap-16">
					<section className="flex flex-col gap-12 rounded-md border border-border-default bg-control-bg p-16">
						<div className="flex flex-col gap-12 sm:flex-row sm:items-start sm:justify-between">
							<div className="flex min-w-0 flex-1 flex-col gap-6">
								<div className="flex flex-wrap items-center gap-8">
									<span className="tr-title-compact text-text-default">
										{t("settings.sandbox.engine.label")}
									</span>
									<span
										data-testid="sandbox-engine-status"
										className={
											engine.available
												? "inline-flex items-center gap-4 rounded-sm border border-feedback-success bg-feedback-success-subtle px-8 py-2 tr-text-metadata text-feedback-success"
												: engineState === "daemon-stopped"
													? "inline-flex items-center gap-4 rounded-sm border border-feedback-info bg-feedback-info-subtle px-8 py-2 tr-text-metadata text-feedback-info"
													: "inline-flex items-center gap-4 rounded-sm border border-feedback-warning bg-feedback-warning-subtle px-8 py-2 tr-text-metadata text-feedback-warning"
										}
									>
										{engine.available ? (
											<RiShieldCheckLine className="size-12 shrink-0" aria-hidden="true" />
										) : null}
										{engine.available
											? t("settings.sandbox.engine.available")
											: engineState === "daemon-stopped"
												? t("settings.sandbox.engine.daemonStoppedBadge")
												: t("settings.sandbox.engine.unavailable")}
									</span>
									{engine.platform ? (
										<span className="inline-flex items-center rounded-sm border border-border-default bg-container-content-bg px-8 py-2 tr-text-metadata text-text-muted">
											{t(PLATFORM_LABELS[engine.platform])}
										</span>
									) : null}
									{engine.installMethodLabel && !engine.available ? (
										<span className="inline-flex items-center rounded-sm border border-border-default bg-container-content-bg px-8 py-2 tr-text-metadata text-text-subtle">
											{engine.installMethodLabel}
										</span>
									) : null}
								</div>
								<p className="m-0 tr-text-metadata text-text-muted">{engineDescription}</p>
							</div>

							<div className="flex shrink-0 flex-wrap items-center gap-8">
								{!engine.available && engineState === "missing" && engine.canInstall !== false ? (
									<Button
										variant="primary"
										size="m"
										iconLeft={RiDownloadLine}
										disabled={busy !== null}
										onClick={() => handleEngineAction("install")}
									>
										{busy === "engine-install"
											? t("settings.sandbox.engine.installing")
											: t("settings.sandbox.engine.install")}
									</Button>
								) : null}
								{!engine.available &&
								engineState === "daemon-stopped" &&
								engine.canStartDaemon !== false ? (
									<Button
										variant="primary"
										size="m"
										iconLeft={RiPlayLine}
										disabled={busy !== null}
										onClick={() => handleEngineAction("start")}
									>
										{busy === "engine-start"
											? t("settings.sandbox.engine.starting")
											: t("settings.sandbox.engine.start")}
									</Button>
								) : null}
								{!engine.available && engine.downloadUrl ? (
									<a
										href={engine.downloadUrl}
										target="_blank"
										rel="noopener noreferrer"
										className="inline-flex h-28 items-center gap-6 rounded-sm border border-control-border-default bg-control-bg px-12 tr-text-ui text-text-default hover:bg-control-bg-hovered"
									>
										<span>{t("settings.sandbox.engine.download")}</span>
										<RiExternalLinkLine className="size-14 shrink-0" aria-hidden="true" />
									</a>
								) : null}
								<Button
									variant="outline"
									size="m"
									iconLeft={RiRefreshLine}
									disabled={loading || engineBusy}
									onClick={load}
								>
									{t("settings.sandbox.engine.refresh")}
								</Button>
							</div>
						</div>

						{engine.binaryPath || engine.installCommand ? (
							<div className="flex min-w-0 items-center gap-8 rounded-sm border border-border-default bg-container-content-bg px-12 py-8 text-text-muted">
								<RiTerminalLine className="size-14 shrink-0 text-text-subtle" aria-hidden="true" />
								<code
									className="min-w-0 flex-1 truncate tr-code-text-small"
									title={engine.binaryPath ?? engine.installCommand}
								>
									{engine.binaryPath ?? engine.installCommand}
								</code>
							</div>
						) : null}

						{engineOutput ? (
							<pre className="m-0 max-h-160 overflow-auto whitespace-pre-wrap break-words rounded-sm border border-border-default bg-container-content-bg p-12 tr-code-text-small text-text-muted">
								{engineOutput}
							</pre>
						) : null}
					</section>

					<section className="flex flex-col gap-12 rounded-md border border-border-default bg-control-bg p-16">
						<div className="flex items-center justify-between gap-8">
							<span className="tr-title-compact text-text-default">
								{t("settings.sandbox.policy.title")}
							</span>
						</div>
						<div className="flex flex-col gap-12 border-t border-border-muted pt-12">
							<SettingsRow
								label={t("settings.sandbox.enable.label")}
								description={t("settings.sandbox.enable.description")}
								control={
									<Switch
										checked={status.settings.enabled}
										label={t("settings.sandbox.enable.label")}
										disabled={!engine.available || busy === "settings"}
										onCheckedChange={setEnabled}
										testId="sandbox-enable"
									/>
								}
							/>
							{!engine.available ? (
								<p className="m-0 tr-text-metadata text-text-subtle">
									{t("settings.sandbox.engine.requiresDockerHint")}
								</p>
							) : null}
							<div className="border-t border-border-muted pt-12">
								<SettingsRow
									label={t("settings.sandbox.mode.label")}
									description={t("settings.sandbox.mode.description")}
									control={
										<SettingsChoice
											label={t("settings.sandbox.mode.label")}
											options={modeOptions}
											value={status.settings.defaultMode}
											onSelect={setMode}
											disabled={!status.settings.enabled || busy === "settings"}
											testId="sandbox-default-mode"
										/>
									}
								/>
							</div>
							<div className="border-t border-border-muted pt-12">
								<SettingsRow
									label={t("settings.sandbox.maxEnvironments.label")}
									description={t("settings.sandbox.maxEnvironments.description", {
										min: SANDBOX_MAX_ENVIRONMENTS.min,
										max: SANDBOX_MAX_ENVIRONMENTS.max,
									})}
									control={
										<div className="flex items-center gap-6">
											<Input
												type="number"
												min={SANDBOX_MAX_ENVIRONMENTS.min}
												max={SANDBOX_MAX_ENVIRONMENTS.max}
												value={maxEnvDraft || String(status.settings.maxEnvironments)}
												disabled={busy === "settings"}
												aria-label={t("settings.sandbox.maxEnvironments.label")}
												data-testid="sandbox-max-environments"
												className="w-72"
												onChange={(event) => setMaxEnvDraft(event.currentTarget.value)}
												onBlur={saveMaxEnvironments}
												onKeyDown={(event) => {
													if (event.key === "Enter" && !isImeComposing(event.nativeEvent)) {
														event.preventDefault();
														saveMaxEnvironments();
													}
												}}
											/>
											<Button
												variant="outline"
												size="s"
												disabled={busy === "settings"}
												data-testid="sandbox-max-environments-save"
												onClick={saveMaxEnvironments}
											>
												{t("settings.sandbox.maxEnvironments.save")}
											</Button>
										</div>
									}
								/>
							</div>
						</div>
					</section>

					<section className="flex flex-col gap-12 rounded-md border border-border-default bg-control-bg p-16">
						<div className="flex flex-wrap items-center justify-between gap-8">
							<div className="flex items-center gap-8">
								<RiGlobalLine className="size-16 shrink-0 text-text-muted" aria-hidden="true" />
								<span className="tr-title-compact text-text-default">
									{t("settings.sandbox.network.title")}
								</span>
							</div>
							<span className="rounded-sm border border-border-default bg-container-content-bg px-8 py-2 tr-text-metadata text-text-muted">
								{t("settings.sandbox.network.allow.count", {
									count: status.settings.network.allow.length,
								})}
							</span>
						</div>

						<div className="border-t border-border-muted pt-12">
							<SettingsRow
								label={t("settings.sandbox.network.mode")}
								description={t("settings.sandbox.network.modeDescription")}
								control={
									<SettingsChoice
										label={t("settings.sandbox.network.mode")}
										options={[
											{ id: "allowlist", label: t("settings.sandbox.network.allowlist") },
											{ id: "none", label: t("settings.sandbox.network.none") },
										]}
										value={status.settings.network.mode === "none" ? "none" : "allowlist"}
										onSelect={(mode) => update({ network: { ...status.settings.network, mode } })}
										testId="sandbox-network-mode"
									/>
								}
							/>
						</div>

						<div className="flex flex-col gap-8 border-t border-border-muted pt-12">
							<div className="flex flex-col gap-2">
								<span className="tr-text-ui text-text-default">
									{t("settings.sandbox.network.allow.label")}
								</span>
								<p className="m-0 tr-text-metadata text-text-muted">
									{t("settings.sandbox.network.allow.description")}
								</p>
							</div>

							<div className="flex flex-wrap gap-6 rounded-sm border border-border-default bg-container-content-bg p-12">
								{status.settings.network.allow.length === 0 ? (
									<span className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.network.allow.empty")}
									</span>
								) : (
									status.settings.network.allow.map((entry) => (
										<span
											key={entry}
											className="inline-flex items-center gap-4 rounded-sm border border-border-default bg-control-bg px-8 py-2 tr-code-text-small text-text-default"
										>
											{entry}
											<IconButton
												variant="ghost"
												size="s"
												icon={RiCloseLine}
												label={t("settings.sandbox.network.allow.remove", { domain: entry })}
												tooltip={t("settings.sandbox.network.allow.remove", { domain: entry })}
												onClick={() => removeDomain(entry)}
											/>
										</span>
									))
								)}
							</div>

							<div className="flex items-center gap-8">
								<Input
									type="text"
									value={domain}
									placeholder={t("settings.sandbox.network.allow.placeholder")}
									aria-label={t("settings.sandbox.network.allow.placeholder")}
									onChange={(event) => setDomain(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter" && !isImeComposing(event.nativeEvent)) {
											event.preventDefault();
											addDomain();
										}
									}}
								/>
								<Button
									variant="outline"
									size="m"
									iconLeft={RiAddLine}
									disabled={domain.trim().length === 0}
									onClick={addDomain}
								>
									{t("settings.sandbox.network.allow.add")}
								</Button>
							</div>
							<p className="m-0 tr-text-metadata text-text-subtle">
								{t("settings.sandbox.network.allow.restartHint")}
							</p>
						</div>

						<div className="flex flex-col gap-8 border-t border-border-muted pt-12">
							<div className="flex flex-col gap-2">
								<span className="tr-text-ui text-text-default">
									{t("settings.sandbox.network.privateCidrs.label")}
								</span>
								<p className="m-0 tr-text-metadata text-text-muted">
									{t("settings.sandbox.network.privateCidrs.description")}
								</p>
							</div>

							<div className="flex flex-wrap gap-6 rounded-sm border border-border-default bg-container-content-bg p-12">
								{privateCidrs.length === 0 ? (
									<span className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.network.privateCidrs.empty")}
									</span>
								) : (
									privateCidrs.map((entry) => (
										<span
											key={entry}
											className="inline-flex items-center gap-4 rounded-sm border border-border-default bg-control-bg px-8 py-2 tr-code-text-small text-text-default"
										>
											{entry}
											<IconButton
												variant="ghost"
												size="s"
												icon={RiCloseLine}
												label={t("settings.sandbox.network.privateCidrs.remove", { cidr: entry })}
												tooltip={t("settings.sandbox.network.privateCidrs.remove", { cidr: entry })}
												onClick={() => removePrivateCidr(entry)}
											/>
										</span>
									))
								)}
							</div>

							<div className="flex items-center gap-8">
								<Input
									type="text"
									data-testid="sandbox-private-cidr-input"
									value={privateCidr}
									placeholder={t("settings.sandbox.network.privateCidrs.placeholder")}
									aria-label={t("settings.sandbox.network.privateCidrs.placeholder")}
									onChange={(event) => setPrivateCidr(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter" && !isImeComposing(event.nativeEvent)) {
											event.preventDefault();
											addPrivateCidr();
										}
									}}
								/>
								<Button
									variant="outline"
									size="m"
									iconLeft={RiAddLine}
									data-testid="sandbox-private-cidr-add"
									disabled={privateCidr.trim().length === 0}
									onClick={addPrivateCidr}
								>
									{t("settings.sandbox.network.privateCidrs.add")}
								</Button>
							</div>
							<p className="m-0 tr-text-metadata text-text-subtle">
								{t("settings.sandbox.network.privateCidrs.securityNote")}
							</p>
						</div>
					</section>

					<SettingsNotice variant="info" rowId="sandbox-host-bridges" testId="sandbox-host-bridges">
						{t("settings.sandbox.hostBridges")}
					</SettingsNotice>

					<section className="flex flex-col gap-12 rounded-md border border-border-default bg-control-bg p-16">
						<div className="flex flex-wrap items-center justify-between gap-8">
							<div className="flex items-center gap-8">
								<RiLinksLine className="size-16 shrink-0 text-text-muted" aria-hidden="true" />
								<span className="tr-title-compact text-text-default">
									{t("settings.sandbox.links.title")}
								</span>
							</div>
							<span className="rounded-sm border border-border-default bg-container-content-bg px-8 py-2 tr-text-metadata text-text-muted">
								{t("settings.sandbox.links.count", { count: links.length })}
							</span>
						</div>
						<p className="m-0 border-t border-border-muted pt-12 tr-text-metadata text-text-muted">
							{t("settings.sandbox.links.description")}
						</p>

						<div className="flex flex-col gap-6 rounded-sm border border-border-default bg-container-content-bg p-12">
							{links.length === 0 ? (
								<span className="tr-text-metadata text-text-muted">
									{t("settings.sandbox.links.empty")}
								</span>
							) : (
								links.map((link) => {
									const sourceEnv = status.environments.find(
										(e) => e.id === link.sourceEnvironmentId,
									);
									const targetEnv = status.environments.find(
										(e) => e.id === link.targetEnvironmentId,
									);
									const url = `http://${link.alias}.sandbox.internal:${link.listenPort}`;
									return (
										<div
											key={link.id}
											className="flex flex-wrap items-center gap-8 rounded-sm border border-border-default bg-control-bg px-8 py-6"
										>
											<span className="tr-text-ui text-text-default">
												{sourceEnv?.name ?? link.sourceEnvironmentId.slice(0, 8)} →{" "}
												{targetEnv?.name ?? link.targetEnvironmentId.slice(0, 8)}:{link.targetPort}
											</span>
											<code className="rounded-xs bg-container-content-bg px-6 py-2 tr-code-text-small text-text-muted">
												{url}
											</code>
											<div className="ml-auto">
												<IconButton
													variant="ghost"
													size="s"
													icon={RiDeleteBinLine}
													label={t("settings.sandbox.links.remove", { alias: link.alias })}
													tooltip={t("settings.sandbox.links.remove", { alias: link.alias })}
													disabled={busy === link.id}
													onClick={() => removeLink(link.id)}
												/>
											</div>
										</div>
									);
								})
							)}
						</div>

						{status.environments.length >= 2 ? (
							<div className="grid gap-8 sm:grid-cols-2">
								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.links.source")}
									</span>
									<select
										value={linkSourceId}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setLinkSourceId(value);
										}}
										className="min-h-32 rounded-sm border border-control-border-default bg-container-content-bg px-8 tr-text-ui text-text-default focus-visible:focus-ring"
									>
										<option value="">{t("settings.sandbox.links.source")}</option>
										{status.environments.map((env) => (
											<option key={env.id} value={env.id}>
												{env.name}
											</option>
										))}
									</select>
								</label>
								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.links.target")}
									</span>
									<select
										value={linkTargetId}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setLinkTargetId(value);
										}}
										className="min-h-32 rounded-sm border border-control-border-default bg-container-content-bg px-8 tr-text-ui text-text-default focus-visible:focus-ring"
									>
										<option value="">{t("settings.sandbox.links.target")}</option>
										{status.environments.map((env) => (
											<option key={env.id} value={env.id}>
												{env.name}
											</option>
										))}
									</select>
								</label>
								<label htmlFor="sandbox-link-port" className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.links.port")}
									</span>
									<Input
										id="sandbox-link-port"
										type="number"
										value={linkPort}
										placeholder={t("settings.sandbox.links.portPlaceholder")}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setLinkPort(value);
										}}
									/>
								</label>
								<label htmlFor="sandbox-link-alias" className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.links.alias")}
									</span>
									<Input
										id="sandbox-link-alias"
										type="text"
										value={linkAlias}
										placeholder={t("settings.sandbox.links.aliasPlaceholder")}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setLinkAlias(value);
										}}
									/>
								</label>
								<div className="sm:col-span-2 flex justify-end">
									<Button
										variant="outline"
										size="m"
										iconLeft={RiAddLine}
										disabled={!canCreateLink || busy === "links"}
										data-testid="sandbox-link-create"
										onClick={createLink}
									>
										{t("settings.sandbox.links.add")}
									</Button>
								</div>
							</div>
						) : null}
					</section>

					<section className="flex flex-col gap-12 rounded-md border border-border-default bg-control-bg p-16">
						<div className="flex flex-wrap items-center justify-between gap-8">
							<span className="tr-title-compact text-text-default">
								{t("settings.sandbox.environments.title")}
							</span>
							<div className="flex flex-wrap items-center gap-6">
								<Button
									variant="outline"
									size="s"
									iconLeft={RiDeleteBinLine}
									disabled={!engine.available || busy === "prune"}
									data-testid="sandbox-prune"
									onClick={pruneCache}
								>
									{busy === "prune"
										? t("settings.sandbox.prune.running")
										: t("settings.sandbox.prune.action")}
								</Button>
								<span className="rounded-sm border border-border-default bg-container-content-bg px-8 py-2 tr-text-metadata text-text-muted">
									{`${status.environments.length} / ${status.settings.maxEnvironments}`}
								</span>
							</div>
						</div>
						{lastPrune ? (
							<p
								data-testid="sandbox-prune-summary"
								className="m-0 tr-text-metadata text-text-muted"
							>
								{t("settings.sandbox.prune.done", {
									orphans: lastPrune.orphansRemoved,
									images: lastPrune.imagesRemoved,
									imagesReclaimed: lastPrune.imagesReclaimed,
									buildCache: lastPrune.buildCacheReclaimed,
								})}
							</p>
						) : null}

						{status.environments.length === 0 ? (
							<div
								data-testid="sandbox-no-environments"
								className="rounded-sm border border-border-default bg-container-content-bg px-16 py-16 tr-text-metadata text-text-muted"
							>
								{t("settings.sandbox.environments.empty")}
							</div>
						) : (
							<div className="flex flex-col gap-8">
								{status.environments.map((environment) => {
									const lines = denials[environment.id];
									const active = environment.state === "running" || environment.state === "idle";
									return (
										<div
											key={environment.id}
											data-testid={`sandbox-environment-${environment.id}`}
											className="flex flex-col gap-8 rounded-sm border border-border-default bg-container-content-bg p-12"
										>
											<div className="flex flex-col gap-8 sm:flex-row sm:items-center sm:justify-between">
												<div className="flex min-w-0 flex-1 flex-col gap-4">
													<div className="flex flex-wrap items-center gap-8">
														<span className="tr-text-ui text-text-default">{environment.name}</span>
														<span
															className={
																active
																	? "rounded-sm border border-feedback-success bg-feedback-success-subtle px-6 py-2 tr-text-metadata text-feedback-success"
																	: environment.state === "error"
																		? "rounded-sm border border-feedback-error bg-feedback-error-subtle px-6 py-2 tr-text-metadata text-feedback-error"
																		: "rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-muted"
															}
														>
															{t(STATE_LABELS[environment.state])}
														</span>
														<span className="rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-subtle">
															{t(MODE_LABELS[environment.mode])}
														</span>
														{environment.ingressPort ? (
															<span className="rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-code-text-small text-text-muted">
																{t("settings.sandbox.ingress", { port: environment.ingressPort })}
															</span>
														) : null}
													</div>
													{environment.lastError ? (
														<p className="m-0 tr-text-metadata text-feedback-error">
															{environment.lastError}
														</p>
													) : null}
												</div>

												<div className="flex shrink-0 items-center gap-4">
													{active ? (
														<IconButton
															variant="ghost"
															size="s"
															icon={RiFileListLine}
															label={t("settings.sandbox.denials.action")}
															tooltip={t("settings.sandbox.denials.action")}
															disabled={denialsBusy === environment.id}
															onClick={() => loadDenials(environment)}
														/>
													) : null}
													{environment.state === "running" ? (
														<IconButton
															variant="ghost"
															size="s"
															icon={RiStopLine}
															label={t("settings.sandbox.stop")}
															tooltip={t("settings.sandbox.stop")}
															disabled={busy === environment.id}
															onClick={() => run(environment, "stop")}
														/>
													) : (
														<>
															<IconButton
																variant="ghost"
																size="s"
																icon={RiPlayLine}
																label={t("settings.sandbox.start")}
																tooltip={t("settings.sandbox.start")}
																disabled={busy === environment.id}
																onClick={() => run(environment, "start")}
															/>
															<IconButton
																variant="ghost"
																size="s"
																icon={RiDeleteBinLine}
																label={t("settings.sandbox.remove")}
																tooltip={t("settings.sandbox.remove")}
																disabled={busy === environment.id}
																onClick={() => run(environment, "remove")}
															/>
														</>
													)}
												</div>
											</div>

											{lines ? (
												<div
													data-testid={`sandbox-denials-${environment.id}`}
													className="flex flex-col gap-4 rounded-sm border border-border-default bg-control-bg p-8"
												>
													<span className="tr-text-metadata text-text-default">
														{t("settings.sandbox.denials.title", { name: environment.name })}
													</span>
													{lines.length === 0 ? (
														<span className="tr-text-metadata text-text-muted">
															{t("settings.sandbox.denials.empty")}
														</span>
													) : (
														lines.map((line, index) => (
															<code
																key={`${index}-${line}`}
																className="break-all tr-code-text-small text-text-muted"
															>
																{line}
															</code>
														))
													)}
												</div>
											) : null}
										</div>
									);
								})}
							</div>
						)}
					</section>
				</div>
			) : null}
		</SettingsPage>
	);
}
