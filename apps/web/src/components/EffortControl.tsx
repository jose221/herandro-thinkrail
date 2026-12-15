import {
	RiFireLine as Fire,
	RiFlashlightLine as Flash,
	RiContrastDrop2Line as HalfDrop,
	RiLeafLine as Leaf,
	type RemixiconComponentType,
	RiSparklingLine as Sparkle,
	RiSparkling2Line as Sparkles,
	RiZzzLine as Zzz,
} from "@remixicon/react";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { cn } from "@thinkrail/ui/utils";
import type { CSSProperties } from "react";

export type EffortLevelName = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface EffortChoice {
	value: string;
	label: string;
	hint?: string;
	costly?: boolean;
}

export type LevelTone = "cool" | "accent" | "hot";

export const TONE_TEXT: Record<LevelTone, string> = {
	cool: "text-feedback-info",
	accent: "text-primary",
	hot: "text-feedback-warning",
};

export const TONE_STROKE: Record<LevelTone, string> = {
	cool: "stroke-feedback-info",
	accent: "stroke-primary",
	hot: "stroke-feedback-warning",
};

const TONE_SEGMENT: Record<`${LevelTone}>${LevelTone}`, string> = {
	"cool>cool": "bg-feedback-info",
	"cool>accent": "bg-[linear-gradient(90deg,var(--feedback-info),var(--primary))]",
	"cool>hot": "bg-[linear-gradient(90deg,var(--feedback-info),var(--feedback-warning))]",
	"accent>cool": "bg-primary",
	"accent>accent": "bg-primary",
	"accent>hot": "bg-[linear-gradient(90deg,var(--primary),var(--feedback-warning))]",
	"hot>cool": "bg-feedback-warning",
	"hot>accent": "bg-feedback-warning",
	"hot>hot": "bg-feedback-warning",
};

export const EFFORT_BAR_HEIGHTS = ["h-4", "h-6", "h-8", "h-12"] as const;

export const COSTLY_LEVELS: ReadonlySet<EffortLevelName> = new Set<EffortLevelName>([
	"xhigh",
	"max",
]);

export const LEVEL_HINT = {
	off: "chat.modelPicker.levelHint.off",
	minimal: "chat.modelPicker.levelHint.minimal",
	low: "chat.modelPicker.levelHint.low",
	medium: "chat.modelPicker.levelHint.medium",
	high: "chat.modelPicker.levelHint.high",
	xhigh: "chat.modelPicker.levelHint.xhigh",
	max: "chat.modelPicker.levelHint.max",
} satisfies Record<EffortLevelName, MessageKey>;

export const LEVEL_LABEL = {
	off: "chat.modelPicker.level.off",
	minimal: "chat.modelPicker.level.minimal",
	low: "chat.modelPicker.level.low",
	medium: "chat.modelPicker.level.medium",
	high: "chat.modelPicker.level.high",
	xhigh: "chat.modelPicker.level.xhigh",
	max: "chat.modelPicker.level.max",
} satisfies Record<EffortLevelName, MessageKey>;

const LEVEL_GLYPH: Record<EffortLevelName, RemixiconComponentType> = {
	off: Zzz,
	minimal: Leaf,
	low: Flash,
	medium: HalfDrop,
	high: Sparkles,
	xhigh: Sparkle,
	max: Fire,
};

function isKnownEffortLevel(value: string): value is EffortLevelName {
	return (
		value === "off" ||
		value === "minimal" ||
		value === "low" ||
		value === "medium" ||
		value === "high" ||
		value === "xhigh" ||
		value === "max"
	);
}

function isOffEffort(value: string): boolean {
	const normalized = value.toLowerCase();
	return normalized === "off" || normalized === "none";
}

export function isCostlyEffort(value: string): boolean {
	const normalized = value.toLowerCase();
	return normalized === "xhigh" || normalized === "max";
}

/** The colour temperature a level reads at: cool for the no/low-reasoning end, hot for the costly tiers. */
export function effortTone(level: string, levels?: readonly string[]): LevelTone {
	const normalized = level.toLowerCase();
	if (normalized === "xhigh" || normalized === "max") return "hot";
	if (
		normalized === "off" ||
		normalized === "none" ||
		normalized === "minimal" ||
		normalized === "low"
	) {
		return "cool";
	}
	if (
		normalized === "medium" ||
		normalized === "high" ||
		normalized === "default" ||
		normalized === "auto"
	) {
		return "accent";
	}
	if (levels && levels.length > 0) {
		const index = levels.indexOf(level);
		if (index === 0 && levels.length >= 3) return "cool";
		if (index === levels.length - 1 && levels.length >= 5) return "hot";
	}
	return "accent";
}

/** Where `level` sits on the option's own scale, 0 -> 100; the slider handle's position. */
export function effortPosition(level: string, levels: readonly string[]): number {
	const index = levels.indexOf(level);
	if (index < 0 || levels.length < 2) return 0;
	return (index / (levels.length - 1)) * 100;
}

/** How many effort bars light up: none for `off`/`none`, otherwise the level's rank among reasoning levels scaled onto the bars (never zero). */
export function litEffortBars(level: string, levels: readonly string[]): number {
	const reasoning = levels.filter((candidate) => !isOffEffort(candidate));
	const rank = reasoning.indexOf(level);
	if (rank < 0) return 0;
	return Math.max(1, Math.round(((rank + 1) / reasoning.length) * EFFORT_BAR_HEIGHTS.length));
}

/** How much of the effort ring fills, 0 -> 1: none for `off`/`none`, otherwise the level's rank among reasoning levels. */
export function effortShareValue(level: string, levels: readonly string[]): number {
	const reasoning = levels.filter((candidate) => !isOffEffort(candidate));
	const rank = reasoning.indexOf(level);
	return rank < 0 ? 0 : (rank + 1) / reasoning.length;
}

function glyphForEffort(level: string, tone: LevelTone): RemixiconComponentType {
	const normalized = level.toLowerCase();
	if (isKnownEffortLevel(normalized)) return LEVEL_GLYPH[normalized];
	if (normalized === "none") return Zzz;
	if (normalized === "default" || normalized === "auto") return HalfDrop;
	if (tone === "cool") return Flash;
	if (tone === "hot") return Fire;
	return Sparkles;
}

export function EffortBars({
	level,
	levels,
	className,
}: {
	level: string;
	levels: readonly string[];
	className?: string;
}) {
	const lit = litEffortBars(level, levels);
	return (
		<span aria-hidden className={cn("inline-flex h-12 shrink-0 items-end gap-2", className)}>
			{EFFORT_BAR_HEIGHTS.map((height, index) => (
				<span
					key={height}
					className={cn("w-2 rounded-xs bg-current", height, index >= lit && "opacity-30")}
				/>
			))}
		</span>
	);
}

export function EffortSlider({
	subject,
	value,
	choices,
	defaultValue,
	ariaLabel,
	fallbackHint,
	disabled = false,
	onChange,
	className,
	sectionTestId = "thinking-section",
	sliderTestId = "thinking-slider",
	optionTestId = "thinking-option",
}: {
	subject: string;
	value: string;
	choices: readonly EffortChoice[];
	defaultValue?: string | undefined;
	ariaLabel: string;
	fallbackHint?: string | undefined;
	disabled?: boolean;
	onChange: (value: string) => void;
	className?: string;
	sectionTestId?: string;
	sliderTestId?: string;
	optionTestId?: string;
}) {
	const t = useT();
	if (choices.length === 0) return null;
	const values = choices.map((choice) => choice.value);
	const matchedIndex = values.indexOf(value);
	const activeIndex = Math.max(matchedIndex, 0);
	const activeChoice = choices[activeIndex] ?? choices[0];
	if (!activeChoice) return null;
	const activeValue = activeChoice.value;
	const activeLabel = activeChoice.label;
	const activeTone = effortTone(activeValue, values);
	const Glyph = glyphForEffort(activeValue, activeTone);
	const normalized = activeValue.toLowerCase();
	const hintText = activeChoice.hint
		? activeChoice.hint
		: isKnownEffortLevel(normalized)
			? t(LEVEL_HINT[normalized])
			: normalized === "default" || normalized === "auto"
				? t("acp.chat.effortDefaultHint")
				: fallbackHint;
	const costly = activeChoice.costly ?? isCostlyEffort(activeValue);

	return (
		<div
			data-testid={sectionTestId}
			className={cn(
				"flex shrink-0 flex-col gap-4 border-border-default border-t px-12 pt-8 pb-4",
				className,
			)}
		>
			<div className="flex items-center gap-4 text-text-muted tr-text-metadata">
				<span>{t("chat.modelPicker.effort")}</span>
				<span aria-hidden>·</span>
				<span className="truncate">{subject}</span>
			</div>
			<div
				className="relative h-32"
				style={{ "--effort": `${effortPosition(activeValue, values)}%` } as CSSProperties}
			>
				<div
					aria-hidden
					className="pointer-events-none absolute inset-x-0 top-8 h-14 overflow-hidden rounded-full border border-control-border-default bg-control-bg"
				>
					<div className="absolute inset-0 flex transition-[clip-path] duration-500 ease-[cubic-bezier(0.34,1.3,0.64,1)] [clip-path:inset(0_calc(100%-var(--effort))_0_0_round_999px)] motion-reduce:transition-none">
						{values.map((next, i) => {
							const from = values[i - 1];
							return from ? (
								<span
									key={next}
									className={cn(
										"flex-1",
										TONE_SEGMENT[`${effortTone(from, values)}>${effortTone(next, values)}`],
									)}
								/>
							) : null;
						})}
					</div>
				</div>
				<input
					type="range"
					min={0}
					max={Math.max(0, choices.length - 1)}
					step={1}
					disabled={disabled || choices.length < 2}
					value={activeIndex}
					aria-label={ariaLabel}
					aria-valuetext={activeLabel}
					data-testid={sliderTestId}
					onChange={(event) => {
						const next = choices[Number(event.target.value)];
						if (next && next.value !== activeValue) onChange(next.value);
					}}
					className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
				/>
				<div
					aria-hidden
					className="pointer-events-none absolute top-2 left-[clamp(32px,var(--effort),calc(100%-32px))] flex h-24 min-w-64 -translate-x-1/2 items-center justify-center gap-4 rounded-full border border-control-border-active bg-container-elevated-bg px-8 text-text-default tr-text-label-pill capitalize shadow-[var(--shadow-sm)] transition-[left] duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] peer-focus-visible:focus-ring motion-reduce:transition-none"
				>
					<Glyph className={cn("size-12 shrink-0", TONE_TEXT[activeTone])} />
					<span className="truncate">{activeLabel}</span>
				</div>
			</div>
			<div className="flex justify-between px-2">
				{choices.map((candidate, i) => {
					const active = candidate.value === activeValue;
					return (
						<span
							key={candidate.value}
							className={cn(
								"flex w-0",
								i === 0
									? "justify-start"
									: i === choices.length - 1
										? "justify-end"
										: "justify-center",
							)}
						>
							<button
								type="button"
								disabled={disabled}
								data-testid={optionTestId}
								data-level={candidate.value}
								aria-pressed={active}
								onClick={() => onChange(candidate.value)}
								className={cn(
									"relative whitespace-nowrap rounded-sm px-4 py-2 tr-text-metadata capitalize transition-colors focus-visible:focus-ring",
									active ? "text-text-default" : "text-text-subtle hover:text-text-muted",
								)}
							>
								{candidate.label}
								{candidate.value === defaultValue ? (
									<span
										aria-hidden
										className="-bottom-2 -translate-x-1/2 absolute left-1/2 size-4 rounded-full bg-primary-muted"
									/>
								) : null}
							</button>
						</span>
					);
				})}
			</div>
			{hintText || costly ? (
				<div className="flex items-center gap-8 text-text-subtle tr-text-metadata">
					{hintText ? <span className="truncate">{hintText}</span> : null}
					{costly ? (
						<span className="flex shrink-0 items-center gap-4 text-feedback-warning">
							<Flash className="size-12" />
							{t("chat.modelPicker.costlyWarning")}
						</span>
					) : null}
				</div>
			) : null}
		</div>
	);
}
