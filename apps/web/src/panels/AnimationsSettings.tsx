import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { Switch } from "@thinkrail/ui/switch";
import { useRef, useState } from "react";
import {
	revealNextFrame,
	SettingsChoice,
	type SettingsChoiceOption,
	SettingsGroup,
	SettingsNotice,
	SettingsPage,
	SettingsRow,
	SettingsSlider,
	SettingsSliderScale,
} from "@/settingsKit";
import {
	CLIENT_PREFERENCE_DEFAULTS,
	clampMotionDurationMs,
	MOTION_DURATION_MS,
	type MotionStyle,
	useAppStore,
} from "@/store";
import { SETTING, settingProps } from "./settingsCatalog";

const STYLE_LABELS: Readonly<Record<MotionStyle, MessageKey>> = {
	smooth: "settings.animations.style.smooth",
	crisp: "settings.animations.style.crisp",
	spring: "settings.animations.style.spring",
	linear: "settings.animations.style.linear",
	minimal: "settings.animations.style.minimal",
};

const DURATION_PRESETS = [
	{ ms: 120, key: "settings.animations.duration.presetFast" },
	{ ms: 180, key: "settings.animations.duration.presetNormal" },
	{ ms: 280, key: "settings.animations.duration.presetRelaxed" },
	{ ms: 400, key: "settings.animations.duration.presetSlow" },
] as const;

function prefersReducedMotion(): boolean {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function AnimationsSettings() {
	const t = useT();
	const enabled = useAppStore((s) => s.motionEnabled);
	const style = useAppStore((s) => s.motionStyle);
	const durationMs = useAppStore((s) => s.motionDurationMs);
	const setMotionEnabled = useAppStore((s) => s.setMotionEnabled);
	const setMotionStyle = useAppStore((s) => s.setMotionStyle);
	const setMotionDurationMs = useAppStore((s) => s.setMotionDurationMs);

	const [draftDuration, setDraftDuration] = useState<number | null>(null);
	const pendingDuration = useRef<number | null>(null);
	const durationInput = useRef<HTMLInputElement>(null);
	const [previewTick, setPreviewTick] = useState(0);
	const reducedByOs = prefersReducedMotion();

	const shownDuration = draftDuration ?? durationMs;
	const durationText = `${shownDuration} ms`;

	const styleOptions: readonly SettingsChoiceOption<MotionStyle>[] = (
		["smooth", "crisp", "spring", "linear", "minimal"] as const
	).map((id) => ({
		id,
		label: t(STYLE_LABELS[id]),
	}));

	const discardDuration = () => {
		pendingDuration.current = null;
		setDraftDuration(null);
	};

	return (
		<SettingsPage title={t("settings.animations.title")}>
			{reducedByOs ? (
				<SettingsNotice variant="info">
					{t("settings.animations.reducedMotionNotice")}
				</SettingsNotice>
			) : null}
			<SettingsGroup title={t("settings.animations.group")} scope="device">
				<SettingsRow
					{...settingProps(t, SETTING.motionEnabled)}
					testId="motion-enabled-row"
					control={
						<Switch
							checked={enabled}
							label={t("settings.animations.enabled.label")}
							testId="motion-enabled"
							onCheckedChange={(next) => {
								setMotionEnabled(next);
								setPreviewTick((tick) => tick + 1);
							}}
						/>
					}
					reset={{
						changed: enabled !== CLIENT_PREFERENCE_DEFAULTS.motionEnabled,
						onReset: () => setMotionEnabled(CLIENT_PREFERENCE_DEFAULTS.motionEnabled),
					}}
				/>
				<SettingsRow
					{...settingProps(t, SETTING.motionStyle)}
					testId="motion-style-row"
					control={
						<SettingsChoice
							label={t("settings.animations.style.label")}
							options={styleOptions}
							value={style}
							cost="cheap"
							disabled={!enabled}
							testId="motion-style"
							onSelect={(next) => {
								setMotionStyle(next);
								setPreviewTick((tick) => tick + 1);
							}}
						/>
					}
					reset={{
						changed: style !== CLIENT_PREFERENCE_DEFAULTS.motionStyle,
						onReset: () => setMotionStyle(CLIENT_PREFERENCE_DEFAULTS.motionStyle),
					}}
				/>
				<SettingsRow
					{...settingProps(t, SETTING.motionDuration)}
					testId="motion-duration-row"
					control={
						<div className="flex flex-col gap-6">
							<SettingsSliderScale
								lowLabel={t("settings.animations.duration.faster")}
								highLabel={t("settings.animations.duration.slower")}
								valueText={durationText}
								reservedTexts={["80 ms", "500 ms"]}
								valueTestId="motion-duration-value"
							>
								<SettingsSlider
									label={t("settings.animations.duration.label")}
									valueText={durationText}
									value={shownDuration}
									min={MOTION_DURATION_MS.min}
									max={MOTION_DURATION_MS.max}
									step={MOTION_DURATION_MS.step}
									marker={MOTION_DURATION_MS.default}
									disabled={!enabled}
									testId="motion-duration-input"
									inputRef={durationInput}
									onChange={(next) => {
										const clamped = clampMotionDurationMs(next);
										pendingDuration.current = clamped;
										setDraftDuration(clamped);
									}}
									onCommit={() => {
										const next = pendingDuration.current;
										discardDuration();
										if (next === null || next === durationMs) return;
										setMotionDurationMs(next);
										setPreviewTick((tick) => tick + 1);
										revealNextFrame(durationInput.current);
									}}
									onCancel={discardDuration}
								/>
							</SettingsSliderScale>
							<div className="flex flex-wrap items-center gap-4">
								{DURATION_PRESETS.map((preset) => (
									<Button
										key={preset.ms}
										size="s"
										variant={durationMs === preset.ms ? "outline" : "ghost"}
										disabled={!enabled}
										data-testid={`motion-preset-${preset.ms}`}
										onClick={() => {
											setMotionDurationMs(preset.ms);
											setPreviewTick((tick) => tick + 1);
										}}
									>
										{t(preset.key)}
									</Button>
								))}
							</div>
						</div>
					}
					reset={{
						changed: durationMs !== CLIENT_PREFERENCE_DEFAULTS.motionDurationMs,
						reserve: true,
						onReset: () => {
							discardDuration();
							setMotionDurationMs(CLIENT_PREFERENCE_DEFAULTS.motionDurationMs);
						},
					}}
				/>
			</SettingsGroup>
			<SettingsGroup title={t("settings.animations.preview.group")}>
				<div className="flex flex-col gap-12 rounded-md border border-border-muted bg-container-content-bg p-12">
					<div className="flex flex-wrap items-center justify-between gap-8">
						<span className="tr-text-ui text-text-muted">
							{t("settings.animations.preview.description")}
						</span>
						<Button
							size="s"
							variant="outline"
							data-testid="motion-preview-replay"
							onClick={() => setPreviewTick((tick) => tick + 1)}
						>
							{t("settings.animations.preview.replay")}
						</Button>
					</div>
					<div
						key={`${previewTick}-${enabled}-${style}-${durationMs}`}
						data-motion-panel=""
						className="flex flex-wrap items-center gap-8 rounded-sm border border-border-muted bg-container-elevated-bg p-12"
					>
						<Button size="s" variant="primary">
							{t("settings.animations.preview.primaryAction")}
						</Button>
						<Button size="s" variant="outline">
							{t("settings.animations.preview.secondaryAction")}
						</Button>
						<span className="tr-text-metadata text-text-subtle">
							{enabled
								? `${t(STYLE_LABELS[style])} · ${durationMs} ms`
								: t("settings.animations.preview.off")}
						</span>
					</div>
				</div>
			</SettingsGroup>
		</SettingsPage>
	);
}
