import type { SpeechModel, SpeechStatus } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { Input } from "@thinkrail/ui/input";
import { Switch } from "@thinkrail/ui/switch";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useModelCatalog } from "@/chat/useModelCatalog";
import { useModelPreferences } from "@/chat/useModelPreferences";
import {
	SETTINGS_ROWS,
	SettingsChoice,
	SettingsGroup,
	SettingsNotice,
	SettingsPage,
	SettingsRow,
	useSettingsDialogContainer,
} from "@/settingsKit";
import {
	type DictationSendShortcut,
	dictationShortcutLabel,
	formatDictationSendShortcut,
	formatPhraseList,
	isDefaultDictationSendShortcut,
	parsePhraseList,
	readDictationSendShortcut,
	readVoiceSmartConfig,
	resetDictationSendShortcut,
	speechErrorKey,
	type VoiceSmartConfig,
	writeDictationSendShortcut,
	writeVoiceSmartConfig,
} from "@/speech";
import { SettingsSection, selectPickerModels, toast, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import {
	AiModelConfigControl,
	toAcpModelSelection,
	toSelectedAcpModel,
} from "./AiModelConfigControl";
import { ConfirmDialog } from "./ConfirmDialog";
import { saveSettings } from "./saveSettings";
import { useConfigReset } from "./settingDefaults";
import { SETTING, settingProps } from "./settingsCatalog";

const DICTATION_SHORTCUT_TARGET = "shortcut:dictation";

function megabytes(bytes: number): string {
	return String(Math.max(1, Math.round(bytes / 1_000_000)));
}

function selectedModel(status: SpeechStatus): SpeechModel | null {
	const install = status.install;
	if (install.status === "ready") return install.model;
	if (install.status === "installing") return install.model;
	if (install.status === "failed") return install.usable ?? install.model;
	return null;
}

function SettingOwners({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
	return ids.reduce<ReactNode>(
		(inner, id) => (
			<div key={id} data-setting-id={id}>
				{inner}
			</div>
		),
		children,
	);
}

const SWITCH_OWNS = [SETTING.voiceLanguage.id, SETTING.voiceShortcut.id];

function StatusText({ status }: { status: SpeechStatus }) {
	const t = useT();
	const install = status.install;
	if (install.status === "installing") {
		const percent =
			install.totalBytes > 0 ? Math.floor((install.receivedBytes / install.totalBytes) * 100) : 0;
		return <>{t("settings.voice.status.installing", { percent: String(percent) })}</>;
	}
	if (install.status === "failed") {
		return <span className="text-feedback-error">{t(speechErrorKey(install.code))}</span>;
	}
	if (install.status === "ready") return <>{t("settings.voice.status.ready")}</>;
	return (
		<>
			{t("settings.voice.status.notInstalled", {
				size: megabytes(status.downloadBytes.multilingual),
			})}
		</>
	);
}

export function VoiceSettings() {
	const t = useT();
	const status = useAppStore((s) => s.speech);
	const enabled = useAppStore((s) => s.voiceInputEnabled);
	const enabledReset = useConfigReset("voiceInputEnabled", "settings.voice.actionFailed");
	const [removing, setRemoving] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [sendShortcut, setSendShortcut] = useState<DictationSendShortcut>(() =>
		readDictationSendShortcut(),
	);
	const [capturingSend, setCapturingSend] = useState(false);
	const [smart, setSmart] = useState<VoiceSmartConfig>(() => readVoiceSmartConfig());
	const updateSmart = (patch: Partial<VoiceSmartConfig>) => {
		setSmart((prev) => {
			const next = { ...prev, ...patch };
			writeVoiceSmartConfig(next);
			return next;
		});
	};
	const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
	const acpClients = useAppStore((s) => s.acpClients);
	const allModels = useAppStore((s) => s.models);
	const hiddenModels = useAppStore((s) => s.hiddenModels);
	const { refreshing: modelsRefreshing, refresh: refreshModels } = useModelCatalog();
	const preferences = useModelPreferences(allModels);
	const dialogContainer = useSettingsDialogContainer();
	const currentCleanupModel = useMemo(() => {
		if (!smart.model) return null;
		return (
			allModels.find((m) => `${m.provider}/${m.id}` === smart.model || m.id === smart.model) ?? null
		);
	}, [allModels, smart.model]);
	const pickerCleanupModels = useMemo(
		() =>
			selectPickerModels(allModels, hiddenModels, currentCleanupModel ? [currentCleanupModel] : []),
		[allModels, hiddenModels, currentCleanupModel],
	);
	const selectedCleanupAcp = useMemo(
		() => toSelectedAcpModel(smart.acp, acpClients),
		[smart.acp, acpClients],
	);
	const confirmed = useRef(false);
	const focusCancel = useRef(false);
	const toggleRef = useRef<HTMLButtonElement>(null);
	const deleteRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!capturingSend) return;
		const onKeyDown = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.key === "Escape") {
				setCapturingSend(false);
				return;
			}
			if (
				event.key === "Shift" ||
				event.key === "Control" ||
				event.key === "Alt" ||
				event.key === "Meta"
			) {
				return;
			}
			const next: DictationSendShortcut = {
				key: event.key,
				code: event.code,
				altKey: event.altKey,
				ctrlKey: event.ctrlKey,
				metaKey: event.metaKey,
				shiftKey: event.shiftKey,
			};
			writeDictationSendShortcut(next);
			setSendShortcut(next);
			setCapturingSend(false);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [capturingSend]);

	const page = (children: ReactNode) => (
		<SettingsPage
			title={t("settings.nav.voice")}
			description={t("settings.voice.description")}
			testId="settings-voice"
		>
			{children}
		</SettingsPage>
	);

	if (status?.supported === false) {
		return page(
			<SettingOwners ids={[SETTING.voiceInput.id, ...SWITCH_OWNS]}>
				<SettingsNotice variant="warning" testId="settings-voice-unsupported">
					{t("speech.mic.unavailable.unsupportedPlatform")}
				</SettingsNotice>
			</SettingOwners>,
		);
	}

	const failed = () => {
		toast.error(t("settings.voice.actionFailed"));
	};
	const installModel = (next: SpeechModel) =>
		getTransport()
			.request("speech.install", { model: next })
			.catch(() => {
				focusCancel.current = false;
				failed();
			});
	const cancelInstall = () => getTransport().request("speech.cancelInstall", {}).catch(failed);
	const remove = () => {
		setRemoving(true);
		void getTransport()
			.request("speech.remove", {})
			.catch(failed)
			.finally(() => setRemoving(false));
	};

	const voiceInputRow = (
		<SettingsRow
			{...settingProps(t, SETTING.voiceInput)}
			description={
				enabled ? t("settings.voice.enableDescription") : t("settings.voice.disabledDescription")
			}
			control={
				<Switch
					ref={toggleRef}
					checked={enabled}
					label={t("settings.voice.enable")}
					testId="settings-voice-toggle"
					tabIndex={0}
					onCheckedChange={(voiceInputEnabled) =>
						void saveSettings({ voiceInputEnabled }, t("settings.voice.actionFailed"))
					}
				/>
			}
			reset={enabledReset}
		/>
	);
	if (!status) {
		return page(
			<SettingOwners ids={SWITCH_OWNS}>
				<div className={SETTINGS_ROWS}>{voiceInputRow}</div>
			</SettingOwners>,
		);
	}

	const install = status.install;
	const installing = install.status === "installing";
	const model = selectedModel(status);
	const statusAction = installing ? (
		<Button
			variant="outline"
			size="m"
			tabIndex={0}
			data-testid="settings-voice-cancel"
			ref={(node) => {
				if (!node || !focusCancel.current) return;
				focusCancel.current = false;
				node.focus();
			}}
			onClick={() => void cancelInstall()}
		>
			{t("settings.voice.cancel")}
		</Button>
	) : install.status === "ready" ? null : (
		<Button
			variant="primary"
			size="m"
			tabIndex={0}
			data-testid="settings-voice-install"
			onClick={() =>
				void installModel(install.status === "failed" ? install.model : "multilingual")
			}
		>
			{install.status === "failed" ? t("speech.offer.retry") : t("settings.voice.download")}
		</Button>
	);

	return page(
		<SettingOwners ids={enabled ? [] : SWITCH_OWNS}>
			<div className={SETTINGS_ROWS}>
				{voiceInputRow}
				{enabled || installing ? (
					<SettingsRow
						rowId="voice-status"
						label={t("settings.voice.status")}
						description={<StatusText status={status} />}
						testId="settings-voice-status"
						control={statusAction}
					/>
				) : null}
				{enabled ? (
					<div data-setting-id={SETTING.voiceLanguage.id} data-testid="settings-voice-language">
						<SettingsRow
							rowId="voice-model-nemotron"
							label={t("settings.voice.language.nemotron")}
							description={t("settings.voice.language.nemotronDescription")}
							testId="settings-voice-model-nemotron"
							control={
								<SettingsChoice<SpeechModel>
									label={t("settings.voice.language.nemotron")}
									value={model === "multilingual" || model === "english" ? model : null}
									cost="expensive"
									disabled={installing}
									options={[
										{
											id: "multilingual",
											label: t("settings.voice.language.all"),
											testId: "settings-voice-language-all",
										},
										{
											id: "english",
											label: t("settings.voice.language.english"),
											testId: "settings-voice-language-english",
										},
									]}
									onSelect={(next) => {
										if (next === model) return;
										focusCancel.current = true;
										void installModel(next);
									}}
								/>
							}
						/>
						<SettingsRow
							rowId="voice-model-tinyasr"
							label={t("settings.voice.language.tinyasr")}
							description={
								<span className="inline-flex flex-wrap items-center gap-6">
									<span className="rounded-xs bg-control-bg px-4 py-2 text-text-muted tr-text-metadata">
										{t("settings.voice.language.tinyasrBeta")}
									</span>
									<span>{t("settings.voice.language.tinyasrDescription")}</span>
								</span>
							}
							testId="settings-voice-model-tinyasr"
							control={
								<SettingsChoice<SpeechModel>
									label={t("settings.voice.language.tinyasr")}
									value={model === "tinyasr-es" || model === "tinyasr-en" ? model : null}
									cost="expensive"
									disabled={installing}
									options={[
										{
											id: "tinyasr-es",
											label: t("settings.voice.language.tinyasrEs"),
											testId: "settings-voice-language-tinyasr-es",
										},
										{
											id: "tinyasr-en",
											label: t("settings.voice.language.tinyasrEn"),
											testId: "settings-voice-language-tinyasr-en",
										},
									]}
									onSelect={(next) => {
										if (next === model) return;
										focusCancel.current = true;
										void installModel(next);
									}}
								/>
							}
						/>
					</div>
				) : null}
				{enabled ? (
					<SettingsRow
						rowId="voice-send-shortcut"
						label={t("settings.voice.sendShortcut")}
						description={t("settings.voice.sendShortcutDescription")}
						testId="settings-voice-send-shortcut"
						control={
							<div className="flex items-center gap-8">
								<kbd
									data-testid="settings-voice-send-shortcut-keys"
									className="rounded-xs bg-control-bg px-4 py-2 text-text-default tr-text-metadata"
								>
									{capturingSend
										? t("settings.voice.sendShortcutListening")
										: formatDictationSendShortcut(sendShortcut)}
								</kbd>
								{!isDefaultDictationSendShortcut(sendShortcut) && !capturingSend ? (
									<Button
										variant="ghost"
										size="m"
										tabIndex={0}
										data-testid="settings-voice-send-shortcut-reset"
										onClick={() => {
											resetDictationSendShortcut();
											setSendShortcut(readDictationSendShortcut());
										}}
									>
										{t("settings.voice.sendShortcutReset")}
									</Button>
								) : null}
								<Button
									variant="outline"
									size="m"
									tabIndex={0}
									data-testid="settings-voice-send-shortcut-change"
									onClick={() => setCapturingSend((prev) => !prev)}
								>
									{t("settings.voice.changeShortcut")}
								</Button>
							</div>
						}
					/>
				) : null}
				{enabled ? (
					<SettingsRow
						{...settingProps(t, SETTING.voiceShortcut)}
						testId="settings-voice-shortcut"
						control={
							<div className="flex items-center gap-8">
								<kbd
									data-testid="settings-voice-shortcut-keys"
									className="rounded-xs bg-control-bg px-4 py-2 text-text-default tr-text-metadata"
								>
									{dictationShortcutLabel()}
								</kbd>
								<Button
									variant="outline"
									size="m"
									tabIndex={0}
									data-testid="settings-voice-shortcut-change"
									onClick={() =>
										useAppStore
											.getState()
											.openSettings(SettingsSection.Keyboard, DICTATION_SHORTCUT_TARGET)
									}
								>
									{t("settings.voice.changeShortcut")}
								</Button>
							</div>
						}
					/>
				) : null}
				{enabled ? (
					<SettingsGroup title={t("settings.voice.smart.group")} testId="settings-voice-smart">
						<SettingsRow
							rowId="voice-smart-enable"
							label={t("settings.voice.smart.enable")}
							description={
								<span className="inline-flex flex-wrap items-center gap-6">
									<span className="rounded-xs bg-control-bg px-4 py-2 text-text-muted tr-text-metadata">
										{t("settings.voice.language.tinyasrBeta")}
									</span>
									<span>{t("settings.voice.smart.enableDescription")}</span>
								</span>
							}
							testId="settings-voice-smart-toggle-row"
							control={
								<Switch
									checked={smart.enabled}
									label={t("settings.voice.smart.enable")}
									testId="settings-voice-smart-toggle"
									tabIndex={0}
									onCheckedChange={(val) => updateSmart({ enabled: val })}
								/>
							}
						/>
						{smart.enabled ? (
							<>
								<SettingsRow
									rowId="voice-smart-keep-listening"
									label={t("settings.voice.smart.keepListening")}
									description={t("settings.voice.smart.keepListeningDescription")}
									control={
										<Switch
											checked={smart.keepListeningAfterSend}
											label={t("settings.voice.smart.keepListening")}
											testId="settings-voice-smart-keep-listening"
											tabIndex={0}
											onCheckedChange={(val) => updateSmart({ keepListeningAfterSend: val })}
										/>
									}
								/>
								<SettingsRow
									rowId="voice-smart-send-phrases"
									label={t("settings.voice.smart.sendPhrases")}
									description={t("settings.voice.smart.sendPhrasesDescription")}
									control={
										<Input
											value={formatPhraseList(smart.sendPhrases)}
											placeholder={t("settings.voice.smart.phrasesPlaceholder")}
											data-testid="settings-voice-smart-send-phrases"
											className="w-240"
											onChange={(e) =>
												updateSmart({ sendPhrases: parsePhraseList(e.target.value) })
											}
										/>
									}
								/>
								<SettingsRow
									rowId="voice-smart-delete-last"
									label={t("settings.voice.smart.deleteLastPhrases")}
									description={t("settings.voice.smart.deleteLastPhrasesDescription")}
									control={
										<Input
											value={formatPhraseList(smart.deleteLastPhrases)}
											placeholder={t("settings.voice.smart.phrasesPlaceholder")}
											data-testid="settings-voice-smart-delete-last"
											className="w-240"
											onChange={(e) =>
												updateSmart({ deleteLastPhrases: parsePhraseList(e.target.value) })
											}
										/>
									}
								/>
								<SettingsRow
									rowId="voice-smart-clear-all"
									label={t("settings.voice.smart.clearAllPhrases")}
									description={t("settings.voice.smart.clearAllPhrasesDescription")}
									control={
										<Input
											value={formatPhraseList(smart.clearAllPhrases)}
											placeholder={t("settings.voice.smart.phrasesPlaceholder")}
											data-testid="settings-voice-smart-clear-all"
											className="w-240"
											onChange={(e) =>
												updateSmart({ clearAllPhrases: parsePhraseList(e.target.value) })
											}
										/>
									}
								/>
								<SettingsRow
									rowId="voice-smart-stop-phrases"
									label={t("settings.voice.smart.stopPhrases")}
									description={t("settings.voice.smart.stopPhrasesDescription")}
									control={
										<Input
											value={formatPhraseList(smart.stopPhrases)}
											placeholder={t("settings.voice.smart.phrasesPlaceholder")}
											data-testid="settings-voice-smart-stop-phrases"
											className="w-240"
											onChange={(e) =>
												updateSmart({ stopPhrases: parsePhraseList(e.target.value) })
											}
										/>
									}
								/>
							</>
						) : null}
						<SettingsRow
							rowId="voice-smart-semantic"
							label={t("settings.voice.smart.semanticEnable")}
							description={
								<span className="inline-flex flex-wrap items-center gap-6">
									<span className="rounded-xs bg-control-bg px-4 py-2 text-text-muted tr-text-metadata">
										{t("settings.voice.language.tinyasrBeta")}
									</span>
									<span>{t("settings.voice.smart.semanticEnableDescription")}</span>
								</span>
							}
							testId="settings-voice-semantic-toggle-row"
							control={
								<Switch
									checked={smart.semanticCleanupEnabled}
									label={t("settings.voice.smart.semanticEnable")}
									testId="settings-voice-semantic-toggle"
									tabIndex={0}
									onCheckedChange={(val) => updateSmart({ semanticCleanupEnabled: val })}
								/>
							}
						/>
						{smart.semanticCleanupEnabled ? (
							<>
								<SettingsRow
									rowId="voice-smart-hints"
									label={t("settings.voice.smart.correctionHints")}
									description={t("settings.voice.smart.correctionHintsDescription")}
									control={
										<Input
											value={formatPhraseList(smart.correctionHints)}
											placeholder={t("settings.voice.smart.phrasesPlaceholder")}
											data-testid="settings-voice-smart-hints"
											className="w-240"
											onChange={(e) =>
												updateSmart({ correctionHints: parsePhraseList(e.target.value) })
											}
										/>
									}
								/>
								<SettingsRow
									rowId="voice-smart-model"
									label={t("settings.voice.smart.cleanupModel")}
									description={t("settings.voice.smart.cleanupModelDescription")}
									control={
										<AiModelConfigControl
											models={pickerCleanupModels}
											currentModel={currentCleanupModel}
											level={smart.thinking}
											refreshing={modelsRefreshing}
											onRefresh={(force) => refreshModels(force)}
											preferences={preferences}
											selectedAcp={selectedCleanupAcp}
											{...(activeWorkspaceId ? { workspaceId: activeWorkspaceId } : {})}
											container={dialogContainer}
											defaultOption={{
												resolved: null,
												active: !smart.model && !smart.acp,
												label: t("settings.voice.smart.cleanupModelAuto"),
												description: t("settings.voice.smart.cleanupModelAutoDescription"),
												onSelect: () => updateSmart({ model: null, acp: null }),
											}}
											onSelectNormal={({ model, level }) =>
												updateSmart({
													model: `${model.provider}/${model.id}`,
													acp: null,
													...(level ? { thinking: level } : {}),
												})
											}
											onSelectNormalLevel={(level) => updateSmart({ thinking: level, acp: null })}
											onSelectAcp={(selection) =>
												updateSmart({ acp: toAcpModelSelection(selection) })
											}
											testId="settings-voice-cleanup-model"
											acpTriggerTestId="settings-voice-cleanup-acp"
											acpClearTestId="settings-voice-cleanup-acp-clear"
										/>
									}
								/>
							</>
						) : null}
					</SettingsGroup>
				) : null}
				{status.diskBytes > 0 ? (
					<SettingsRow
						{...settingProps(t, SETTING.voiceFiles)}
						description={t("settings.voice.deleteDescription", {
							size: megabytes(status.diskBytes),
						})}
						testId="settings-voice-files"
						control={
							<Button
								ref={deleteRef}
								variant="outline"
								size="m"
								tone="danger"
								tabIndex={0}
								data-testid="settings-voice-delete"
								disabled={removing}
								onClick={() => setConfirming(true)}
							>
								{t("settings.voice.deleteAction")}
							</Button>
						}
					/>
				) : null}
				<ConfirmDialog
					open={confirming}
					onOpenChange={setConfirming}
					title={t("settings.voice.deleteConfirmTitle")}
					description={t("settings.voice.deleteDescription", {
						size: megabytes(status.diskBytes),
					})}
					confirmLabel={t("settings.voice.deleteButton")}
					destructive
					confirmTestId="settings-voice-delete-confirm"
					onConfirm={() => {
						confirmed.current = true;
						remove();
					}}
					onClosedAutoFocus={() => {
						const target = confirmed.current ? toggleRef.current : deleteRef.current;
						confirmed.current = false;
						(target ?? toggleRef.current)?.focus();
					}}
				/>
			</div>
		</SettingOwners>,
	);
}
