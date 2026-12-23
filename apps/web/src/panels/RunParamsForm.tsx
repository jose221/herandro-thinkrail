import type { RunParamField, RunParamsSchema } from "@thinkrail/contracts";
import { cn } from "@thinkrail/ui/utils";

const FIELD_CLASS =
	"h-32 w-full min-w-0 rounded-md border-0 bg-control-bg px-12 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring";

export type RunParamValues = Record<string, string | number | boolean | null>;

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

function renderControl(
	field: RunParamField,
	value: string | number | boolean | null,
	disabled: boolean,
	onChange: (next: string | number | boolean | null) => void,
) {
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
	return (
		<div data-testid="run-params-form" className="flex min-w-0 flex-col gap-8">
			{schema.title ? <h4 className="tr-title-compact text-text-default">{schema.title}</h4> : null}
			{schema.description ? (
				<p className="text-text-muted tr-text-metadata">{schema.description}</p>
			) : null}
			{schema.fields.map((field) => {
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
