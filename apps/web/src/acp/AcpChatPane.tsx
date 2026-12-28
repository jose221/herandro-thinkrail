import {
	RiArrowDownLine,
	RiArrowDownSLine,
	RiArrowRightSLine,
	RiArrowUpLine,
	RiBrainLine,
	RiCheckLine,
	RiCloseLine,
	RiCornerDownLeftLine,
	RiDeleteBinLine,
	RiErrorWarningLine,
	RiImageAddLine,
	RiLoader4Line,
	RiPencilLine,
	RiPlayLine,
	RiRobot2Line,
	RiSparkling2Line,
	RiStackLine,
	RiStopFill,
	RiStopLine,
} from "@remixicon/react";
import type {
	AcpAvailableCommand,
	AcpConfigOption,
	AcpInteractionField,
	AcpInteractionRequest,
	AcpInteractionValue,
	AcpPermissionOption,
	AcpToolCallSummary,
	AcpTranscriptEntry,
} from "@thinkrail/contracts";
import { ACP_CONFIG_OPTIONS_PROTOCOL_VERSION, ACP_PROTOCOL_VERSION } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { AttentionLine } from "@thinkrail/ui/attention-line";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { inputClass, textareaClass } from "@thinkrail/ui/input";
import { isImeComposing } from "@thinkrail/ui/keyboard";
import { Popover, PopoverContent, PopoverTrigger } from "@thinkrail/ui/popover";
import { Textarea } from "@thinkrail/ui/textarea";
import { IconTooltip } from "@thinkrail/ui/tooltip";
import { cn } from "@thinkrail/ui/utils";
import {
	type KeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { CopyButton } from "../chat/CopyButton";
import { BlockMarkdown, Markdown } from "../chat/Markdown";
import { SuggestionChips, type SuggestionShortcut } from "../chat/SuggestionChips";
import { EffortBars, EffortSlider, effortTone, TONE_TEXT } from "../components/EffortControl";
import { QuietScrollArea } from "../components/QuietScrollArea";
import { MEDIA_CAPTURE_EVENT, type MediaCapturePayload } from "../lib/mediaCapture";
import {
	type SlashCommandItem,
	SlashCommandMenu,
	selectedSlashCommandValue,
	useSlashCommandCompletion,
} from "../prompt/SlashCommandCompletion";
import { toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { AcpHeaderTelemetry } from "./AcpHeaderQuota";
import {
	type AcpQueuedMessage,
	type AcpQueueLane,
	type AcpSessionQueueState,
	EMPTY_ACP_QUEUE,
	useAcpStore,
} from "./acpStore";
import { deriveAcpComposerSuggestions, isAcpSuggestNextStepsTool } from "./acpSuggestions";
import { recordAcpUsageSnapshot } from "./acpUsageLedger";
import { acpSessionStateKey as statusKey } from "./sessionState";
import {
	type AcpPromptImagesController,
	acpImagePasteDropHandlers,
	useAcpImages,
} from "./useAcpImages";

const SAFE_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function permissionOptionKey(option: AcpPermissionOption) {
	switch (option.kind) {
		case "allow_once":
			return "acp.chat.permission.allowOnce";
		case "allow_always":
			return "acp.chat.permission.allowAlways";
		case "reject_once":
			return "acp.chat.permission.rejectOnce";
		case "reject_always":
			return "acp.chat.permission.rejectAlways";
	}
}

function toolStateKey(status: "pending" | "in-progress" | "completed" | "failed") {
	switch (status) {
		case "pending":
			return "acp.chat.toolState.pending";
		case "in-progress":
			return "acp.chat.toolState.inProgress";
		case "completed":
			return "acp.chat.toolState.completed";
		case "failed":
			return "acp.chat.toolState.failed";
	}
}

function planStateKey(status: "pending" | "in_progress" | "completed") {
	switch (status) {
		case "pending":
			return "acp.chat.planState.pending";
		case "in_progress":
			return "acp.chat.planState.inProgress";
		case "completed":
			return "acp.chat.planState.completed";
	}
}

function ImageList({ images }: { images: AcpTranscriptEntry["images"] }) {
	const t = useT();
	if (!images?.length) return null;
	return (
		<div className="flex min-w-0 flex-wrap gap-8">
			{images.map((image, index) =>
				SAFE_IMAGE_MIME_TYPES.has(image.mimeType) ? (
					<img
						key={`${image.mimeType}-${index}`}
						src={`data:${image.mimeType};base64,${image.data}`}
						alt={t("acp.chat.imageAlt")}
						className="h-auto max-w-full rounded-sm border border-border-default"
					/>
				) : null,
			)}
		</div>
	);
}

function formatCharCount(length: number): string {
	return length >= 1000 ? `${(length / 1000).toFixed(1)}k` : String(length);
}

function toSlashCommandItems(commands: AcpAvailableCommand[]): SlashCommandItem[] {
	return commands.map((command) => ({
		name: command.name,
		...(command.description || command.inputHint
			? {
					description: [command.description, command.inputHint].filter(Boolean).join(" · "),
				}
			: {}),
		source: "builtin",
		sourceInfo: {
			path: command.name,
			source: "built-in",
			scope: "temporary",
			origin: "top-level",
		},
	}));
}

function AcpThoughtRow({
	testId,
	text,
	images,
	live = false,
}: {
	testId: string;
	text: string;
	images?: AcpTranscriptEntry["images"] | undefined;
	live?: boolean;
}) {
	const t = useT();
	const [expanded, setExpanded] = useState(live);
	const userToggledRef = useRef(false);
	useEffect(() => {
		if (!userToggledRef.current) setExpanded(live);
	}, [live]);
	const chars = formatCharCount(text.length);
	return (
		<div data-testid={testId} className="text-text-muted tr-text-metadata">
			<button
				type="button"
				aria-expanded={expanded}
				onClick={() => {
					userToggledRef.current = true;
					setExpanded((prev) => !prev);
				}}
				className="flex min-h-activity-row w-full cursor-pointer select-none items-center gap-4 rounded-sm px-4 text-left hover:bg-control-bg-hovered focus-visible:focus-ring-inset"
			>
				<RiArrowRightSLine
					aria-hidden
					className={cn("size-16 shrink-0 transition-transform", expanded && "rotate-90")}
				/>
				{live ? (
					<RiLoader4Line
						aria-hidden
						className="size-12 shrink-0 animate-spin motion-reduce:animate-none"
					/>
				) : (
					<RiBrainLine aria-hidden className="size-12 shrink-0" />
				)}
				<span className="shrink-0 text-text-default">{t("chat.activity.thinking")}</span>
				<span className="min-w-0 truncate">{t("chat.activity.chars", { chars })}</span>
			</button>
			{expanded ? (
				<div className="flex flex-col gap-4 px-8 py-4 pl-16 tr-text-metadata text-text-muted">
					{text ? (
						<Markdown
							text={text}
							className="break-words tr-text-metadata [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_p]:my-4"
						/>
					) : null}
					<ImageList images={images} />
				</div>
			) : null}
		</div>
	);
}

function MessageRow({ entry }: { entry: AcpTranscriptEntry }) {
	if (entry.role === "user") {
		return (
			<div
				data-testid={`acp-message-${entry.id}`}
				data-role="user"
				className="group relative flex flex-col items-end"
			>
				<div className="w-fit max-w-[85%] whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg border border-bubble-user-border bg-bubble-user-bg bg-clip-padding px-12 py-8 pr-24 tr-text-reading text-text-muted">
					{entry.images?.length ? (
						<div className="pb-4">
							<ImageList images={entry.images} />
						</div>
					) : null}
					{entry.text}
				</div>
				{entry.text ? (
					<CopyButton getText={() => entry.text} className="absolute right-0 bottom-8 z-10" />
				) : null}
			</div>
		);
	}
	if (entry.role === "thought") {
		return (
			<AcpThoughtRow testId={`acp-message-${entry.id}`} text={entry.text} images={entry.images} />
		);
	}
	if (entry.role === "notice") {
		return (
			<div
				data-testid={`acp-message-${entry.id}`}
				data-role="notice"
				className="flex min-w-0 items-start gap-8 rounded-sm border border-border-default bg-container-content-bg px-12 py-8 tr-text-ui text-text-muted"
			>
				<RiErrorWarningLine aria-hidden className="mt-2 size-14 shrink-0 text-feedback-error" />
				<div className="flex min-w-0 flex-1 flex-col gap-4">
					{entry.text ? (
						<Markdown
							text={entry.text}
							className="break-words tr-text-ui [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
						/>
					) : null}
					<ImageList images={entry.images} />
				</div>
			</div>
		);
	}
	return (
		<div
			data-testid={`acp-message-${entry.id}`}
			data-role="assistant"
			className="group relative flex flex-col items-start"
		>
			<div className="w-full min-w-0 tr-text-reading text-text-default [&>div>*:last-child]:mb-0">
				{entry.text ? <BlockMarkdown text={entry.text} /> : null}
				<ImageList images={entry.images} />
			</div>
			{entry.text ? <CopyButton getText={() => entry.text} className="mt-4" /> : null}
		</div>
	);
}

function ConfigControl({
	workspaceId,
	sessionId,
	option,
	onError,
}: {
	workspaceId: string;
	sessionId: string;
	option: AcpConfigOption;
	onError: () => void;
}) {
	const t = useT();
	const label = option.name || t("acp.chat.configOption");
	const setOption = async (value: string) => {
		try {
			await getTransport().request("acp.session.setConfigOption", {
				workspaceId,
				sessionId,
				configId: option.id,
				value,
			});
		} catch {
			onError();
		}
	};
	return (
		<CompactSelect
			label={label}
			value={option.currentValue}
			options={option.options.map((choice) => ({
				value: choice.value,
				label: choice.name,
			}))}
			onChange={(value) => void setOption(value)}
		/>
	);
}

function AcpEffortSelect({
	clientName,
	option,
	onChange,
}: {
	clientName: string;
	option: AcpConfigOption;
	onChange: (value: string) => void;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const values = option.options.map((choice) => choice.value);
	const activeChoice =
		option.options.find((choice) => choice.value === option.currentValue) ?? option.options[0];
	const activeValue = activeChoice?.value ?? option.currentValue;
	const activeLabel = activeChoice?.name || activeValue;

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				type="button"
				data-open={open}
				data-testid="acp-effort-select"
				aria-label={t("acp.chat.effort")}
				title={t("acp.chat.effort")}
				className="inline-flex h-24 min-w-0 shrink-0 items-center gap-4 rounded-sm px-6 text-text-default tr-text-metadata transition-colors hover:bg-control-bg-hovered focus-visible:focus-ring data-[open=true]:bg-control-bg-selected"
			>
				<EffortBars
					level={activeValue}
					levels={values}
					className={TONE_TEXT[effortTone(activeValue, values)]}
				/>
				<span className="truncate capitalize">{activeLabel}</span>
				<RiArrowDownSLine aria-hidden className="size-14 shrink-0 text-text-muted" />
			</PopoverTrigger>
			<PopoverContent align="start" className="flex w-416 max-w-[calc(100vw-16px)] flex-col p-0">
				<EffortSlider
					subject={clientName}
					value={activeValue}
					choices={option.options.map((choice) => ({
						value: choice.value,
						label: choice.name || choice.value,
					}))}
					ariaLabel={t("chat.modelPicker.effortFor", { model: clientName })}
					fallbackHint={option.description}
					className="border-t-0 py-8"
					sectionTestId="acp-chat-thinking-section"
					sliderTestId="acp-chat-thinking-slider"
					optionTestId="acp-chat-thinking-option"
					onChange={onChange}
				/>
			</PopoverContent>
		</Popover>
	);
}

function CompactSelect({
	label,
	value,
	options,
	onChange,
	testId,
	disabled = false,
}: {
	label: string;
	value: string;
	options: Array<{ value: string; label: string }>;
	onChange: (value: string) => void;
	testId?: string;
	disabled?: boolean;
}) {
	const activeLabel = options.find((option) => option.value === value)?.label ?? value;
	return (
		<span
			title={label}
			className="relative inline-flex h-24 max-w-192 min-w-0 shrink items-center gap-4 rounded-sm px-6 text-text-default tr-text-metadata transition-colors hover:bg-control-bg-hovered has-[select:focus-visible]:focus-ring"
		>
			<span className="min-w-0 truncate">{activeLabel}</span>
			<RiArrowDownSLine aria-hidden className="size-14 shrink-0 text-text-muted" />
			<select
				aria-label={label}
				data-testid={testId}
				value={value}
				disabled={disabled}
				onChange={(event) => onChange(event.currentTarget.value)}
				className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0 disabled:cursor-default"
			>
				{options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
		</span>
	);
}

function AcpImageChips({ controller }: { controller: AcpPromptImagesController }) {
	const t = useT();
	const { images, pending, errors, removeImage, dismissError } = controller;
	if (images.length === 0 && pending === 0 && errors.length === 0) return null;
	return (
		<div data-testid="acp-prompt-images" className="flex min-w-0 flex-wrap gap-6">
			{errors.map((error) => (
				<div
					key={error.id}
					role="status"
					className="flex max-w-full items-center gap-4 rounded-sm border border-feedback-error bg-control-bg px-8 py-4 text-feedback-error tr-text-metadata"
				>
					<RiErrorWarningLine className="size-14 shrink-0" />
					<span className="max-w-160 truncate">{error.name}</span>
					<span className="shrink-0">
						·{" "}
						{t(
							error.reason === "unsupported" ? "acp.chat.imageUnsupported" : "acp.chat.imageLimit",
						)}
					</span>
					<IconButton
						icon={RiCloseLine}
						size="s"
						label={t("common.dismiss")}
						onClick={() => dismissError(error.id)}
					/>
				</div>
			))}
			{images.map((image) => (
				<div
					key={image.id}
					data-testid="acp-prompt-image"
					className="flex w-80 min-w-0 flex-col gap-2"
				>
					<div className="relative size-64 overflow-hidden rounded-sm border border-border-default bg-control-bg">
						<img
							src={`data:${image.content.mimeType};base64,${image.content.data}`}
							alt={image.name}
							className="size-full object-cover"
						/>
						<IconButton
							icon={RiCloseLine}
							size="s"
							label={t("acp.chat.removeImage")}
							onClick={() => removeImage(image.id)}
							className="absolute top-2 right-2"
						/>
					</div>
					<span className="truncate text-text-muted tr-text-metadata">{image.name}</span>
				</div>
			))}
			{pending > 0 ? (
				<div className="flex size-64 items-center justify-center rounded-sm border border-border-default bg-control-bg text-text-muted">
					<RiLoader4Line className="size-16 animate-spin" />
				</div>
			) : null}
		</div>
	);
}

function ToolStepIcon({ status }: { status: AcpToolCallSummary["status"] }) {
	if (status === "failed") {
		return <RiCloseLine aria-hidden className="size-12 shrink-0 text-feedback-error" />;
	}
	if (status === "completed") {
		return <RiCheckLine aria-hidden className="size-12 shrink-0 text-feedback-success" />;
	}
	return (
		<RiLoader4Line
			aria-hidden
			className="size-12 shrink-0 animate-spin text-text-muted motion-reduce:animate-none"
		/>
	);
}

function ToolCallRow({ toolCall }: { toolCall: AcpToolCallSummary }) {
	const t = useT();
	const [expanded, setExpanded] = useState(false);
	const failed = toolCall.status === "failed";
	const isSuggestions = isAcpSuggestNextStepsTool(toolCall);
	const suggestions = toolCall.suggestions ?? [];
	const rowLabel = isSuggestions
		? "suggest_next_steps"
		: toolCall.kind || t("acp.chat.toolFallback");
	const rowSummary =
		isSuggestions && toolCall.status === "completed" && suggestions.length > 0
			? t("nextSteps.summary", { count: suggestions.length })
			: toolCall.title;
	return (
		<div data-testid={`acp-tool-${toolCall.id}`} className="text-text-muted tr-text-metadata">
			<button
				type="button"
				aria-expanded={expanded}
				onClick={() => setExpanded((prev) => !prev)}
				className="flex min-h-activity-row w-full cursor-pointer select-none items-center gap-4 rounded-sm px-4 text-left hover:bg-control-bg-hovered focus-visible:focus-ring-inset"
			>
				<ToolStepIcon status={toolCall.status} />
				<span className="shrink-0 text-text-default">{rowLabel}</span>
				<span className="min-w-0 flex-1 truncate" title={rowSummary}>
					{rowSummary}
				</span>
				<RiArrowRightSLine
					aria-hidden
					className={cn("size-16 shrink-0 transition-transform", expanded && "rotate-90")}
				/>
			</button>
			{expanded ? (
				<div className="flex flex-col gap-4 px-8 pb-4 pl-16">
					{isSuggestions && suggestions.length > 0 ? (
						<ol className="flex list-decimal flex-col gap-2 pl-16 text-text-default tr-text-metadata">
							{suggestions.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ol>
					) : (
						<>
							<pre
								className={cn(
									"overflow-auto whitespace-pre-wrap break-words rounded-sm border border-border-default bg-container-header-bg px-8 py-4 tr-code-text-small",
									failed ? "text-feedback-error" : "text-text-default",
								)}
							>
								{toolCall.title}
							</pre>
							<span className={failed ? "text-feedback-error" : "text-text-muted"}>
								{t(toolStateKey(toolCall.status))}
							</span>
						</>
					)}
				</div>
			) : null}
		</div>
	);
}

function summarizeToolKinds(toolCalls: AcpToolCallSummary[]): string {
	const counts = new Map<string, number>();
	for (const tool of toolCalls) {
		const name = tool.kind || "tool";
		counts.set(name, (counts.get(name) ?? 0) + 1);
	}
	return [...counts.entries()]
		.slice(0, 4)
		.map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
		.join(", ");
}

function ToolCallGroup({ toolCalls }: { toolCalls: AcpToolCallSummary[] }) {
	const t = useT();
	const active = toolCalls.find(
		(tool) => tool.status === "pending" || tool.status === "in-progress",
	);
	const [expanded, setExpanded] = useState(Boolean(active));
	if (toolCalls.length === 0) return null;
	if (toolCalls.length === 1 && toolCalls[0]) {
		return <ToolCallRow toolCall={toolCalls[0]} />;
	}
	const summary = active
		? `${active.kind || "tool"} · ${active.title}`
		: summarizeToolKinds(toolCalls);
	return (
		<div className="text-text-muted tr-text-metadata">
			<button
				type="button"
				aria-expanded={expanded}
				onClick={() => setExpanded((prev) => !prev)}
				className="flex min-h-activity-row w-full cursor-pointer select-none items-center gap-4 rounded-sm px-4 text-left hover:bg-control-bg-hovered focus-visible:focus-ring-inset"
			>
				<RiArrowRightSLine
					aria-hidden
					className={cn("size-16 shrink-0 transition-transform", expanded && "rotate-90")}
				/>
				{active ? (
					<RiLoader4Line
						aria-hidden
						className="size-12 shrink-0 animate-spin motion-reduce:animate-none"
					/>
				) : (
					<RiStackLine aria-hidden className="size-12 shrink-0" />
				)}
				<span className="shrink-0 text-text-default">
					{t("chat.activity.steps", { count: toolCalls.length })}
				</span>
				<span className="min-w-0 flex-1 truncate" title={summary}>
					{summary}
				</span>
			</button>
			{expanded ? (
				<div className="flex flex-col gap-px pl-12">
					{toolCalls.map((toolCall) => (
						<ToolCallRow key={toolCall.id} toolCall={toolCall} />
					))}
				</div>
			) : null}
		</div>
	);
}

function initialInteractionValues(
	interaction: AcpInteractionRequest,
): Record<string, AcpInteractionValue> {
	if (interaction.kind === "select") return { value: "" };
	if (interaction.kind === "confirm") return { value: false };
	if (interaction.kind === "input" || interaction.kind === "editor") return { value: "" };
	const values: Record<string, AcpInteractionValue> = {};
	for (const field of interaction.fields) {
		if (field.default !== undefined) values[field.name] = field.default;
		else if (field.type === "boolean") values[field.name] = false;
		else if (field.type === "multiselect") values[field.name] = [];
		else if (field.type === "text" || field.type === "select") values[field.name] = "";
	}
	return values;
}

function InteractionFieldControl({
	field,
	value,
	onChange,
}: {
	field: AcpInteractionField;
	value: AcpInteractionValue | undefined;
	onChange: (value: AcpInteractionValue) => void;
}) {
	const labelId = `acp-interaction-field-${field.name}`;
	if (field.type === "boolean") {
		return (
			<label className="flex min-w-0 items-center gap-8 tr-text-ui">
				<input
					type="checkbox"
					checked={value === true}
					onChange={(event) => onChange(event.currentTarget.checked)}
					className="size-16 shrink-0"
				/>
				<span className="min-w-0 break-words">{field.label}</span>
			</label>
		);
	}
	if (field.type === "select" || field.type === "multiselect") {
		return (
			<div className="flex min-w-0 flex-col gap-4">
				<span id={labelId} className="tr-text-ui text-text-default">
					{field.label}
				</span>
				{field.description ? (
					<span className="break-words text-text-muted tr-text-metadata">{field.description}</span>
				) : null}
				{field.type === "select" ? (
					<select
						aria-labelledby={labelId}
						value={typeof value === "string" ? value : ""}
						onChange={(event) => onChange(event.currentTarget.value)}
						className={inputClass()}
					>
						<option value="">—</option>
						{field.options.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				) : (
					<div className="flex min-w-0 flex-col gap-2">
						{field.options.map((option) => {
							const selected =
								Array.isArray(value) && value.includes(option.value) ? option.value : null;
							return (
								<label key={option.value} className="flex min-w-0 items-center gap-8 tr-text-ui">
									<input
										type="checkbox"
										checked={selected !== null}
										onChange={(event) => {
											const current = Array.isArray(value)
												? value.filter((entry) => typeof entry === "string")
												: [];
											const next = event.currentTarget.checked
												? [...current, option.value]
												: current.filter((entry) => entry !== option.value);
											onChange(next);
										}}
										className="size-16 shrink-0"
									/>
									<span className="min-w-0 break-words">{option.label}</span>
								</label>
							);
						})}
					</div>
				)}
			</div>
		);
	}
	if (field.type === "number" || field.type === "integer") {
		return (
			<div className="flex min-w-0 flex-col gap-4">
				<label htmlFor={labelId} className="tr-text-ui text-text-default">
					{field.label}
				</label>
				{field.description ? (
					<span className="break-words text-text-muted tr-text-metadata">{field.description}</span>
				) : null}
				<input
					id={labelId}
					type="number"
					aria-labelledby={labelId}
					value={typeof value === "number" ? String(value) : ""}
					min={field.minimum}
					max={field.maximum}
					step={field.type === "integer" ? 1 : "any"}
					onChange={(event) => {
						const next = event.currentTarget.value;
						onChange(next === "" ? 0 : Number(next));
					}}
					className={inputClass()}
				/>
			</div>
		);
	}
	return (
		<div className="flex min-w-0 flex-col gap-4">
			<label htmlFor={labelId} className="tr-text-ui text-text-default">
				{field.label}
			</label>
			{field.description ? (
				<span className="break-words text-text-muted tr-text-metadata">{field.description}</span>
			) : null}
			<input
				id={labelId}
				type="text"
				aria-labelledby={labelId}
				value={typeof value === "string" ? value : ""}
				onChange={(event) => onChange(event.currentTarget.value)}
				className={inputClass()}
			/>
		</div>
	);
}

function AcpInteractionPrompt({
	interaction,
	onReply,
}: {
	interaction: AcpInteractionRequest;
	onReply: (action: "submit" | "cancel", values?: Record<string, AcpInteractionValue>) => void;
}) {
	const t = useT();
	const [values, setValues] = useState<Record<string, AcpInteractionValue>>(() =>
		initialInteractionValues(interaction),
	);
	const [text, setText] = useState(
		interaction.kind === "editor" ? (interaction.prefill ?? "") : "",
	);
	const setValue = (name: string, value: AcpInteractionValue) =>
		setValues((current) => ({ ...current, [name]: value }));
	const cancel = () => onReply("cancel");
	return (
		<div className="mx-auto flex w-full max-w-[var(--chat-transcript-width,56rem)] min-w-0 flex-col gap-4 px-16 pb-8 motion-safe:animate-reveal">
			<AttentionLine live={false} />
			<section
				data-testid="acp-interaction-prompt"
				className="@container flex min-h-0 flex-col gap-8 rounded-sm border border-primary bg-container-elevated-bg p-8 tr-text-ui text-text-default ring-2 ring-primary-soft"
			>
				<div className="flex min-w-0 flex-col gap-2">
					<h3 className="tr-title-compact text-text-default">{t("acp.chat.interaction.title")}</h3>
					<p className="break-words whitespace-pre-wrap text-text-default tr-text-ui">
						{interaction.title}
					</p>
					{interaction.kind === "confirm" && interaction.message ? (
						<p className="break-words whitespace-pre-wrap text-text-muted tr-text-metadata">
							{interaction.message}
						</p>
					) : null}
				</div>
				{interaction.kind === "select" ? (
					<div className="flex min-w-0 flex-wrap gap-4 @max-md:flex-col @max-md:items-stretch">
						{interaction.options.map((option) => (
							<Button
								key={option}
								type="button"
								variant="outline"
								size="m"
								onClick={() => onReply("submit", { value: option })}
								className="h-auto min-h-24 max-w-full justify-start whitespace-normal break-words py-2 text-left"
							>
								{option}
							</Button>
						))}
					</div>
				) : null}
				{interaction.kind === "input" ? (
					<input
						value={text}
						placeholder={interaction.placeholder ?? ""}
						onChange={(event) => setText(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (isImeComposing(event.nativeEvent)) return;
							if (event.key === "Enter") {
								event.preventDefault();
								onReply("submit", { value: text });
							}
						}}
						className={inputClass()}
					/>
				) : null}
				{interaction.kind === "editor" ? (
					<textarea
						value={text}
						rows={6}
						onChange={(event) => setText(event.currentTarget.value)}
						className={textareaClass("max-h-[40vh] min-h-[6lh] resize-y tr-code-text")}
					/>
				) : null}
				{interaction.kind === "form" ? (
					interaction.fields.length > 0 ? (
						<div className="flex min-w-0 flex-col gap-8">
							{interaction.fields.map((field) => (
								<InteractionFieldControl
									key={field.name}
									field={field}
									value={values[field.name]}
									onChange={(value) => setValue(field.name, value)}
								/>
							))}
						</div>
					) : null
				) : null}
				<div className="flex min-w-0 flex-wrap gap-4 @max-md:flex-col @max-md:items-stretch">
					<Button type="button" variant="outline" size="m" onClick={cancel}>
						{t("common.cancel")}
					</Button>
					{interaction.kind === "select" ? null : (
						<Button
							type="button"
							variant="primary"
							size="m"
							onClick={() => {
								if (interaction.kind === "confirm") onReply("submit", { value: true });
								else if (interaction.kind === "input" || interaction.kind === "editor") {
									onReply("submit", { value: text });
								} else onReply("submit", values);
							}}
						>
							{interaction.kind === "confirm"
								? t("chat.extUi.ok")
								: t("acp.chat.interaction.submit")}
						</Button>
					)}
				</div>
			</section>
		</div>
	);
}

async function dispatchAcpPrompt(params: {
	workspaceId: string;
	sessionId: string;
	connectionGeneration: number;
	resumeFirst: boolean;
	text: string;
	images: Array<AcpPromptImagesController["images"][number]["content"]>;
}): Promise<void> {
	const { workspaceId, sessionId, connectionGeneration, resumeFirst, text, images } = params;
	if (resumeFirst) {
		useAcpStore.getState().beginSnapshotHydration(sessionId, connectionGeneration);
		try {
			const resumed = await getTransport().request("acp.session.resume", {
				workspaceId,
				sessionId,
			});
			useAcpStore.getState().installSnapshot(resumed, connectionGeneration);
		} catch (error) {
			useAcpStore.getState().cancelSnapshotHydration(sessionId, connectionGeneration);
			throw error;
		}
	}
	await getTransport().request("acp.session.prompt", {
		workspaceId,
		sessionId,
		text,
		...(images.length > 0 ? { images } : {}),
	});
}

type AcpSubmitBehavior = "send" | "steer" | "followUp" | "interrupt";

const ACP_SEND_PILL = "flex h-28 shrink-0 items-stretch rounded-full transition-colors";
const ACP_SEND_PILL_ARMED = "bg-control-primary-bg text-control-primary-text";
const ACP_SEND_PILL_INERT = "bg-control-bg-selected text-control-disabled-text";
const ACP_SEND_SEGMENT =
	"flex items-center gap-4 transition-colors focus-visible:focus-ring disabled:pointer-events-none";
const ACP_SEND_MAIN = cn(
	ACP_SEND_SEGMENT,
	"rounded-full pl-12 @max-md:w-28 @max-md:justify-center @max-md:px-0",
);
const ACP_SEND_MORE = cn(ACP_SEND_SEGMENT, "rounded-r-full pr-8 pl-2");
const ACP_KEYCAP =
	"flex h-16 min-w-16 items-center justify-center rounded-xs bg-on-primary-soft px-2";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

const ACP_STREAMING_SEND_MODES = [
	{
		behavior: "steer" as const,
		name: "chat.composer.mode.steer" as const,
		meaning: "chat.composer.mode.steerMeaning" as const,
		shortcut: "Enter",
		testid: "acp-send-mode-steer",
	},
	{
		behavior: "followUp" as const,
		name: "chat.composer.mode.queue" as const,
		meaning: "chat.composer.mode.queueMeaning" as const,
		shortcut: IS_MAC ? "⌘Enter" : "Ctrl+Enter",
		testid: "acp-send-mode-queue",
	},
	{
		behavior: "interrupt" as const,
		name: "chat.composer.mode.interrupt" as const,
		meaning: "chat.composer.mode.interruptMeaning" as const,
		shortcut: IS_MAC ? "⇧⌘Enter" : "Ctrl+Shift+Enter",
		testid: "acp-send-mode-interrupt",
	},
];

function AcpQueueCard({
	queue,
	held = false,
	onEdit,
	onRemove,
}: {
	queue: AcpSessionQueueState;
	held?: boolean;
	onEdit: (lane: AcpQueueLane, id: string) => void;
	onRemove: (lane: AcpQueueLane, id: string) => void;
}) {
	const t = useT();
	const items = [
		...queue.steering.map((item) => ({
			...item,
			lane: "steering" as const,
			label: t("chat.queue.steering"),
			hint: t("chat.queue.steeringHint"),
		})),
		...queue.followUp.map((item) => ({
			...item,
			lane: "followUp" as const,
			label: t("chat.queue.followUp"),
			hint: t("chat.queue.followUpHint"),
		})),
	];
	if (items.length === 0) return null;
	return (
		<div
			data-testid="acp-queue-card"
			data-held={held || undefined}
			className="mb-4 flex min-w-0 flex-col gap-2 text-text-muted tr-text-metadata"
		>
			<div className="flex min-h-panel-row items-center gap-8 px-8">
				<RiCornerDownLeftLine className="size-14 shrink-0" />
				<span className="text-text-default">{t("chat.queue.title")}</span>
				<span>{t("chat.queue.count", { count: items.length })}</span>
			</div>
			{items.map((item) => {
				const displayText = item.text || `(${item.images.length} img)`;
				return (
					<div
						key={`${item.lane}:${item.id}`}
						data-testid="acp-queue-item"
						data-kind={item.lane}
						title={`${displayText} — ${item.hint}`}
						className="flex w-full items-center gap-8 px-8"
					>
						<span className="min-w-0 flex-1 truncate">
							<span className="text-text-default">{item.label}:</span> {displayText}
						</span>
						<IconButton
							icon={RiPencilLine}
							size="s"
							data-testid="acp-queue-item-edit"
							label={t("chat.queue.edit", { text: displayText })}
							tooltip={t("common.edit")}
							disabled={held}
							onClick={() => onEdit(item.lane, item.id)}
							className="shrink-0"
						/>
						<IconButton
							icon={RiCloseLine}
							size="s"
							data-testid="acp-queue-item-remove"
							label={t("chat.queue.remove", { text: displayText })}
							tooltip={t("common.remove")}
							disabled={held}
							onClick={() => onRemove(item.lane, item.id)}
							className="shrink-0"
						/>
					</div>
				);
			})}
		</div>
	);
}

const NO_SUGGESTION_SHORTCUTS: readonly SuggestionShortcut[] = [];

export function AcpChatPane({
	workspaceId,
	sessionId,
	tabId,
	suggestionShortcuts = NO_SUGGESTION_SHORTCUTS,
}: {
	workspaceId: string;
	sessionId: string;
	tabId: string;
	suggestionShortcuts?: readonly SuggestionShortcut[];
}) {
	const t = useT();
	const status = useAppStore((state) => state.status);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const connectionGeneration = useAppStore((state) => state.connectionGeneration);
	const snapshot = useAcpStore((state) => state.snapshotsBySession[sessionId]);
	const snapshotGeneration = useAcpStore((state) => state.snapshotGenerationBySession[sessionId]);
	const draft = useAcpStore((state) => state.draftsBySession[sessionId]);
	const queue = useAcpStore((state) => state.queueBySession[sessionId] ?? EMPTY_ACP_QUEUE);
	const attachments = useAcpImages();
	const imageInputRef = useRef<HTMLInputElement>(null);
	const promptRef = useRef<HTMLTextAreaElement>(null);
	const [chatRoot, setChatRoot] = useState<HTMLElement | null>(null);
	const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
	const pinnedToBottomRef = useRef(true);
	const [showJumpToLatest, setShowJumpToLatest] = useState(false);
	const attachViewport = useCallback((node: HTMLDivElement | null) => {
		setViewportEl(node);
	}, []);
	const scrollToBottom = useCallback(
		(behavior: ScrollBehavior = "auto") => {
			if (!viewportEl) return;
			viewportEl.scrollTo({ top: viewportEl.scrollHeight, behavior });
			pinnedToBottomRef.current = true;
			setShowJumpToLatest(false);
		},
		[viewportEl],
	);
	const [text, setText] = useState("");
	const [loading, setLoading] = useState(false);
	const [loadFailed, setLoadFailed] = useState(false);
	const [sending, setSending] = useState(false);
	const [sendMenuOpen, setSendMenuOpen] = useState(false);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const drainingRef = useRef(false);
	const slashCommands = useMemo(
		() => toSlashCommandItems(snapshot?.availableCommands ?? []),
		[snapshot?.availableCommands],
	);
	const slashCompletion = useSlashCommandCompletion({
		value: text,
		commands: slashCommands,
		onSelect: (command) => {
			setText(selectedSlashCommandValue(command));
			requestAnimationFrame(() => promptRef.current?.focus());
		},
	});
	const timelineRows = useMemo(() => {
		if (!snapshot) return null;
		const messages = snapshot.messages;
		const messageIds = new Set(messages.map((entry) => entry.id));
		const byAnchor = new Map<string, AcpToolCallSummary[]>();
		const unanchored: AcpToolCallSummary[] = [];
		for (const toolCall of snapshot.toolCalls) {
			if (toolCall.afterMessageId && messageIds.has(toolCall.afterMessageId)) {
				const list = byAnchor.get(toolCall.afterMessageId) ?? [];
				list.push(toolCall);
				byAnchor.set(toolCall.afterMessageId, list);
			} else {
				unanchored.push(toolCall);
			}
		}
		let legacyAnchorIndex = -1;
		if (unanchored.length > 0 && messages.length > 0) {
			let lastUserIndex = -1;
			for (let index = messages.length - 1; index >= 0; index -= 1) {
				if (messages[index]?.role === "user") {
					lastUserIndex = index;
					break;
				}
			}
			legacyAnchorIndex = lastUserIndex >= 0 ? lastUserIndex : messages.length - 1;
			for (let index = legacyAnchorIndex + 1; index < messages.length; index += 1) {
				if (messages[index]?.role === "thought") legacyAnchorIndex = index;
				else break;
			}
		}
		const nodes: ReactNode[] = [];
		messages.forEach((entry, index) => {
			nodes.push(<MessageRow key={entry.id} entry={entry} />);
			const anchored = byAnchor.get(entry.id) ?? [];
			const combined = index === legacyAnchorIndex ? [...anchored, ...unanchored] : anchored;
			if (combined.length > 0) {
				nodes.push(<ToolCallGroup key={`tools-${entry.id}`} toolCalls={combined} />);
			}
		});
		if (messages.length === 0 && unanchored.length > 0) {
			nodes.push(<ToolCallGroup key="tools-root" toolCalls={unanchored} />);
		}
		return nodes;
	}, [snapshot]);
	const supported =
		status === "connected" && protocolVersion !== null && protocolVersion >= ACP_PROTOCOL_VERSION;
	const configOptions =
		protocolVersion !== null && protocolVersion >= ACP_CONFIG_OPTIONS_PROTOCOL_VERSION
			? (snapshot?.configOptions ?? [])
			: [];
	const modelOptions = configOptions.filter(
		(option) => option.category === "model" && option.options.length > 0,
	);
	const effortOptions = configOptions.filter(
		(option) => option.category === "thought_level" && option.options.length > 0,
	);
	const otherConfigOptions = configOptions.filter(
		(option) =>
			option.category !== "model" &&
			option.category !== "thought_level" &&
			option.category !== "mode",
	);
	const hasContent = text.trim().length > 0 || attachments.images.length > 0;
	const isRunning = snapshot?.summary.state === "running";
	const isInterrupted = snapshot?.summary.state === "interrupted";
	const canResumeOnSend = isInterrupted && Boolean(snapshot?.summary.resumable);
	const canType = supported && (!isInterrupted || Boolean(snapshot?.summary.resumable));
	const isHardBlocked =
		(isInterrupted && !snapshot?.summary.resumable) ||
		snapshot?.permission !== null ||
		snapshot?.interaction !== null ||
		sending ||
		attachments.pending > 0;
	const canSend = supported && !isHardBlocked && hasContent;
	const queuedCount = queue.steering.length + queue.followUp.length;
	const isEmpty =
		!!snapshot &&
		snapshot.messages.length === 0 &&
		!draft?.assistantText &&
		!draft?.thoughtText &&
		snapshot.toolCalls.length === 0;
	const streamSignature = `${snapshot?.messages.length ?? 0}:${snapshot?.toolCalls.length ?? 0}:${draft?.assistantText.length ?? 0}:${draft?.thoughtText.length ?? 0}:${snapshot?.plan.length ?? 0}:${snapshot?.interaction?.requestId ?? ""}:${snapshot?.permission?.requestId ?? ""}`;

	useEffect(() => {
		if (!viewportEl) return;
		const onScroll = () => {
			const distance = viewportEl.scrollHeight - viewportEl.scrollTop - viewportEl.clientHeight;
			const pinned = distance < 64;
			pinnedToBottomRef.current = pinned;
			setShowJumpToLatest(!pinned && viewportEl.scrollHeight > viewportEl.clientHeight + 64);
		};
		viewportEl.addEventListener("scroll", onScroll, { passive: true });
		return () => viewportEl.removeEventListener("scroll", onScroll);
	}, [viewportEl]);

	useEffect(() => {
		if (!viewportEl || !streamSignature) return;
		if (!pinnedToBottomRef.current) return;
		const frame = requestAnimationFrame(() => {
			viewportEl.scrollTop = viewportEl.scrollHeight;
		});
		return () => cancelAnimationFrame(frame);
	}, [viewportEl, streamSignature]);

	useEffect(() => {
		if (!supported || connectionGeneration === 0 || snapshotGeneration === connectionGeneration)
			return;
		let current = true;
		useAcpStore.getState().beginSnapshotHydration(sessionId, connectionGeneration);
		setLoading(true);
		setLoadFailed(false);
		void getTransport()
			.request("acp.session.get", { workspaceId, sessionId })
			.then((nextSnapshot) => {
				const currentState = useAppStore.getState();
				if (
					!current ||
					currentState.connectionGeneration !== connectionGeneration ||
					currentState.removedWorkspaceIds[workspaceId]
				) {
					return;
				}
				useAcpStore.getState().installSnapshot(nextSnapshot, connectionGeneration);
			})
			.catch(() => {
				if (current) setLoadFailed(true);
				useAcpStore.getState().cancelSnapshotHydration(sessionId, connectionGeneration);
			})
			.finally(() => {
				if (current) setLoading(false);
			});
		return () => {
			current = false;
			useAcpStore.getState().cancelSnapshotHydration(sessionId, connectionGeneration);
		};
	}, [connectionGeneration, sessionId, snapshotGeneration, supported, workspaceId]);

	const actionFailed = () => {
		toast.error(t("acp.chat.actionFailed"));
	};

	const sendNow = useCallback(
		(
			message: string,
			images: AcpQueuedMessage["images"],
			options?: { restoreOnError?: boolean; clearComposerOnSuccess?: boolean },
		) => {
			setSending(true);
			void dispatchAcpPrompt({
				workspaceId,
				sessionId,
				connectionGeneration,
				resumeFirst: canResumeOnSend,
				text: message,
				images,
			})
				.then(() => {
					if (options?.clearComposerOnSuccess) {
						setText("");
						attachments.reset();
					}
					scrollToBottom("smooth");
				})
				.catch((error: unknown) => {
					toast.error(errorText(error), t("acp.chat.actionFailed"));
					if (options?.restoreOnError) {
						if (message) {
							setText((current) => [message, current].filter((part) => part.trim()).join("\n\n"));
						}
						images.forEach((image, index) => {
							attachments.addImageContent(`queued-image-${index + 1}`, image);
						});
					}
				})
				.finally(() => {
					drainingRef.current = false;
					setSending(false);
				});
		},
		[attachments, canResumeOnSend, connectionGeneration, scrollToBottom, sessionId, t, workspaceId],
	);

	const suggestions = useMemo(
		() => deriveAcpComposerSuggestions(snapshot, queue),
		[queue, snapshot],
	);
	const sendSuggestion = useCallback(
		(suggestion: string) => {
			if (!supported || !snapshot || isRunning || isHardBlocked) return;
			sendNow(suggestion, [], { clearComposerOnSuccess: false });
		},
		[isHardBlocked, isRunning, sendNow, snapshot, supported],
	);
	const editSuggestion = useCallback((suggestion: string) => {
		setText(suggestion);
		requestAnimationFrame(() => promptRef.current?.focus());
	}, []);

	const submit = (behavior: AcpSubmitBehavior = isRunning ? "steer" : "send") => {
		const message = text.trim();
		if (!snapshot || !hasContent || isHardBlocked) return;
		const images = attachments.images.map((image) => image.content);
		if (behavior === "send" && !isRunning) {
			sendNow(message, images, { clearComposerOnSuccess: true });
			return;
		}
		const queuedItem: AcpQueuedMessage = {
			id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
			text: message,
			images,
		};
		if (behavior === "interrupt") {
			useAcpStore.getState().enqueueMessageFront(sessionId, "steering", queuedItem);
			setText("");
			attachments.reset();
			void getTransport()
				.request("acp.session.cancel", { workspaceId, sessionId })
				.catch(actionFailed);
			return;
		}
		const lane: AcpQueueLane = behavior === "followUp" ? "followUp" : "steering";
		useAcpStore.getState().enqueueMessage(sessionId, lane, queuedItem);
		setText("");
		attachments.reset();
	};

	const editQueuedItem = (lane: AcpQueueLane, id: string) => {
		const removed = useAcpStore.getState().removeQueuedMessage(sessionId, lane, id);
		if (!removed) return;
		if (removed.text) {
			setText((current) => [removed.text, current].filter((part) => part.trim()).join("\n\n"));
		}
		removed.images.forEach((image, index) => {
			attachments.addImageContent(`queued-image-${index + 1}`, image);
		});
		requestAnimationFrame(() => promptRef.current?.focus());
	};

	const removeQueuedItem = (lane: AcpQueueLane, id: string) => {
		useAcpStore.getState().removeQueuedMessage(sessionId, lane, id);
	};

	useEffect(() => {
		if (!supported || !snapshot) return;
		if (snapshot.summary.state !== "idle") return;
		if (snapshot.permission !== null || snapshot.interaction !== null) return;
		if (sending || drainingRef.current || queuedCount === 0) return;
		const nextItem = useAcpStore.getState().shiftNextQueuedMessage(sessionId);
		if (!nextItem) return;
		drainingRef.current = true;
		sendNow(nextItem.text, nextItem.images, { restoreOnError: true });
	}, [queuedCount, sendNow, sending, sessionId, snapshot, supported]);

	const cancel = async () => {
		try {
			await getTransport().request("acp.session.cancel", { workspaceId, sessionId });
		} catch {
			actionFailed();
		}
	};

	const resume = async () => {
		useAcpStore.getState().beginSnapshotHydration(sessionId, connectionGeneration);
		try {
			const nextSnapshot = await getTransport().request("acp.session.resume", {
				workspaceId,
				sessionId,
			});
			useAcpStore.getState().installSnapshot(nextSnapshot, connectionGeneration);
		} catch {
			useAcpStore.getState().cancelSnapshotHydration(sessionId, connectionGeneration);
			actionFailed();
		}
	};

	const remove = () => {
		setDeleting(true);
		void getTransport()
			.request("acp.session.delete", { workspaceId, sessionId })
			.catch(actionFailed)
			.finally(() => {
				setDeleting(false);
				setDeleteOpen(false);
			});
	};

	const setMode = async (modeId: string) => {
		try {
			await getTransport().request("acp.session.setMode", { workspaceId, sessionId, modeId });
		} catch {
			actionFailed();
		}
	};

	const setConfigOption = async (option: AcpConfigOption, value: string) => {
		try {
			await getTransport().request("acp.session.setConfigOption", {
				workspaceId,
				sessionId,
				configId: option.id,
				value,
			});
		} catch {
			actionFailed();
		}
	};

	const replyToPermission = async (option: AcpPermissionOption) => {
		if (!snapshot?.permission) return;
		try {
			await getTransport().request("acp.permission.reply", {
				workspaceId,
				sessionId,
				requestId: snapshot.permission.requestId,
				optionId: option.optionId,
			});
		} catch {
			actionFailed();
		}
	};

	const replyToInteraction = async (
		action: "submit" | "cancel",
		values?: Record<string, AcpInteractionValue>,
	) => {
		const interaction = snapshot?.interaction;
		if (!interaction) return;
		const params = {
			workspaceId,
			sessionId,
			requestId: interaction.requestId,
			action,
			...(values ? { values } : {}),
		};
		try {
			await getTransport().request("acp.interaction.reply", params);
		} catch {
			actionFailed();
		}
	};

	const submitOnShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (isImeComposing(event.nativeEvent)) return;
		if (!event.metaKey && !event.ctrlKey && !event.altKey && slashCompletion.handleKeyDown(event)) {
			return;
		}
		if (event.key !== "Enter") return;
		if ((event.metaKey || event.ctrlKey) && event.shiftKey) {
			event.preventDefault();
			submit(isRunning ? "interrupt" : "send");
			return;
		}
		if (event.metaKey || event.ctrlKey) {
			event.preventDefault();
			submit(isRunning ? "followUp" : "send");
			return;
		}
		if (!event.shiftKey && !event.altKey) {
			event.preventDefault();
			submit(isRunning ? "steer" : "send");
		}
	};

	const imageHandlers = acpImagePasteDropHandlers(attachments);
	const addImageContent = attachments.addImageContent;
	const activeModelName = modelOptions[0]
		? (modelOptions[0].options.find((choice) => choice.value === modelOptions[0]?.currentValue)
				?.name ?? modelOptions[0].currentValue)
		: (snapshot?.summary.clientName ?? "");

	useEffect(() => {
		if (!snapshot?.usage) return;
		recordAcpUsageSnapshot(
			sessionId,
			snapshot.summary.clientId,
			activeModelName,
			snapshot.usage.used,
		);
	}, [activeModelName, sessionId, snapshot?.summary.clientId, snapshot?.usage]);

	useEffect(() => {
		const onCapture = (event: Event) => {
			const detail = (event as CustomEvent<MediaCapturePayload>).detail;
			if (detail.workspaceId !== workspaceId || detail.sessionId !== sessionId) return;
			if (detail.note.trim()) {
				setText((current) => [detail.note, current].filter((part) => part.trim()).join("\n\n"));
			}
			if (detail.capture?.kind === "image" && detail.image) {
				addImageContent(detail.capture.fileName, {
					type: "image",
					mimeType: detail.image.mimeType,
					data: detail.image.data,
				});
			} else if (detail.poster) {
				addImageContent(`${detail.capture?.fileName ?? "capture"}.jpg`, {
					type: "image",
					mimeType: detail.poster.mimeType,
					data: detail.poster.data,
				});
			}
			requestAnimationFrame(() => promptRef.current?.focus());
		};
		window.addEventListener(MEDIA_CAPTURE_EVENT, onCapture);
		return () => window.removeEventListener(MEDIA_CAPTURE_EVENT, onCapture);
	}, [addImageContent, sessionId, workspaceId]);

	return (
		<section
			ref={setChatRoot}
			data-testid="acp-chat-pane"
			data-acp-session-id={sessionId}
			className="flex h-full min-h-0 min-w-0 flex-col bg-container-workspace-bg"
		>
			<header className="border-b border-border-muted bg-container-workspace-bg px-16 py-6">
				<div className="mx-auto flex w-full max-w-[var(--chat-transcript-width,56rem)] min-w-0 items-center justify-between gap-8">
					<div className="flex min-w-0 items-center gap-6">
						<RiRobot2Line aria-hidden className="size-16 shrink-0 text-text-muted" />
						<h2 className="truncate tr-title-compact text-text-default">
							{snapshot?.summary.title || t("acp.chat.title")}
						</h2>
						<span className="flex shrink-0 items-center gap-4 text-text-muted tr-text-metadata">
							{snapshot ? (
								<>
									<span
										aria-hidden
										className={cn(
											snapshot.summary.state === "failed"
												? "text-feedback-error"
												: snapshot.summary.state === "running"
													? "text-feedback-info"
													: "text-feedback-success",
										)}
									>
										●
									</span>
									<span>
										{snapshot.summary.title &&
										snapshot.summary.title !== snapshot.summary.clientName
											? `${snapshot.summary.clientName} · `
											: ""}
										{t(statusKey(snapshot.summary.state))}
									</span>
								</>
							) : (
								t("acp.chat.subtitle")
							)}
						</span>
					</div>
					<div className="flex shrink-0 items-center gap-6">
						<AcpHeaderTelemetry
							clientId={snapshot?.summary.clientId}
							generation={connectionGeneration}
							enabled={supported && Boolean(snapshot)}
							isRunning={isRunning}
							usage={snapshot?.usage}
							activeModelHint={
								modelOptions[0]
									? `${modelOptions[0].currentValue} ${modelOptions[0].options.find((choice) => choice.value === modelOptions[0]?.currentValue)?.name ?? ""}`
									: undefined
							}
						/>
						{snapshot?.summary.resumable ? (
							<Button
								type="button"
								variant="outline"
								size="s"
								iconLeft={RiPlayLine}
								onClick={() => void resume()}
								disabled={!supported}
							>
								{t("acp.chat.resume")}
							</Button>
						) : null}
						{snapshot?.summary.state === "running" ? (
							<Button
								type="button"
								variant="outline"
								size="s"
								iconLeft={RiStopLine}
								onClick={() => void cancel()}
							>
								{t("acp.chat.stop")}
							</Button>
						) : null}
						<IconButton
							icon={RiDeleteBinLine}
							label={t("acp.chat.delete")}
							onClick={() => setDeleteOpen(true)}
							disabled={!snapshot || !supported}
							data-testid="acp-delete-chat"
						/>
					</div>
				</div>
			</header>

			{!supported ? (
				<p role="status" className="m-12 text-text-muted tr-text-metadata">
					{t("acp.chat.connectionRequired")}
				</p>
			) : null}
			{supported && loading && !snapshot ? (
				<div className="flex min-h-0 flex-1 items-center justify-center gap-8 text-text-muted tr-text-ui">
					<RiLoader4Line className="size-16 animate-spin" />
					{t("acp.chat.loading")}
				</div>
			) : null}
			{supported && loadFailed && !snapshot ? (
				<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-8 px-12 text-center">
					<p role="alert" className="text-feedback-error tr-text-ui">
						{t("acp.chat.loadFailed")}
					</p>
					<Button
						type="button"
						variant="outline"
						size="m"
						onClick={() => {
							useAcpStore.getState().invalidateSnapshot(sessionId);
						}}
					>
						{t("common.retry")}
					</Button>
				</div>
			) : null}
			{snapshot ? (
				<>
					<QuietScrollArea
						viewportRef={attachViewport}
						className="min-h-0 flex-1"
						viewportClassName="px-16 py-16"
					>
						<div className="mx-auto flex min-h-full w-full max-w-[var(--chat-transcript-width,56rem)] min-w-0 flex-col gap-12">
							{isEmpty ? (
								<div
									data-testid="acp-empty-state"
									className="flex flex-1 flex-col items-center justify-center gap-8 px-16 py-24 text-center"
								>
									<span className="flex size-40 items-center justify-center rounded-sm border border-border-default bg-control-bg text-text-muted">
										<RiRobot2Line className="size-24" />
									</span>
									<div className="flex max-w-[30rem] flex-col gap-4">
										<h3 className="tr-title-section text-text-default">
											{t("acp.chat.emptyTitle", { client: snapshot.summary.clientName })}
										</h3>
										<p className="text-text-muted tr-text-ui">
											{t("acp.chat.emptyDescription", { client: snapshot.summary.clientName })}
										</p>
										{snapshot.availableCommands.length > 0 ? (
											<p className="text-text-muted tr-text-metadata">
												{t("acp.chat.commands")} ·{" "}
												{snapshot.availableCommands
													.slice(0, 4)
													.map((command) => `/${command.name}`)
													.join(" · ")}
											</p>
										) : null}
									</div>
								</div>
							) : (
								<>
									{timelineRows}
									{draft?.thoughtText || draft?.thoughtImages.length ? (
										<AcpThoughtRow
											testId="acp-thought-draft"
											text={draft.thoughtText}
											images={draft.thoughtImages}
											live
										/>
									) : null}
									{draft?.assistantText || draft?.assistantImages.length ? (
										<div
											data-testid="acp-assistant-draft"
											data-role="assistant"
											aria-live="polite"
											className="flex flex-col items-start"
										>
											<div className="w-full min-w-0 tr-text-reading text-text-default [&>div>*:last-child]:mb-0">
												{draft.assistantText ? <BlockMarkdown text={draft.assistantText} /> : null}
												<ImageList images={draft.assistantImages} />
											</div>
										</div>
									) : null}
									{snapshot.plan.length > 0 ? (
										<section className="flex min-w-0 flex-col gap-4 py-4">
											<h3 className="text-text-muted tr-text-metadata">{t("acp.chat.plan")}</h3>
											<ul className="flex min-w-0 flex-col gap-2">
												{snapshot.plan.map((entry, index) => (
													<li
														key={`${index}-${entry.content}`}
														className="flex min-w-0 items-start gap-6 px-4 py-2 tr-text-ui"
													>
														{entry.status === "completed" ? (
															<RiCheckLine
																aria-hidden
																className="mt-2 size-12 shrink-0 text-feedback-success"
															/>
														) : entry.status === "in_progress" ? (
															<RiLoader4Line
																aria-hidden
																className="mt-2 size-12 shrink-0 animate-spin text-feedback-info motion-reduce:animate-none"
															/>
														) : (
															<span
																aria-hidden
																className="mt-6 size-6 shrink-0 rounded-full border border-border-default"
															/>
														)}
														<span className="min-w-0 flex-1 break-words whitespace-pre-wrap text-text-default">
															{entry.content}
														</span>
														<span className="shrink-0 text-text-muted tr-text-metadata">
															{t(planStateKey(entry.status))}
														</span>
													</li>
												))}
											</ul>
										</section>
									) : null}
									{isRunning && !draft?.assistantText && !draft?.thoughtText ? (
										<div
											data-testid="acp-working-indicator"
											className="flex min-h-activity-row items-center gap-6 px-4 text-text-muted tr-text-metadata"
										>
											<RiLoader4Line
												aria-hidden
												className="size-12 shrink-0 animate-spin motion-reduce:animate-none"
											/>
											<span>{t("chat.activity.working")}</span>
										</div>
									) : null}
								</>
							)}
						</div>
					</QuietScrollArea>

					{snapshot.interaction ? (
						<AcpInteractionPrompt
							key={snapshot.interaction.requestId}
							interaction={snapshot.interaction}
							onReply={(action, values) => void replyToInteraction(action, values)}
						/>
					) : null}

					{snapshot.permission ? (
						<div className="mx-auto flex w-full max-w-[var(--chat-transcript-width,56rem)] min-w-0 flex-col gap-4 px-16 pb-8 motion-safe:animate-reveal">
							<AttentionLine live={false} />
							<section
								data-testid="acp-permission-prompt"
								className="@container flex min-h-0 flex-col gap-8 rounded-sm border border-primary bg-container-elevated-bg p-8 tr-text-ui text-text-default ring-2 ring-primary-soft"
							>
								<div className="min-w-0">
									<h3 className="tr-title-compact text-text-default">
										{t("acp.chat.permission.title")}
									</h3>
									<p className="break-words text-text-muted tr-text-metadata">
										{snapshot.permission.title}
									</p>
								</div>
								<div className="flex min-w-0 flex-wrap gap-4 @max-md:flex-col @max-md:items-stretch">
									{snapshot.permission.options.map((option) => (
										<Button
											key={option.optionId}
											type="button"
											variant={option.kind.startsWith("reject") ? "outline" : "primary"}
											size="m"
											onClick={() => void replyToPermission(option)}
										>
											{t(permissionOptionKey(option))}
										</Button>
									))}
								</div>
							</section>
						</div>
					) : null}

					<div className="px-16 pt-4 pb-12">
						<div className="relative mx-auto w-full max-w-[var(--chat-transcript-width,56rem)]">
							{showJumpToLatest ? (
								<IconButton
									size="s"
									variant="outline"
									icon={RiArrowDownLine}
									label={t("chat.transcript.followResponse")}
									data-testid="acp-jump-to-latest"
									onClick={() => scrollToBottom("smooth")}
									className="absolute right-12 bottom-full z-10 mb-8 bg-container-elevated-bg"
								/>
							) : null}
							{slashCompletion.open ? (
								<SlashCommandMenu
									commands={slashCompletion.matches}
									activeIndex={slashCompletion.activeIndex}
									onSelect={slashCompletion.pick}
									className="absolute bottom-full left-12 z-10 mb-4"
								/>
							) : null}
							<SuggestionChips
								sessionId={sessionId}
								suggestions={suggestions}
								onSend={sendSuggestion}
								onEdit={editSuggestion}
								shortcuts={suggestionShortcuts}
								chatRoot={chatRoot}
							/>
							<AcpQueueCard
								queue={queue}
								held={Boolean(snapshot.permission || snapshot.interaction)}
								onEdit={editQueuedItem}
								onRemove={removeQueuedItem}
							/>
							<form
								onSubmit={(event) => {
									event.preventDefault();
									submit(isRunning ? "steer" : "send");
								}}
								className="flex min-w-0 flex-col gap-4 rounded-lg border border-control-border-default bg-control-bg bg-clip-padding p-4 focus-within:border-control-border-active has-[textarea:focus-visible]:focus-ring"
							>
								<AcpImageChips controller={attachments} />
								<input
									ref={imageInputRef}
									type="file"
									accept="image/png,image/jpeg,image/gif,image/webp"
									multiple
									hidden
									onChange={(event) => {
										const files = [...(event.currentTarget.files ?? [])];
										event.currentTarget.value = "";
										attachments.addFiles(files);
									}}
								/>
								<label htmlFor={`acp-prompt-${tabId}`} className="sr-only">
									{t("acp.chat.promptLabel")}
								</label>
								<Textarea
									ref={promptRef}
									id={`acp-prompt-${tabId}`}
									data-testid="acp-prompt"
									value={text}
									onChange={(event) => setText(event.currentTarget.value)}
									onKeyDown={submitOnShortcut}
									onPaste={imageHandlers.onPaste}
									onDrop={imageHandlers.onDrop}
									onDragOver={(event) => event.preventDefault()}
									rows={1}
									maxLength={100_000}
									disabled={!canType}
									aria-description={t("acp.chat.promptHint")}
									placeholder={
										isRunning
											? t("chat.composer.placeholderStreaming")
											: t("acp.chat.promptPlaceholder")
									}
									className="max-h-192 min-h-32 w-full min-w-0 resize-none border-0 bg-transparent px-8 py-6 shadow-none focus-visible:ring-0 tr-text-ui"
								/>
								<div className="flex min-w-0 items-center justify-between gap-8 px-4 pt-2">
									<div className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden">
										{modelOptions.map((option) => (
											<CompactSelect
												key={option.id}
												label={t("acp.chat.model")}
												value={option.currentValue}
												options={option.options.map((choice) => ({
													value: choice.value,
													label: choice.name,
												}))}
												onChange={(value) => void setConfigOption(option, value)}
												testId="acp-model-select"
											/>
										))}
										{effortOptions.map((option) => (
											<AcpEffortSelect
												key={option.id}
												clientName={snapshot.summary.clientName}
												option={option}
												onChange={(value) => void setConfigOption(option, value)}
											/>
										))}
										{snapshot.modes.length ? (
											<CompactSelect
												label={t("acp.chat.mode")}
												value={snapshot.currentMode ?? ""}
												options={snapshot.modes.map((mode) => ({
													value: mode.id,
													label: mode.name,
												}))}
												onChange={(value) => void setMode(value)}
												testId="acp-mode-select"
											/>
										) : null}
										{otherConfigOptions.map((option) => (
											<ConfigControl
												key={option.id}
												workspaceId={workspaceId}
												sessionId={sessionId}
												option={option}
												onError={actionFailed}
											/>
										))}
										{isRunning ? (
											<span className="inline-flex shrink-0 items-center gap-4 px-4 text-text-muted tr-text-metadata">
												<RiLoader4Line
													aria-hidden
													className="size-12 shrink-0 animate-spin motion-reduce:animate-none"
												/>
												{t("chat.activity.working")}
											</span>
										) : null}
									</div>
									<div className="flex shrink-0 items-center gap-4">
										{slashCommands.length > 0 ? (
											<IconButton
												size="s"
												icon={RiSparkling2Line}
												label={t("acp.chat.commands")}
												onClick={() => {
													setText((prev) => (prev.startsWith("/") ? prev : `/${prev}`));
													requestAnimationFrame(() => promptRef.current?.focus());
												}}
												disabled={!canType}
												data-testid="acp-commands-trigger"
											/>
										) : null}
										<IconButton
											size="s"
											icon={RiImageAddLine}
											label={t("acp.chat.attachImage")}
											onClick={() => imageInputRef.current?.click()}
											disabled={!canType}
											data-testid="acp-attach-image"
										/>
										{isRunning ? (
											<Button
												type="button"
												variant="ghost"
												size="m"
												iconLeft={RiStopFill}
												data-testid="acp-abort"
												aria-label={t("chat.composer.stop")}
												tooltip={t("chat.composer.stop")}
												onMouseDown={(event) => event.preventDefault()}
												onClick={() => void cancel()}
												className="shrink-0 @max-md:w-24 @max-md:px-0"
											>
												<span className="@max-md:hidden">{t("chat.composer.stop")}</span>
											</Button>
										) : null}
										<div
											data-testid="acp-send-pill"
											data-armed={canSend}
											className={cn(
												ACP_SEND_PILL,
												canSend ? ACP_SEND_PILL_ARMED : ACP_SEND_PILL_INERT,
											)}
										>
											<button
												type="submit"
												data-testid="acp-send"
												aria-label={isRunning ? t("chat.composer.steer") : t("chat.composer.send")}
												disabled={!canSend}
												className={cn(
													ACP_SEND_MAIN,
													"tr-text-action hover:bg-control-primary-bg-hovered",
													isRunning ? "rounded-r-none pr-4" : "pr-12",
												)}
											>
												<RiArrowUpLine className="size-16 @md:hidden" />
												<span className="@max-md:hidden">
													{sending
														? t("acp.chat.sending")
														: isRunning
															? t("chat.composer.steer")
															: t("chat.composer.send")}
												</span>
												<kbd aria-hidden className={cn(ACP_KEYCAP, "@max-md:hidden")}>
													<RiCornerDownLeftLine className="size-12" />
												</kbd>
											</button>
											{isRunning ? (
												<Popover open={sendMenuOpen} onOpenChange={setSendMenuOpen}>
													<IconTooltip label={t("chat.composer.sendOptions")} wrapTrigger>
														<PopoverTrigger asChild>
															<button
																type="button"
																data-testid="acp-send-menu"
																aria-label={t("chat.composer.sendOptions")}
																className={cn(
																	ACP_SEND_MORE,
																	canSend
																		? "hover:bg-control-primary-bg-hovered"
																		: "hover:text-text-default",
																)}
															>
																<RiArrowDownSLine className="size-14" />
															</button>
														</PopoverTrigger>
													</IconTooltip>
													<PopoverContent side="top" align="end" className="w-320 p-4">
														<div className="flex flex-col gap-2">
															{ACP_STREAMING_SEND_MODES.map((mode) => (
																<button
																	key={mode.behavior}
																	type="button"
																	data-testid={mode.testid}
																	disabled={!canSend}
																	onClick={() => {
																		setSendMenuOpen(false);
																		submit(mode.behavior);
																		promptRef.current?.focus({ preventScroll: true });
																	}}
																	className="group flex w-full flex-col gap-2 rounded-sm px-8 py-4 text-left hover:bg-control-bg-hovered focus-visible:focus-ring-inset disabled:pointer-events-none"
																>
																	<span className="flex w-full items-baseline justify-between gap-8">
																		<span className="text-text-default tr-text-ui group-disabled:text-control-disabled-text">
																			{t(mode.name)}
																		</span>
																		<span className="shrink-0 text-text-muted tr-text-metadata group-disabled:text-control-disabled-text">
																			{mode.shortcut}
																		</span>
																	</span>
																	<span className="text-text-muted tr-text-metadata group-disabled:text-control-disabled-text">
																		{t(mode.meaning)}
																	</span>
																</button>
															))}
														</div>
													</PopoverContent>
												</Popover>
											) : null}
										</div>
									</div>
								</div>
							</form>
						</div>
					</div>
				</>
			) : null}

			<Dialog open={deleteOpen} onOpenChange={(open) => !deleting && setDeleteOpen(open)}>
				<DialogContent role="alertdialog" className="max-w-[24rem]" hideClose>
					<DialogHeader>
						<DialogTitle>{t("acp.chat.deleteTitle")}</DialogTitle>
						<DialogDescription>{t("acp.chat.deleteDescription")}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
							{t("common.cancel")}
						</Button>
						<Button
							type="button"
							variant="destructive"
							disabled={deleting}
							onClick={() => void remove()}
						>
							{deleting ? t("acp.chat.deleting") : t("acp.chat.delete")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</section>
	);
}
