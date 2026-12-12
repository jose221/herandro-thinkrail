import { RiAddLine, RiCloseLine, RiFileListLine, RiPlayLine, RiStopLine } from "@remixicon/react";
import {
	SANDBOX_PROTOCOL_VERSION,
	type SandboxEnvironment,
	type SandboxMode,
	type SandboxSettings as SandboxSettingsData,
	type SandboxStatus,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { isImeComposing } from "@thinkrail/ui/keyboard";
import { Switch } from "@thinkrail/ui/switch";
import { useCallback, useEffect, useState } from "react";
import {
	SETTINGS_INPUT,
	SettingsChoice,
	type SettingsChoiceOption,
	SettingsGroup,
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

export function SandboxSettings() {
	const t = useT();
	const protocolVersion = useAppStore((s) => s.protocolVersion);
	const supported = protocolVersion !== null && protocolVersion >= SANDBOX_PROTOCOL_VERSION;
	const [status, setStatus] = useState<SandboxStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [denialsBusy, setDenialsBusy] = useState<string | null>(null);
	const [denials, setDenials] = useState<Record<string, string[]>>({});
	const [domain, setDomain] = useState("");

	const load = useCallback(() => {
		if (!supported) {
			setLoading(false);
			return;
		}
		getTransport()
			.request("sandbox.status", {})
			.then(
				(next) => {
					setStatus(next);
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
				(next) => setStatus(next),
				(error: unknown) => {
					toast.error(errorText(error), t("settings.sandbox.changeFailed"));
					load();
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

	const run = (environment: SandboxEnvironment, action: "start" | "stop") => {
		setBusy(environment.id);
		const startParams =
			environment.state === "error" && environment.workspaceIds[0]
				? { workspaceId: environment.workspaceIds[0] }
				: { environmentId: environment.id };
		getTransport()
			.request(action === "start" ? "sandbox.start" : "sandbox.stop", startParams)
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
			{status ? (
				<>
					<SettingsGroup title={t("settings.sandbox.engine.title")} scope="device">
						<SettingsRow
							label={t("settings.sandbox.engine.label")}
							description={
								status.engine.available
									? t("settings.sandbox.engine.ready", {
											version: status.engine.version ?? "—",
										})
									: (status.engine.detail ?? t("settings.sandbox.engine.missing"))
							}
							control={
								<span
									data-testid="sandbox-engine-status"
									className={
										status.engine.available
											? "text-feedback-success tr-text-metadata"
											: "text-feedback-warning tr-text-metadata"
									}
								>
									{status.engine.available
										? t("settings.sandbox.engine.available")
										: t("settings.sandbox.engine.unavailable")}
								</span>
							}
						/>
						<SettingsRow
							label={t("settings.sandbox.enable.label")}
							description={t("settings.sandbox.enable.description")}
							control={
								<Switch
									checked={status.settings.enabled}
									label={t("settings.sandbox.enable.label")}
									disabled={!status.engine.available || busy === "settings"}
									onCheckedChange={setEnabled}
									testId="sandbox-enable"
								/>
							}
						/>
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
					</SettingsGroup>

					<SettingsGroup title={t("settings.sandbox.network.title")} scope="device">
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
						<SettingsRow
							layout="stacked"
							label={t("settings.sandbox.network.allow.label")}
							description={t("settings.sandbox.network.allow.description")}
							control={
								<span className="flex flex-col gap-8">
									<span className="flex flex-wrap gap-4">
										{status.settings.network.allow.length === 0 ? (
											<span className="tr-text-metadata text-text-muted">
												{t("settings.sandbox.network.allow.empty")}
											</span>
										) : (
											status.settings.network.allow.map((entry) => (
												<span
													key={entry}
													className="inline-flex items-center gap-4 rounded-xs border border-border-default px-8 py-2 tr-code-text text-text-default"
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
									</span>
									<span className="flex items-center gap-4">
										<input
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
											className={SETTINGS_INPUT}
										/>
										<Button
											variant="outline"
											size="s"
											iconLeft={RiAddLine}
											disabled={domain.trim().length === 0}
											onClick={addDomain}
										>
											{t("settings.sandbox.network.allow.add")}
										</Button>
									</span>
									<p className="tr-text-metadata text-text-muted">
										{t("settings.sandbox.network.allow.restartHint")}
									</p>
								</span>
							}
						/>
					</SettingsGroup>

					<SettingsNotice
						variant="neutral"
						rowId="sandbox-host-bridges"
						testId="sandbox-host-bridges"
					>
						{t("settings.sandbox.hostBridges")}
					</SettingsNotice>

					<SettingsGroup title={t("settings.sandbox.environments.title")} scope="device">
						{status.environments.length === 0 ? (
							<SettingsNotice
								variant="neutral"
								rowId="sandbox-no-environments"
								testId="sandbox-no-environments"
							>
								{t("settings.sandbox.environments.empty")}
							</SettingsNotice>
						) : (
							status.environments.map((environment) => (
								<SettingsRow
									key={environment.id}
									label={environment.name}
									description={
										`${t(MODE_LABELS[environment.mode])} · ${t(STATE_LABELS[environment.state])}` +
										(environment.ingressPort
											? ` · ${t("settings.sandbox.ingress", { port: environment.ingressPort })}`
											: "")
									}
									testId={`sandbox-environment-${environment.id}`}
									control={
										<span className="flex items-center gap-4">
											{environment.state === "running" || environment.state === "idle" ? (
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
												<IconButton
													variant="ghost"
													size="s"
													icon={RiPlayLine}
													label={t("settings.sandbox.start")}
													tooltip={t("settings.sandbox.start")}
													disabled={busy === environment.id}
													onClick={() => run(environment, "start")}
												/>
											)}
										</span>
									}
								/>
							))
						)}
					</SettingsGroup>

					{status.environments.map((environment) => {
						const lines = denials[environment.id];
						if (!lines) return null;
						return (
							<SettingsNotice
								key={`denials-${environment.id}`}
								variant={lines.length > 0 ? "warning" : "neutral"}
								rowId={`sandbox-denials-${environment.id}`}
								testId={`sandbox-denials-${environment.id}`}
							>
								<span className="flex flex-col gap-2">
									<span>{t("settings.sandbox.denials.title", { name: environment.name })}</span>
									{lines.length === 0 ? (
										<span>{t("settings.sandbox.denials.empty")}</span>
									) : (
										lines.map((line, index) => (
											<code
												key={`${index}-${line}`}
												className="break-all tr-text-metadata text-text-muted"
											>
												{line}
											</code>
										))
									)}
								</span>
							</SettingsNotice>
						);
					})}
				</>
			) : null}
		</SettingsPage>
	);
}
