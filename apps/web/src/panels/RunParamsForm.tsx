import {
	RiAddLine,
	RiArrowDownSLine,
	RiCheckLine,
	RiCloseLine,
	RiSearchLine,
} from "@remixicon/react";
import {
	isRunParamVisible,
	type RunParamField,
	type RunParamOption,
	type RunParamPairConfig,
	type RunParamsSchema,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useEffect, useMemo, useRef, useState } from "react";

const FIELD_CLASS =
	"h-32 w-full min-w-0 rounded-md border-0 bg-control-bg px-12 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring";

export type RunParamValues = Record<string, string | number | boolean | null>;

export interface RunPairEntry {
	from: string;
	to: string;
}

export function initialParamValues(schema: RunParamsSchema | null): RunParamValues {
	const values: RunParamValues = {};
	if (!schema) return values;
	for (const field of schema.fields) {
		if (field.defaultValue !== undefined) {
			values[field.key] = field.defaultValue;
		} else if (field.type === "boolean") {
			values[field.key] = false;
		} else {
			values[field.key] = null;
		}
	}
	return values;
}

export function parseMultiValue(raw: string | number | boolean | null, separator = ","): string[] {
	if (raw === null || raw === "") return [];
	return String(raw)
		.split(separator)
		.map((part) => part.trim())
		.filter(Boolean);
}

export function parsePairsValue(
	raw: string | number | boolean | null,
	config?: RunParamPairConfig,
): RunPairEntry[] {
	if (raw === null || raw === "") return [];
	const text = String(raw).trim();
	if (!text) return [];
	const outputFormat = config?.outputFormat ?? "json";
	if (outputFormat === "json" || text.startsWith("[")) {
		try {
			const parsed = JSON.parse(text) as unknown;
			if (Array.isArray(parsed)) {
				return parsed
					.filter(
						(item): item is RunPairEntry =>
							Boolean(item) &&
							typeof item === "object" &&
							typeof (item as RunPairEntry).from === "string" &&
							typeof (item as RunPairEntry).to === "string",
					)
					.map((item) => ({ from: item.from, to: item.to }));
			}
		} catch {
			return [];
		}
	}
	const itemSep = config?.itemSeparator ?? ",";
	const pairSep = config?.pairSeparator ?? "->";
	return text
		.split(itemSep)
		.map((chunk) => chunk.trim())
		.filter(Boolean)
		.map((chunk) => {
			const idx = chunk.indexOf(pairSep);
			if (idx < 0) return { from: chunk, to: "" };
			return {
				from: chunk.slice(0, idx).trim(),
				to: chunk.slice(idx + pairSep.length).trim(),
			};
		});
}

export function serializePairsValue(
	entries: RunPairEntry[],
	config?: RunParamPairConfig,
): string | null {
	const clean = entries.filter((entry) => entry.from.trim() || entry.to.trim());
	if (clean.length === 0) return null;
	if (config?.outputFormat === "delimited") {
		const pairSep = config.pairSeparator ?? "->";
		const itemSep = config.itemSeparator ?? ",";
		return clean.map((entry) => `${entry.from}${pairSep}${entry.to}`).join(itemSep);
	}
	return JSON.stringify(clean);
}

function optionLabel(options: readonly RunParamOption[] | undefined, value: string): string {
	return options?.find((opt) => opt.value === value)?.label ?? value;
}

function useDismissOnOutside(
	open: boolean,
	ref: React.RefObject<HTMLDivElement | null>,
	onClose: () => void,
) {
	useEffect(() => {
		if (!open) return;
		const handlePointer = (event: MouseEvent) => {
			if (ref.current && !ref.current.contains(event.target as Node)) {
				onClose();
			}
		};
		const handleKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("mousedown", handlePointer);
		document.addEventListener("keydown", handleKey);
		return () => {
			document.removeEventListener("mousedown", handlePointer);
			document.removeEventListener("keydown", handleKey);
		};
	}, [open, onClose, ref]);
}

function AutocompleteSelect({
	ariaLabel,
	options,
	value,
	placeholder,
	disabled,
	required,
	onChange,
}: {
	ariaLabel: string;
	options: readonly RunParamOption[];
	value: string | null;
	placeholder?: string | undefined;
	disabled: boolean;
	required?: boolean | undefined;
	onChange: (next: string | null) => void;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const containerRef = useRef<HTMLDivElement>(null);
	useDismissOnOutside(open, containerRef, () => setOpen(false));

	const filtered = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (!needle) return options;
		return options.filter(
			(opt) => opt.label.toLowerCase().includes(needle) || opt.value.toLowerCase().includes(needle),
		);
	}, [options, query]);

	const selectedLabel = value !== null && value !== "" ? optionLabel(options, value) : null;

	return (
		<div ref={containerRef} className="relative min-w-0">
			<div className="flex min-w-0 items-center">
				<button
					type="button"
					aria-label={ariaLabel}
					aria-expanded={open}
					disabled={disabled}
					onClick={() => {
						setOpen((prev) => !prev);
						setQuery("");
					}}
					className={cn(
						FIELD_CLASS,
						"flex cursor-pointer items-center justify-between gap-8 text-left",
						!selectedLabel && "text-text-subtle",
					)}
				>
					<span className="min-w-0 flex-1 truncate">{selectedLabel ?? placeholder ?? "—"}</span>
					<RiArrowDownSLine className="size-16 shrink-0 text-text-muted" aria-hidden />
				</button>
				{!required && selectedLabel && !disabled ? (
					<button
						type="button"
						aria-label={t("runs.paramClear")}
						onClick={() => onChange(null)}
						className="ml-4 shrink-0 rounded-sm border-0 bg-transparent p-4 text-text-subtle hover:bg-control-bg-hovered hover:text-text-default"
					>
						<RiCloseLine className="size-14" aria-hidden />
					</button>
				) : null}
			</div>
			{open ? (
				<div className="absolute left-0 right-0 z-50 mt-4 flex max-h-240 flex-col overflow-hidden rounded-md bg-container-elevated-bg shadow-lg">
					<div className="flex items-center gap-6 border-border-muted border-b px-12 py-6">
						<RiSearchLine className="size-14 shrink-0 text-text-subtle" aria-hidden />
						<input
							value={query}
							onChange={(event) => setQuery(event.currentTarget.value)}
							placeholder={t("runs.paramSearch")}
							className="w-full min-w-0 border-0 bg-transparent text-text-default tr-text-ui placeholder:text-text-subtle focus:outline-none"
						/>
					</div>
					<ul className="min-h-0 flex-1 overflow-auto p-4">
						{filtered.length === 0 ? (
							<li className="px-8 py-6 text-text-subtle tr-text-metadata">
								{t("runs.paramNoResults")}
							</li>
						) : (
							filtered.map((opt) => {
								const active = value === opt.value;
								return (
									<li key={opt.value}>
										<button
											type="button"
											onClick={() => {
												onChange(opt.value);
												setOpen(false);
												setQuery("");
											}}
											className={cn(
												"flex w-full items-center justify-between gap-8 rounded-sm border-0 px-8 py-6 text-left tr-text-ui transition-colors",
												active
													? "bg-control-bg-selected text-text-default"
													: "bg-transparent text-text-default hover:bg-control-bg-hovered",
											)}
										>
											<span className="truncate">{opt.label}</span>
											{active ? (
												<RiCheckLine className="size-14 shrink-0 text-text-default" aria-hidden />
											) : null}
										</button>
									</li>
								);
							})
						)}
					</ul>
				</div>
			) : null}
		</div>
	);
}

function MultiAutocompleteSelect({
	field,
	value,
	disabled,
	onChange,
}: {
	field: RunParamField;
	value: string | number | boolean | null;
	disabled: boolean;
	onChange: (next: string | null) => void;
}) {
	const t = useT();
	const separator = field.separator ?? ",";
	const options = field.options ?? [];
	const selected = useMemo(() => parseMultiValue(value, separator), [value, separator]);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const containerRef = useRef<HTMLDivElement>(null);
	useDismissOnOutside(open, containerRef, () => setOpen(false));

	const filtered = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (!needle) return options;
		return options.filter(
			(opt) => opt.label.toLowerCase().includes(needle) || opt.value.toLowerCase().includes(needle),
		);
	}, [options, query]);

	const toggleValue = (val: string) => {
		const next = selected.includes(val)
			? selected.filter((item) => item !== val)
			: [...selected, val];
		onChange(next.length > 0 ? next.join(separator) : null);
	};

	return (
		<div ref={containerRef} className="relative flex min-w-0 flex-col gap-6">
			{selected.length > 0 ? (
				<ul className="flex flex-wrap gap-4">
					{selected.map((val) => (
						<li
							key={val}
							className="inline-flex max-w-full items-center gap-4 rounded-full bg-control-bg-selected px-8 py-2 tr-text-metadata text-text-default"
						>
							<span className="truncate">{optionLabel(options, val)}</span>
							{!disabled ? (
								<button
									type="button"
									aria-label={t("runs.paramRemove")}
									onClick={() => toggleValue(val)}
									className="rounded-sm border-0 bg-transparent p-2 text-text-subtle hover:text-text-default"
								>
									<RiCloseLine className="size-12" aria-hidden />
								</button>
							) : null}
						</li>
					))}
				</ul>
			) : null}
			<button
				type="button"
				aria-label={field.title}
				aria-expanded={open}
				disabled={disabled}
				onClick={() => {
					setOpen((prev) => !prev);
					setQuery("");
				}}
				className={cn(
					FIELD_CLASS,
					"flex cursor-pointer items-center justify-between gap-8 text-left text-text-subtle",
				)}
			>
				<span className="min-w-0 flex-1 truncate">
					{field.placeholder ?? field.example ?? t("runs.paramSearch")}
				</span>
				<RiArrowDownSLine className="size-16 shrink-0 text-text-muted" aria-hidden />
			</button>
			{open ? (
				<div className="absolute left-0 right-0 top-full z-50 mt-4 flex max-h-240 flex-col overflow-hidden rounded-md bg-container-elevated-bg shadow-lg">
					<div className="flex items-center gap-6 border-border-muted border-b px-12 py-6">
						<RiSearchLine className="size-14 shrink-0 text-text-subtle" aria-hidden />
						<input
							value={query}
							onChange={(event) => setQuery(event.currentTarget.value)}
							placeholder={t("runs.paramSearch")}
							className="w-full min-w-0 border-0 bg-transparent text-text-default tr-text-ui placeholder:text-text-subtle focus:outline-none"
						/>
					</div>
					<ul className="min-h-0 flex-1 overflow-auto p-4">
						{filtered.length === 0 ? (
							<li className="px-8 py-6 text-text-subtle tr-text-metadata">
								{t("runs.paramNoResults")}
							</li>
						) : (
							filtered.map((opt) => {
								const active = selected.includes(opt.value);
								return (
									<li key={opt.value}>
										<button
											type="button"
											onClick={() => toggleValue(opt.value)}
											className={cn(
												"flex w-full items-center justify-between gap-8 rounded-sm border-0 px-8 py-6 text-left tr-text-ui transition-colors",
												active
													? "bg-control-bg-selected text-text-default"
													: "bg-transparent text-text-default hover:bg-control-bg-hovered",
											)}
										>
											<span className="truncate">{opt.label}</span>
											{active ? (
												<RiCheckLine className="size-14 shrink-0 text-text-default" aria-hidden />
											) : null}
										</button>
									</li>
								);
							})
						)}
					</ul>
				</div>
			) : null}
		</div>
	);
}

function PairsField({
	field,
	value,
	disabled,
	onChange,
}: {
	field: RunParamField;
	value: string | number | boolean | null;
	disabled: boolean;
	onChange: (next: string | null) => void;
}) {
	const t = useT();
	const config = field.pairs;
	const allowMultiple = config?.allowMultiple !== false;
	const displaySep = config?.displaySeparator ?? " → ";
	const fromLabel = config?.fromLabel ?? t("runs.paramFrom");
	const toLabel = config?.toLabel ?? t("runs.paramTo");
	const entries = useMemo(() => parsePairsValue(value, config), [value, config]);
	const [draftFrom, setDraftFrom] = useState("");
	const [draftTo, setDraftTo] = useState("");

	const maxReached =
		typeof config?.maxItems === "number" &&
		config.maxItems > 0 &&
		entries.length >= config.maxItems;

	const renderEndpoint = (
		label: string,
		placeholder: string | undefined,
		options: readonly RunParamOption[] | undefined,
		val: string,
		onEndpointChange: (next: string) => void,
	) =>
		options && options.length > 0 ? (
			<div className="min-w-0 flex-1">
				<AutocompleteSelect
					ariaLabel={label}
					options={options}
					value={val || null}
					placeholder={placeholder ?? label}
					disabled={disabled}
					onChange={(next) => onEndpointChange(next ?? "")}
				/>
			</div>
		) : (
			<input
				type="text"
				aria-label={label}
				value={val}
				placeholder={placeholder ?? label}
				disabled={disabled}
				onChange={(event) => onEndpointChange(event.currentTarget.value)}
				className={cn(FIELD_CLASS, "flex-1")}
			/>
		);

	if (!allowMultiple) {
		const single = entries[0] ?? { from: "", to: "" };
		return (
			<div className="flex min-w-0 flex-col gap-6 sm:flex-row sm:items-center">
				{renderEndpoint(
					fromLabel,
					config?.fromPlaceholder,
					config?.fromOptions,
					single.from,
					(next) => onChange(serializePairsValue([{ from: next, to: single.to }], config)),
				)}
				<span aria-hidden className="hidden shrink-0 text-text-subtle sm:inline">
					{displaySep}
				</span>
				{renderEndpoint(toLabel, config?.toPlaceholder, config?.toOptions, single.to, (next) =>
					onChange(serializePairsValue([{ from: single.from, to: next }], config)),
				)}
			</div>
		);
	}

	const addPair = () => {
		const from = draftFrom.trim();
		const to = draftTo.trim();
		if (!from || !to || maxReached) return;
		onChange(serializePairsValue([...entries, { from, to }], config));
		setDraftFrom("");
		setDraftTo("");
	};

	const removePair = (index: number) => {
		onChange(
			serializePairsValue(
				entries.filter((_, idx) => idx !== index),
				config,
			),
		);
	};

	return (
		<div className="flex min-w-0 flex-col gap-6">
			{entries.length > 0 ? (
				<ul className="flex flex-wrap gap-4">
					{entries.map((entry, idx) => {
						const fromText = optionLabel(config?.fromOptions, entry.from);
						const toText = optionLabel(config?.toOptions, entry.to);
						return (
							<li
								key={`${entry.from}-${entry.to}-${idx}`}
								className="inline-flex max-w-full items-center gap-4 rounded-full bg-control-bg-selected px-8 py-2 tr-text-metadata text-text-default"
							>
								<span className="truncate">{`${fromText}${displaySep}${toText}`}</span>
								{!disabled ? (
									<button
										type="button"
										aria-label={t("runs.paramRemove")}
										onClick={() => removePair(idx)}
										className="rounded-sm border-0 bg-transparent p-2 text-text-subtle hover:text-text-default"
									>
										<RiCloseLine className="size-12" aria-hidden />
									</button>
								) : null}
							</li>
						);
					})}
				</ul>
			) : null}
			<div className="flex min-w-0 flex-col gap-6 sm:flex-row sm:items-center">
				{renderEndpoint(
					fromLabel,
					config?.fromPlaceholder,
					config?.fromOptions,
					draftFrom,
					setDraftFrom,
				)}
				<span aria-hidden className="hidden shrink-0 text-text-subtle sm:inline">
					{displaySep}
				</span>
				{renderEndpoint(toLabel, config?.toPlaceholder, config?.toOptions, draftTo, setDraftTo)}
				<Button
					type="button"
					variant="ghost"
					size="s"
					iconLeft={RiAddLine}
					disabled={disabled || maxReached || !draftFrom.trim() || !draftTo.trim()}
					onClick={addPair}
					className="shrink-0 self-start sm:self-center"
				>
					{t("runs.paramAddPair")}
				</Button>
			</div>
		</div>
	);
}

function renderControl(
	field: RunParamField,
	value: string | number | boolean | null,
	disabled: boolean,
	onChange: (next: string | number | boolean | null) => void,
) {
	if (field.type === "multiselect") {
		return (
			<MultiAutocompleteSelect
				field={field}
				value={value}
				disabled={disabled}
				onChange={onChange}
			/>
		);
	}
	if (field.type === "pairs") {
		return <PairsField field={field} value={value} disabled={disabled} onChange={onChange} />;
	}
	if (
		field.type === "autocomplete" ||
		(field.type === "select" &&
			(field.searchable === true ||
				(field.searchable !== false && (field.options?.length ?? 0) > 6)))
	) {
		return (
			<AutocompleteSelect
				ariaLabel={field.title}
				options={field.options ?? []}
				value={value === null ? null : String(value)}
				placeholder={field.placeholder ?? field.example}
				disabled={disabled}
				required={field.required}
				onChange={onChange}
			/>
		);
	}
	if (field.type === "select") {
		return (
			<select
				aria-label={field.title}
				value={value === null ? "" : String(value)}
				disabled={disabled}
				onChange={(event) => {
					const next = event.currentTarget.value;
					onChange(next === "" ? null : next);
				}}
				className={cn(FIELD_CLASS, "cursor-pointer")}
			>
				{!field.required ? <option value="">{field.placeholder ?? "—"}</option> : null}
				{(field.options ?? []).map((opt) => (
					<option key={opt.value} value={opt.value}>
						{opt.label}
					</option>
				))}
			</select>
		);
	}
	if (field.type === "boolean") {
		return (
			<label className="inline-flex cursor-pointer items-center gap-8 text-text-default tr-text-ui">
				<input
					type="checkbox"
					checked={Boolean(value)}
					disabled={disabled}
					onChange={(event) => onChange(event.currentTarget.checked)}
					className="size-16 rounded-xs accent-primary"
				/>
				<span>{field.title}</span>
			</label>
		);
	}
	if (field.type === "textarea") {
		return (
			<textarea
				aria-label={field.title}
				value={value === null ? "" : String(value)}
				placeholder={field.placeholder ?? field.example}
				disabled={disabled}
				rows={3}
				onChange={(event) => onChange(event.currentTarget.value || null)}
				className="w-full min-w-0 resize-y rounded-md border-0 bg-control-bg px-12 py-8 text-text-default tr-code-text-small placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring"
			/>
		);
	}
	return (
		<input
			type={field.type === "number" ? "number" : field.type === "secret" ? "password" : "text"}
			aria-label={field.title}
			value={value === null ? "" : String(value)}
			placeholder={field.placeholder ?? field.example}
			disabled={disabled}
			onChange={(event) => {
				const raw = event.currentTarget.value;
				if (raw === "") {
					onChange(null);
				} else if (field.type === "number") {
					const num = Number(raw);
					onChange(Number.isFinite(num) ? num : null);
				} else {
					onChange(raw);
				}
			}}
			className={FIELD_CLASS}
		/>
	);
}

export function RunParamsForm({
	schema,
	values,
	disabled = false,
	onChange,
}: {
	schema: RunParamsSchema;
	values: RunParamValues;
	disabled?: boolean;
	onChange: (next: RunParamValues) => void;
}) {
	const visibleFields = schema.fields.filter((field) =>
		isRunParamVisible(field, values, schema.fields),
	);
	return (
		<div data-testid="run-params-form" className="flex min-w-0 flex-col gap-8">
			{schema.title ? <h4 className="tr-title-compact text-text-default">{schema.title}</h4> : null}
			{schema.description ? (
				<p className="text-text-muted tr-text-metadata">{schema.description}</p>
			) : null}
			{visibleFields.map((field) => {
				const value = values[field.key] ?? null;
				return (
					<div key={field.key} className="flex min-w-0 flex-col gap-4">
						{field.type !== "boolean" ? (
							<div className="flex items-baseline justify-between gap-8">
								<span className="text-text-default tr-text-metadata">
									{field.title}
									{field.required ? <span className="ml-4 text-feedback-error">*</span> : null}
								</span>
								{field.example ? (
									<span className="truncate text-text-subtle tr-code-text-small">
										{field.example}
									</span>
								) : null}
							</div>
						) : null}
						{renderControl(field, value, disabled, (next) =>
							onChange({ ...values, [field.key]: next }),
						)}
						{field.description ? (
							<span className="text-text-subtle tr-text-metadata">{field.description}</span>
						) : null}
					</div>
				);
			})}
		</div>
	);
}
