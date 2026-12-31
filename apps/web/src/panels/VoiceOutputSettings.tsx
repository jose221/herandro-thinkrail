import {
	RiAlertLine,
	RiCheckLine,
	RiCloseLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiExternalLinkLine,
	RiKeyLine,
	RiLoader4Line,
	RiStopFill,
	RiVolumeUpLine,
} from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogPanel,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { Input } from "@thinkrail/ui/input";
import { Switch } from "@thinkrail/ui/switch";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useModelCatalog } from "@/chat/useModelCatalog";
import { useModelPreferences } from "@/chat/useModelPreferences";
import {
	SettingsGroup,
	SettingsPage,
	SettingsRow,
	useSettingsDialogContainer,
} from "@/settingsKit";
import { selectPickerModels, toast, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import {
	hydrateTtsConfig,
	readTtsConfig,
	speakMessage,
	type TtsConfig,
	type TtsMode,
	useTtsPlayerState,
	writeTtsConfig,
} from "@/tts";
import {
	AiModelConfigControl,
	toAcpModelSelection,
	toSelectedAcpModel,
} from "./AiModelConfigControl";
import { VoiceDictionarySettings } from "./VoiceDictionarySettings";

interface TtsHardwareView {
	summary: string;
	appleSilicon: boolean;
	totalRamGb: number;
}

interface TtsModelView {
	id: string;
	name: string;
	org: string;
	hfUrl: string;
	hfRepo: string;
	requiresHfToken: boolean;
	languages: Array<"es" | "en">;
	multilingualNote: string;
	quantization: string;
	diskMb: number;
	avgRamMb: number;
	minRamGb: number;
	recommendedRamGb: number;
	prefersGpu: boolean;
	speakers: string[];
	speakerLabels?: Record<string, string> | undefined;
	license: string;
	installCommand: string;
	installed: boolean;
	downloadState: "idle" | "downloading" | "error";
	downloadPhase?: "listing" | "downloading" | "installing" | "done" | "error" | undefined;
	downloadProgress?: number | undefined;
	downloadFile?: string | undefined;
	downloadedBytes?: number | undefined;
	totalBytes?: number | undefined;
	completedFiles?: number | undefined;
	totalFiles?: number | undefined;
	downloadError?: string | undefined;
	needsHfToken?: boolean | undefined;
	compatibility: "optimal" | "ok" | "warning";
	compatibilityReason: string;
}

function formatMb(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
	if (mb >= 10) return `${mb.toFixed(0)} MB`;
	return `${mb.toFixed(1)} MB`;
}

export function VoiceOutputPage() {
	const t = useT();
	return (
		<SettingsPage
			title={t("settings.nav.voiceOutput")}
			description={t("tts.settings.enableDescription")}
			testId="settings-voice-output-page"
		>
			<div className="flex flex-col gap-16">
				<VoiceOutputSettings />
				<VoiceDictionarySettings />
			</div>
		</SettingsPage>
	);
}

export function VoiceOutputSettings() {
	const t = useT();
	const playerState = useTtsPlayerState();
	const [config, setConfig] = useState<TtsConfig>(() => readTtsConfig());
	const [hardware, setHardware] = useState<TtsHardwareView | null>(null);
	const [hasHfToken, setHasHfToken] = useState(false);
	const [catalog, setCatalog] = useState<TtsModelView[]>([]);
	const [expandedId, setExpandedId] = useState<string | null>(null);
	const [hfModalOpen, setHfModalOpen] = useState(false);
	const [hfTokenInput, setHfTokenInput] = useState("");
	const [hfSaving, setHfSaving] = useState(false);
	const [pendingDownloadId, setPendingDownloadId] = useState<string | null>(null);

	const update = (patch: Partial<TtsConfig>) => {
		setConfig((prev) => {
			const next = { ...prev, ...patch };
			writeTtsConfig(next);
			return next;
		});
	};

	const loadStatus = useCallback(async () => {
		try {
			const res = await getTransport().request("tts.status", {});
			setHardware(res.hardware);
			setHasHfToken(res.hasHfToken);
			setCatalog(res.models);
			setConfig(hydrateTtsConfig(res.config));
		} catch {
			// Host may not expose tts.status yet.
		}
	}, []);

	useEffect(() => {
		void loadStatus();
	}, [loadStatus]);

	const anyDownloading = catalog.some((m) => m.downloadState === "downloading");
	useEffect(() => {
		if (!anyDownloading) return;
		const timer = window.setInterval(() => {
			void loadStatus();
		}, 500);
		return () => window.clearInterval(timer);
	}, [anyDownloading, loadStatus]);

	const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
	const acpClients = useAppStore((s) => s.acpClients);
	const allModels = useAppStore((s) => s.models);
	const hiddenModels = useAppStore((s) => s.hiddenModels);
	const { refreshing: modelsRefreshing, refresh: refreshModels } = useModelCatalog();
	const preferences = useModelPreferences(allModels);
	const dialogContainer = useSettingsDialogContainer();

	const currentTableModel = useMemo(() => {
		if (!config.tableModel) return null;
		return (
			allModels.find(
				(m) => `${m.provider}/${m.id}` === config.tableModel || m.id === config.tableModel,
			) ?? null
		);
	}, [allModels, config.tableModel]);

	const pickerTableModels = useMemo(
		() => selectPickerModels(allModels, hiddenModels, currentTableModel ? [currentTableModel] : []),
		[allModels, hiddenModels, currentTableModel],
	);

	const selectedTableAcp = useMemo(
		() => toSelectedAcpModel(config.tableAcp, acpClients),
		[config.tableAcp, acpClients],
	);

	const esModels = useMemo(() => catalog.filter((m) => m.languages.includes("es")), [catalog]);
	const enModels = useMemo(() => catalog.filter((m) => m.languages.includes("en")), [catalog]);
	const esSelected = esModels.find((m) => m.id === config.spanishModelId) ?? esModels[0];
	const enSelected = enModels.find((m) => m.id === config.englishModelId) ?? enModels[0];

	const openHfModal = (forModelId: string | null = null) => {
		setPendingDownloadId(forModelId);
		setHfTokenInput("");
		setHfModalOpen(true);
	};

	const startDownload = async (id: string) => {
		const model = catalog.find((m) => m.id === id);
		if (model?.requiresHfToken && !hasHfToken) {
			openHfModal(id);
			return;
		}
		try {
			const res = await getTransport().request("tts.downloadModel", { id });
			if (!res.ok) {
				if (res.needsHfToken) {
					openHfModal(id);
					return;
				}
				toast.error(res.error ?? t("tts.settings.downloadFailed"));
				await loadStatus();
				return;
			}
			toast.success(t("tts.settings.downloadStarted"));
			await loadStatus();
		} catch {
			toast.error(t("tts.settings.downloadFailed"));
		}
	};

	const cancelDownload = async (id: string) => {
		try {
			await getTransport().request("tts.cancelDownload", { id });
			await loadStatus();
		} catch {
			// Ignore cancel errors.
		}
	};

	const saveHfKey = async () => {
		const trimmed = hfTokenInput.trim();
		setHfSaving(true);
		try {
			const res = await getTransport().request("tts.setHfToken", { token: trimmed });
			setHasHfToken(res.hasHfToken);
			setHfModalOpen(false);
			setHfTokenInput("");
			toast.success(
				trimmed ? t("tts.settings.hfModalSavedToast") : t("tts.settings.hfModalRemovedToast"),
			);
			const modelToStart = pendingDownloadId;
			setPendingDownloadId(null);
			await loadStatus();
			if (trimmed && modelToStart) {
				await startDownload(modelToStart);
			}
		} catch {
			toast.error(t("tts.settings.hfModalSaveFailed"));
		} finally {
			setHfSaving(false);
		}
	};

	const removeLocalModel = async (id: string) => {
		try {
			await getTransport().request("tts.removeModel", { id });
			toast.success(t("tts.settings.deleted"));
			await loadStatus();
		} catch {
			toast.error(t("tts.settings.deleteFailed"));
		}
	};

	return (
		<SettingsGroup title={t("tts.settings.group")} testId="settings-voice-output">
			<SettingsRow
				rowId="tts-enabled"
				label={t("tts.settings.enable")}
				description={t("tts.settings.enableDescription")}
				control={
					<Switch
						checked={config.enabled}
						label={t("tts.settings.enable")}
						testId="settings-tts-toggle"
						tabIndex={0}
						onCheckedChange={(val) => update({ enabled: val })}
					/>
				}
			/>

			{config.enabled ? (
				<>
					<SettingsRow
						rowId="tts-mode"
						label={t("tts.settings.mode")}
						description={t("tts.settings.modeDescription")}
						control={
							<div className="flex items-center gap-8">
								<span className="inline-flex items-center gap-4 rounded-sm bg-primary-subtle px-8 py-4 text-primary tr-text-metadata">
									<RiCheckLine className="size-12" />
									{t("tts.settings.modeActive")}:{" "}
									{config.mode === "local"
										? t("tts.settings.modeLocal")
										: t("tts.settings.modeOpenai")}
								</span>
								<select
									aria-label={t("tts.settings.mode")}
									data-testid="settings-tts-mode-select"
									value={config.mode}
									onChange={(e) => {
										const next: TtsMode = e.currentTarget.value === "local" ? "local" : "openai";
										update({ mode: next });
									}}
									className="h-control-m rounded-md bg-control-bg px-8 text-text-default tr-text-metadata"
								>
									<option value="local">{t("tts.settings.modeLocal")}</option>
									<option value="openai">{t("tts.settings.modeOpenai")}</option>
								</select>
							</div>
						}
					/>

					{config.mode === "openai" ? (
						<>
							<SettingsRow
								rowId="tts-openai-url"
								label={t("tts.settings.baseUrl")}
								description={t("tts.settings.baseUrlDescription")}
								control={
									<Input
										value={config.openaiBaseUrl}
										placeholder="https://api.openai.com/v1"
										className="w-240"
										onChange={(e) => update({ openaiBaseUrl: e.target.value })}
									/>
								}
							/>
							<SettingsRow
								rowId="tts-openai-key"
								label={t("tts.settings.apiKey")}
								description={t("tts.settings.apiKeyDescription")}
								control={
									<Input
										type="password"
										value={config.openaiApiKey}
										placeholder="sk-... (optional)"
										className="w-240"
										onChange={(e) => update({ openaiApiKey: e.target.value })}
									/>
								}
							/>
							<SettingsRow
								rowId="tts-openai-model"
								label={t("tts.settings.model")}
								control={
									<Input
										value={config.openaiModel}
										placeholder="gpt-4o-mini-tts"
										className="w-192"
										onChange={(e) => update({ openaiModel: e.target.value })}
									/>
								}
							/>
							<SettingsRow
								rowId="tts-openai-voice"
								label={t("tts.settings.voice")}
								control={
									<div className="flex items-center gap-8">
										<Input
											value={config.openaiVoice}
											placeholder="alloy"
											className="w-160"
											onChange={(e) => update({ openaiVoice: e.target.value })}
										/>
										<Button
											variant="outline"
											size="s"
											iconLeft={
												playerState.activeId === "tts-test"
													? playerState.phase === "preparing"
														? RiLoader4Line
														: RiStopFill
													: RiVolumeUpLine
											}
											className={cn(
												playerState.activeId === "tts-test" &&
													playerState.phase === "preparing" &&
													"[&_svg]:animate-spin",
											)}
											onClick={() =>
												void speakMessage("tts-test", "Hola, voice output is ready in ThinkRail.")
											}
										>
											{playerState.activeId === "tts-test"
												? playerState.phase === "preparing"
													? t("tts.settings.testPreparing")
													: t("tts.settings.testPlaying")
												: t("tts.settings.test")}
										</Button>
									</div>
								}
							/>
						</>
					) : (
						<div className="flex flex-col gap-12 py-8">
							<div className="flex flex-col gap-4 border-b border-border-muted pb-12">
								{hardware ? (
									<div className="flex flex-wrap items-center justify-between gap-8 pb-4 tr-text-metadata">
										<div className="flex flex-col gap-2">
											<span className="text-text-default">{hardware.summary}</span>
											<span className="text-text-muted">{t("tts.settings.localServerHint")}</span>
										</div>
										<div className="flex items-center gap-4">
											<Button
												variant={hasHfToken ? "ghost" : "outline"}
												size="s"
												iconLeft={RiKeyLine}
												data-testid="settings-tts-hf-key"
												onClick={() => openHfModal(null)}
											>
												{hasHfToken ? t("tts.settings.hfKeySaved") : t("tts.settings.hfKeyAdd")}
											</Button>
											{hasHfToken ? (
												<IconButton
													variant="ghost"
													size="s"
													tone="danger"
													icon={RiDeleteBinLine}
													label={t("tts.settings.hfModalRemove")}
													onClick={() => {
														void (async () => {
															setHfSaving(true);
															try {
																const res = await getTransport().request("tts.setHfToken", {
																	token: "",
																});
																setHasHfToken(res.hasHfToken);
																toast.success(t("tts.settings.hfModalRemovedToast"));
																await loadStatus();
															} catch {
																toast.error(t("tts.settings.hfModalSaveFailed"));
															} finally {
																setHfSaving(false);
															}
														})();
													}}
												/>
											) : null}
										</div>
									</div>
								) : null}

								{esSelected ? (
									<SettingsRow
										rowId="tts-es-model"
										label={t("tts.settings.spanishModel")}
										control={
											<div className="flex flex-wrap items-center gap-6">
												<select
													value={esSelected.id}
													onChange={(e) => {
														const next = esModels.find((m) => m.id === e.currentTarget.value);
														update({
															spanishModelId: e.currentTarget.value,
															...(next?.speakers[0] ? { spanishVoice: next.speakers[0] } : {}),
														});
													}}
													className="h-control-m rounded-md bg-control-bg px-8 text-text-default tr-text-metadata"
												>
													{esModels.map((m) => (
														<option key={m.id} value={m.id}>
															{m.name} ({m.diskMb} MB)
														</option>
													))}
												</select>
												<select
													value={
														esSelected.speakers.includes(config.spanishVoice)
															? config.spanishVoice
															: (esSelected.speakers[0] ?? "")
													}
													onChange={(e) => update({ spanishVoice: e.currentTarget.value })}
													className="h-control-m rounded-md bg-control-bg px-8 text-text-default tr-text-metadata"
												>
													{esSelected.speakers.map((s) => (
														<option key={s} value={s}>
															{esSelected.speakerLabels?.[s] ?? s}
														</option>
													))}
												</select>
												<Button
													variant="outline"
													size="s"
													iconLeft={
														playerState.activeId === "tts-test-es"
															? playerState.phase === "preparing"
																? RiLoader4Line
																: RiStopFill
															: RiVolumeUpLine
													}
													className={cn(
														playerState.activeId === "tts-test-es" &&
															playerState.phase === "preparing" &&
															"[&_svg]:animate-spin",
													)}
													onClick={() =>
														void speakMessage("tts-test-es", t("tts.settings.testSampleEs"), {
															modelId: esSelected.id,
															voice: config.spanishVoice || esSelected.speakers[0] || "Vivian",
															language: "es",
														})
													}
												>
													{playerState.activeId === "tts-test-es"
														? playerState.phase === "preparing"
															? t("tts.settings.testPreparing")
															: t("tts.settings.testPlaying")
														: t("tts.settings.test")}
												</Button>
											</div>
										}
									/>
								) : null}

								{enSelected ? (
									<SettingsRow
										rowId="tts-en-model"
										label={t("tts.settings.englishModel")}
										control={
											<div className="flex flex-wrap items-center gap-6">
												<select
													value={enSelected.id}
													onChange={(e) => {
														const next = enModels.find((m) => m.id === e.currentTarget.value);
														update({
															englishModelId: e.currentTarget.value,
															...(next?.speakers[0] ? { englishVoice: next.speakers[0] } : {}),
														});
													}}
													className="h-control-m rounded-md bg-control-bg px-8 text-text-default tr-text-metadata"
												>
													{enModels.map((m) => (
														<option key={m.id} value={m.id}>
															{m.name} ({m.diskMb} MB)
														</option>
													))}
												</select>
												<select
													value={
														enSelected.speakers.includes(config.englishVoice)
															? config.englishVoice
															: (enSelected.speakers[0] ?? "")
													}
													onChange={(e) => update({ englishVoice: e.currentTarget.value })}
													className="h-control-m rounded-md bg-control-bg px-8 text-text-default tr-text-metadata"
												>
													{enSelected.speakers.map((s) => (
														<option key={s} value={s}>
															{enSelected.speakerLabels?.[s] ?? s}
														</option>
													))}
												</select>
												<Button
													variant="outline"
													size="s"
													iconLeft={
														playerState.activeId === "tts-test-en"
															? playerState.phase === "preparing"
																? RiLoader4Line
																: RiStopFill
															: RiVolumeUpLine
													}
													className={cn(
														playerState.activeId === "tts-test-en" &&
															playerState.phase === "preparing" &&
															"[&_svg]:animate-spin",
													)}
													onClick={() =>
														void speakMessage("tts-test-en", t("tts.settings.testSampleEn"), {
															modelId: enSelected.id,
															voice: config.englishVoice || enSelected.speakers[0] || "Serena",
															language: "en",
														})
													}
												>
													{playerState.activeId === "tts-test-en"
														? playerState.phase === "preparing"
															? t("tts.settings.testPreparing")
															: t("tts.settings.testPlaying")
														: t("tts.settings.test")}
												</Button>
											</div>
										}
									/>
								) : null}
							</div>

							<div className="flex flex-col divide-y divide-border-muted">
								{catalog.map((m) => {
									const isExpanded = expandedId === m.id;
									const isDownloading = m.downloadState === "downloading";
									const needsToken = Boolean((m.requiresHfToken || m.needsHfToken) && !hasHfToken);
									const pct = Math.round((m.downloadProgress ?? 0) * 100);
									return (
										<div key={m.id} className="flex flex-col gap-6 py-8">
											<div className="flex flex-wrap items-center justify-between gap-12">
												<button
													type="button"
													onClick={() => setExpandedId(isExpanded ? null : m.id)}
													className="flex min-w-0 flex-1 flex-col gap-2 text-left"
												>
													<div className="flex flex-wrap items-center gap-8">
														<span className="text-text-default tr-text-ui">{m.name}</span>
														<span className="text-text-muted tr-text-metadata">{m.org}</span>
														{m.installed ? (
															<span className="inline-flex items-center gap-4 text-primary tr-text-metadata">
																<RiCheckLine className="size-12" />
																{t("tts.settings.installed")}
															</span>
														) : null}
													</div>
													<div className="flex flex-wrap items-center gap-6 tr-text-metadata text-text-muted">
														<span>
															{m.quantization.toUpperCase()} · {m.diskMb} MB
														</span>
														<span>·</span>
														<span
															className={cn(
																"inline-flex items-center gap-4",
																m.compatibility === "warning"
																	? "text-feedback-warning"
																	: "text-text-muted",
															)}
														>
															{m.compatibility === "warning" ? (
																<RiAlertLine className="size-12" />
															) : null}
															{m.compatibilityReason}
														</span>
														{needsToken ? (
															<>
																<span>·</span>
																<span className="text-feedback-warning">
																	{t("tts.settings.hfKeyRequired")}
																</span>
															</>
														) : null}
													</div>
												</button>
												<div className="flex shrink-0 items-center gap-6">
													{m.installed ? (
														<>
															<Button
																variant="outline"
																size="s"
																iconLeft={
																	playerState.activeId === `tts-test-${m.id}`
																		? playerState.phase === "preparing"
																			? RiLoader4Line
																			: RiStopFill
																		: RiVolumeUpLine
																}
																className={cn(
																	playerState.activeId === `tts-test-${m.id}` &&
																		playerState.phase === "preparing" &&
																		"[&_svg]:animate-spin",
																)}
																onClick={() => {
																	const language = m.languages.includes("es") ? "es" : "en";
																	const sample =
																		language === "es"
																			? t("tts.settings.testSampleEs")
																			: t("tts.settings.testSampleEn");
																	const voice =
																		(language === "es"
																			? config.spanishModelId === m.id
																				? config.spanishVoice
																				: undefined
																			: config.englishModelId === m.id
																				? config.englishVoice
																				: undefined) ??
																		m.speakers[0] ??
																		"Vivian";
																	void speakMessage(`tts-test-${m.id}`, sample, {
																		modelId: m.id,
																		voice,
																		language,
																	});
																}}
															>
																{playerState.activeId === `tts-test-${m.id}`
																	? playerState.phase === "preparing"
																		? t("tts.settings.testPreparing")
																		: t("tts.settings.testPlaying")
																	: t("tts.settings.test")}
															</Button>
															<IconButton
																variant="ghost"
																size="s"
																tone="danger"
																icon={RiDeleteBinLine}
																label={t("common.delete")}
																onClick={() => void removeLocalModel(m.id)}
															/>
														</>
													) : isDownloading ? (
														<Button
															variant="outline"
															size="s"
															iconLeft={RiCloseLine}
															onClick={() => void cancelDownload(m.id)}
														>
															{pct > 0 ? `${pct}% · ` : ""}
															{t("tts.settings.cancelDownload")}
														</Button>
													) : needsToken ? (
														<Button
															variant="outline"
															size="s"
															iconLeft={RiKeyLine}
															onClick={() => openHfModal(m.id)}
														>
															{t("tts.settings.hfKeyAdd")}
														</Button>
													) : (
														<Button
															variant="ghost"
															size="s"
															iconLeft={RiDownloadLine}
															data-testid={`settings-tts-download-${m.id}`}
															onClick={() => void startDownload(m.id)}
														>
															{t("tts.settings.download")}
														</Button>
													)}
													<a
														href={m.hfUrl}
														target="_blank"
														rel="noopener noreferrer"
														aria-label={`Hugging Face: ${m.name}`}
														title={m.hfUrl}
														className="inline-flex size-24 items-center justify-center rounded-sm text-text-muted hover:bg-control-bg-hovered hover:text-text-default"
													>
														<RiExternalLinkLine className="size-14" />
													</a>
												</div>
											</div>
											{isDownloading ? (
												<div className="flex flex-col gap-4">
													<div className="flex flex-wrap items-center justify-between gap-6 tr-text-metadata text-text-muted">
														<span className="min-w-0 truncate">
															{m.downloadPhase === "listing"
																? t("tts.settings.phaseListing")
																: m.downloadPhase === "installing"
																	? t("tts.settings.phaseInstalling")
																	: (m.downloadFile ?? t("tts.settings.phaseDownloading"))}
														</span>
														<span className="shrink-0 tabular-nums">
															{m.totalFiles ? `${m.completedFiles ?? 0}/${m.totalFiles} · ` : ""}
															{m.downloadedBytes !== undefined && m.downloadedBytes > 0
																? `${formatMb(m.downloadedBytes)}${
																		m.totalBytes ? ` / ${formatMb(m.totalBytes)}` : ""
																	} · `
																: ""}
															{pct}%
														</span>
													</div>
													<progress
														value={Math.max(2, pct)}
														max={100}
														className="h-4 w-full overflow-hidden rounded-full bg-control-bg accent-primary"
													/>
												</div>
											) : null}
											{m.downloadState === "error" && m.downloadError ? (
												<div className="rounded-sm bg-feedback-warning-subtle px-8 py-4 text-feedback-warning tr-text-metadata">
													{m.downloadError}
												</div>
											) : null}
											{isExpanded ? (
												<div className="flex flex-col gap-4 rounded-sm bg-container-workspace-bg p-8 tr-text-metadata text-text-muted">
													<div>
														{m.multilingualNote} · {m.license} · Avg RAM: ~{m.avgRamMb} MB · Min{" "}
														{m.minRamGb} GB / Rec {m.recommendedRamGb} GB
													</div>
													<code className="overflow-x-auto rounded-xs bg-control-bg px-8 py-4 text-text-default tr-code-text">
														{m.installCommand}
													</code>
												</div>
											) : null}
										</div>
									);
								})}
							</div>
						</div>
					)}

					<SettingsRow
						rowId="tts-auto-language"
						label={t("tts.settings.autoLanguage")}
						description={t("tts.settings.autoLanguageDescription")}
						control={
							<Switch
								checked={config.autoLanguage}
								label={t("tts.settings.autoLanguage")}
								testId="settings-tts-auto-lang-toggle"
								tabIndex={0}
								onCheckedChange={(val) => update({ autoLanguage: val })}
							/>
						}
					/>

					<SettingsRow
						rowId="tts-tables"
						label={t("tts.settings.readTables")}
						description={t("tts.settings.readTablesDescription")}
						control={
							<Switch
								checked={config.readTablesAndCharts}
								label={t("tts.settings.readTables")}
								testId="settings-tts-tables-toggle"
								tabIndex={0}
								onCheckedChange={(val) => update({ readTablesAndCharts: val })}
							/>
						}
					/>

					{config.autoLanguage || config.readTablesAndCharts ? (
						<SettingsRow
							rowId="tts-tables-model"
							label={t("tts.settings.tablesModel")}
							description={t("tts.settings.tablesModelDescription")}
							control={
								<AiModelConfigControl
									models={pickerTableModels}
									currentModel={currentTableModel}
									level={config.tableThinking}
									refreshing={modelsRefreshing}
									onRefresh={(force) => refreshModels(force)}
									preferences={preferences}
									selectedAcp={selectedTableAcp}
									{...(activeWorkspaceId ? { workspaceId: activeWorkspaceId } : {})}
									container={dialogContainer}
									defaultOption={{
										resolved: null,
										active: !config.tableModel && !config.tableAcp,
										label: t("tts.settings.modelAuto"),
										description: t("tts.settings.modelAutoDescription"),
										onSelect: () => update({ tableModel: null, tableAcp: null }),
									}}
									onSelectNormal={({ model, level }) =>
										update({
											tableModel: `${model.provider}/${model.id}`,
											tableAcp: null,
											...(level ? { tableThinking: level } : {}),
										})
									}
									onSelectNormalLevel={(level) => update({ tableThinking: level, tableAcp: null })}
									onSelectAcp={(selection) => update({ tableAcp: toAcpModelSelection(selection) })}
									testId="settings-tts-tables-model"
									acpTriggerTestId="settings-tts-tables-acp"
									acpClearTestId="settings-tts-tables-acp-clear"
								/>
							}
						/>
					) : null}
				</>
			) : null}

			<Dialog open={hfModalOpen} onOpenChange={setHfModalOpen}>
				<DialogPanel className="gap-12">
					<DialogHeader>
						<DialogTitle>{t("tts.settings.hfModalTitle")}</DialogTitle>
						<DialogDescription>{t("tts.settings.hfModalDescription")}</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-8">
						<Input
							autoFocus
							type="password"
							value={hfTokenInput}
							placeholder={t("tts.settings.hfModalPlaceholder")}
							data-testid="settings-tts-hf-input"
							onChange={(e) => setHfTokenInput(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && !hfSaving) {
									void saveHfKey();
								}
							}}
						/>
						<a
							href="https://huggingface.co/settings/tokens"
							target="_blank"
							rel="noopener noreferrer"
							className="inline-flex items-center gap-4 text-primary tr-text-metadata hover:underline"
						>
							<RiExternalLinkLine className="size-12" />
							{t("tts.settings.hfModalLink")}
						</a>
					</div>
					<DialogFooter>
						{hasHfToken ? (
							<Button
								variant="ghost"
								size="s"
								disabled={hfSaving}
								onClick={() => {
									setHfTokenInput("");
									void (async () => {
										setHfSaving(true);
										try {
											const res = await getTransport().request("tts.setHfToken", { token: "" });
											setHasHfToken(res.hasHfToken);
											setHfModalOpen(false);
											toast.success(t("tts.settings.hfModalRemovedToast"));
											await loadStatus();
										} catch {
											toast.error(t("tts.settings.hfModalSaveFailed"));
										} finally {
											setHfSaving(false);
										}
									})();
								}}
							>
								{t("tts.settings.hfModalRemove")}
							</Button>
						) : null}
						<Button variant="outline" size="s" onClick={() => setHfModalOpen(false)}>
							{t("common.cancel")}
						</Button>
						<Button
							variant="primary"
							size="s"
							disabled={hfSaving || !hfTokenInput.trim()}
							data-testid="settings-tts-hf-save"
							onClick={() => void saveHfKey()}
						>
							{t("tts.settings.hfModalSave")}
						</Button>
					</DialogFooter>
				</DialogPanel>
			</Dialog>
		</SettingsGroup>
	);
}
