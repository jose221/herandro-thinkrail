import { RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiFileCopyLine } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useMemo, useState } from "react";
import { copyText } from "../lib";
import { toast } from "../store";

export type JsonValueType = "string" | "number" | "boolean" | "null" | "array" | "object";

export type JsonTokenKind = "key" | "string" | "number" | "boolean" | "null" | "punct" | "plain";

export interface JsonToken {
	kind: JsonTokenKind;
	text: string;
}

export interface JsonArrayPath {
	path: string;
	count: number;
	rows: Record<string, unknown>[];
}

export type JsonTableData =
	| { kind: "array"; columns: string[]; rows: Record<string, unknown>[] }
	| { kind: "object"; entries: Array<{ key: string; type: JsonValueType; value: unknown }> }
	| { kind: "list"; items: Array<{ index: number; type: JsonValueType; value: unknown }> };

const MAX_AUTO_PRETTY_CHARS = 512 * 1024;
const MAX_TABLE_ROWS = 200;
const MAX_ARRAY_PATHS = 12;

export function jsonValueType(value: unknown): JsonValueType {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	const kind = typeof value;
	if (kind === "string" || kind === "number" || kind === "boolean") return kind;
	return "object";
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function tryParseJson(
	body: string,
): { ok: true; value: unknown; formatted: string } | { ok: false } {
	const trimmed = body.trim();
	if (!trimmed || trimmed.length > MAX_AUTO_PRETTY_CHARS) return { ok: false };
	const first = trimmed[0];
	if (
		first !== "{" &&
		first !== "[" &&
		first !== '"' &&
		first !== "t" &&
		first !== "f" &&
		first !== "n" &&
		first !== "-" &&
		(first === undefined || first < "0" || first > "9")
	) {
		return { ok: false };
	}
	try {
		const value: unknown = JSON.parse(trimmed);
		return { ok: true, value, formatted: JSON.stringify(value, null, 2) ?? trimmed };
	} catch {
		return { ok: false };
	}
}

function isObjectRowArray(value: unknown): value is Record<string, unknown>[] {
	return Array.isArray(value) && value.length > 0 && value.every((item) => isPlainObject(item));
}

export function findObjectArrayPaths(root: unknown): JsonArrayPath[] {
	const found: JsonArrayPath[] = [];
	const visit = (node: unknown, path: string, depth: number) => {
		if (found.length >= MAX_ARRAY_PATHS || depth > 3) return;
		if (isObjectRowArray(node)) {
			found.push({ path: path || "$", count: node.length, rows: node });
			return;
		}
		if (isPlainObject(node)) {
			for (const [key, child] of Object.entries(node)) {
				const nextPath = path ? `${path}.${key}` : key;
				visit(child, nextPath, depth + 1);
				if (found.length >= MAX_ARRAY_PATHS) return;
			}
		} else if (Array.isArray(node)) {
			for (let i = 0; i < Math.min(node.length, 3); i += 1) {
				visit(node[i], `${path}[${i}]`, depth + 1);
				if (found.length >= MAX_ARRAY_PATHS) return;
			}
		}
	};
	visit(root, "", 0);
	return found;
}

export function extractTableData(value: unknown): JsonTableData | null {
	if (isObjectRowArray(value)) {
		const columnSet = new Set<string>();
		const slice = value.slice(0, MAX_TABLE_ROWS);
		for (const row of slice) {
			for (const key of Object.keys(row)) columnSet.add(key);
		}
		return { kind: "array", columns: [...columnSet], rows: slice };
	}
	if (isPlainObject(value)) {
		const entries = Object.entries(value).map(([key, item]) => ({
			key,
			type: jsonValueType(item),
			value: item,
		}));
		return { kind: "object", entries };
	}
	if (Array.isArray(value)) {
		const items = value.slice(0, MAX_TABLE_ROWS).map((item, index) => ({
			index,
			type: jsonValueType(item),
			value: item,
		}));
		return { kind: "list", items };
	}
	return null;
}

export function formatJsonCellPreview(value: unknown): string {
	if (value === null) return "null";
	if (value === undefined) return "";
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	if (Array.isArray(value)) return `[${value.length}]`;
	if (isPlainObject(value)) return `{${Object.keys(value).length}}`;
	return String(value);
}

export function tokenizeJsonLine(line: string): JsonToken[] {
	const tokens: JsonToken[] = [];
	let i = 0;
	const len = line.length;
	while (i < len) {
		const ch = line[i] ?? "";
		if (ch === " " || ch === "\t") {
			let end = i + 1;
			while (end < len && (line[end] === " " || line[end] === "\t")) end += 1;
			tokens.push({ kind: "plain", text: line.slice(i, end) });
			i = end;
			continue;
		}
		if (ch === '"') {
			let end = i + 1;
			while (end < len) {
				const c = line[end];
				if (c === "\\") {
					end += 2;
					continue;
				}
				if (c === '"') {
					end += 1;
					break;
				}
				end += 1;
			}
			let probe = end;
			while (probe < len && (line[probe] === " " || line[probe] === "\t")) probe += 1;
			const isKey = line[probe] === ":";
			tokens.push({ kind: isKey ? "key" : "string", text: line.slice(i, end) });
			i = end;
			continue;
		}
		if (ch === "{" || ch === "}" || ch === "[" || ch === "]" || ch === ":" || ch === ",") {
			tokens.push({ kind: "punct", text: ch });
			i += 1;
			continue;
		}
		if (ch === "-" || (ch >= "0" && ch <= "9")) {
			let end = i + 1;
			while (end < len) {
				const nextCh = line[end] ?? "";
				if (
					(nextCh >= "0" && nextCh <= "9") ||
					nextCh === "." ||
					nextCh === "e" ||
					nextCh === "E" ||
					nextCh === "+" ||
					nextCh === "-"
				) {
					end += 1;
				} else {
					break;
				}
			}
			tokens.push({ kind: "number", text: line.slice(i, end) });
			i = end;
			continue;
		}
		if (line.startsWith("true", i)) {
			tokens.push({ kind: "boolean", text: "true" });
			i += 4;
			continue;
		}
		if (line.startsWith("false", i)) {
			tokens.push({ kind: "boolean", text: "false" });
			i += 5;
			continue;
		}
		if (line.startsWith("null", i)) {
			tokens.push({ kind: "null", text: "null" });
			i += 4;
			continue;
		}
		tokens.push({ kind: "plain", text: ch });
		i += 1;
	}
	return tokens;
}

function tokenClass(kind: JsonTokenKind): string {
	switch (kind) {
		case "key":
			return "text-series-1";
		case "string":
			return "text-series-7";
		case "number":
			return "text-series-2";
		case "boolean":
			return "text-series-3";
		case "null":
			return "text-text-subtle italic";
		case "punct":
			return "text-text-muted";
		default:
			return "text-text-default";
	}
}

function valueTypeClass(type: JsonValueType): string {
	switch (type) {
		case "string":
			return "text-series-7";
		case "number":
			return "text-series-2";
		case "boolean":
			return "text-series-3";
		case "null":
			return "text-text-subtle italic";
		case "array":
			return "text-series-1";
		case "object":
			return "text-series-4";
	}
}

function valueTypeBadgeClass(type: JsonValueType): string {
	switch (type) {
		case "string":
			return "text-series-7";
		case "number":
			return "text-series-2";
		case "boolean":
			return "text-series-3";
		case "null":
			return "text-text-subtle";
		case "array":
			return "text-series-1";
		case "object":
			return "text-series-4";
	}
}

function matchesSearch(needle: string, key: string, value: unknown): boolean {
	if (!needle) return true;
	if (key.toLowerCase().includes(needle)) return true;
	if (typeof value === "string") return value.toLowerCase().includes(needle);
	if (typeof value === "number" || typeof value === "boolean") {
		return String(value).toLowerCase().includes(needle);
	}
	if (value === null) return "null".includes(needle);
	if (isPlainObject(value)) {
		return Object.entries(value).some(([k, v]) => matchesSearch(needle, k, v));
	}
	if (Array.isArray(value)) {
		return value.some((item, idx) => matchesSearch(needle, String(idx), item));
	}
	return false;
}

export function PrettyJsonView({ formatted }: { formatted: string }) {
	const lines = useMemo(() => formatted.split("\n"), [formatted]);
	return (
		<div
			data-testid="requests-json-pretty"
			className="max-h-[26rem] min-w-0 overflow-auto rounded-sm bg-sunken p-8"
		>
			{lines.map((line, index) => {
				const tokens = tokenizeJsonLine(line);
				return (
					<div
						key={`${index}-${line.slice(0, 12)}`}
						className="flex min-w-0 gap-8 rounded-xs px-4 py-2 transition-colors hover:bg-control-bg-hovered"
					>
						<span
							aria-hidden="true"
							className="w-28 shrink-0 select-none text-right tr-code-text text-text-subtle"
						>
							{index + 1}
						</span>
						<pre className="min-w-0 whitespace-pre-wrap break-words tr-code-text">
							{tokens.map((token, tokenIdx) => (
								<span key={tokenIdx} className={tokenClass(token.kind)}>
									{token.text}
								</span>
							))}
						</pre>
					</div>
				);
			})}
		</div>
	);
}

function JsonTreeNode({
	label,
	value,
	depth,
	expandAllVersion,
	collapseAllVersion,
	needle,
}: {
	label: string | null;
	value: unknown;
	depth: number;
	expandAllVersion: number;
	collapseAllVersion: number;
	needle: string;
}) {
	const t = useT();
	const type = jsonValueType(value);
	const isContainer = type === "object" || type === "array";
	const [open, setOpen] = useState(depth < 2);
	const [lastExpand, setLastExpand] = useState(expandAllVersion);
	const [lastCollapse, setLastCollapse] = useState(collapseAllVersion);
	const [copied, setCopied] = useState(false);

	if (expandAllVersion !== lastExpand) {
		setLastExpand(expandAllVersion);
		setOpen(true);
	}
	if (collapseAllVersion !== lastCollapse) {
		setLastCollapse(collapseAllVersion);
		setOpen(depth === 0);
	}

	const copyNodeValue = async () => {
		const text =
			typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? String(value));
		const ok = await copyText(text);
		if (ok) {
			setCopied(true);
			toast.success(t("requests.copiedValue"));
			setTimeout(() => setCopied(false), 1200);
		}
	};

	if (!isContainer) {
		if (needle && !matchesSearch(needle, label ?? "", value)) return null;
		const display =
			type === "string" ? `"${String(value)}"` : value === null ? "null" : String(value);
		return (
			<div className="group flex min-w-0 items-baseline gap-4 rounded-xs px-4 py-2 transition-colors hover:bg-control-bg-hovered">
				{label !== null ? (
					<>
						<span className="shrink-0 tr-code-text text-series-1">{label}</span>
						<span className="shrink-0 tr-code-text text-text-muted">:</span>
					</>
				) : null}
				<span className={cn("min-w-0 break-all tr-code-text", valueTypeClass(type))}>
					{display}
				</span>
				<span className="ml-auto shrink-0 rounded-xs bg-control-bg px-4 py-2 tr-text-metadata text-text-subtle opacity-0 transition-opacity group-hover:opacity-100">
					{type}
				</span>
				<button
					type="button"
					aria-label={t("requests.copyValue")}
					title={t("requests.copyValue")}
					onClick={() => void copyNodeValue()}
					className="shrink-0 rounded-xs p-2 text-text-subtle opacity-0 transition-opacity hover:bg-control-bg hover:text-text-default group-hover:opacity-100"
				>
					{copied ? (
						<RiCheckLine className="size-12 text-feedback-success" />
					) : (
						<RiFileCopyLine className="size-12" />
					)}
				</button>
			</div>
		);
	}

	const entries: Array<[string, unknown]> = Array.isArray(value)
		? value.map((item, idx) => [String(idx), item])
		: Object.entries(value as Record<string, unknown>);
	const visibleEntries = needle ? entries.filter(([k, v]) => matchesSearch(needle, k, v)) : entries;
	if (needle && visibleEntries.length === 0 && !label?.toLowerCase().includes(needle)) {
		return null;
	}
	const effectiveOpen = needle ? true : open;
	const summary = Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`;

	return (
		<div className="min-w-0">
			<div className="group flex min-w-0 items-center gap-4 rounded-xs px-4 py-2 transition-colors hover:bg-control-bg-hovered">
				<button
					type="button"
					onClick={() => setOpen((current) => !current)}
					className="flex min-w-0 items-center gap-4 text-left"
				>
					{effectiveOpen ? (
						<RiArrowDownSLine className="size-14 shrink-0 text-text-muted" />
					) : (
						<RiArrowRightSLine className="size-14 shrink-0 text-text-muted" />
					)}
					{label !== null ? (
						<>
							<span className="shrink-0 tr-code-text text-series-1">{label}</span>
							<span className="shrink-0 tr-code-text text-text-muted">:</span>
						</>
					) : null}
					<span className={cn("shrink-0 tr-code-text", valueTypeClass(type))}>{summary}</span>
				</button>
				<button
					type="button"
					aria-label={t("requests.copyValue")}
					title={t("requests.copyValue")}
					onClick={() => void copyNodeValue()}
					className="ml-auto shrink-0 rounded-xs p-2 text-text-subtle opacity-0 transition-opacity hover:bg-control-bg hover:text-text-default group-hover:opacity-100"
				>
					{copied ? (
						<RiCheckLine className="size-12 text-feedback-success" />
					) : (
						<RiFileCopyLine className="size-12" />
					)}
				</button>
			</div>
			{effectiveOpen ? (
				<div className="ml-12 border-border-muted border-l pl-8">
					{visibleEntries.length === 0 ? (
						<span className="px-4 py-2 tr-code-text text-text-subtle">
							{Array.isArray(value) ? "[]" : "{}"}
						</span>
					) : (
						visibleEntries.map(([key, child]) => (
							<JsonTreeNode
								key={key}
								label={key}
								value={child}
								depth={depth + 1}
								expandAllVersion={expandAllVersion}
								collapseAllVersion={collapseAllVersion}
								needle={needle}
							/>
						))
					)}
				</div>
			) : null}
		</div>
	);
}

export function JsonTreeView({ value }: { value: unknown }) {
	const t = useT();
	const [search, setSearch] = useState("");
	const [expandAllVersion, setExpandAllVersion] = useState(0);
	const [collapseAllVersion, setCollapseAllVersion] = useState(0);
	const needle = search.trim().toLowerCase();

	return (
		<div data-testid="requests-json-tree" className="flex min-w-0 flex-col gap-6">
			<div className="flex min-w-0 flex-wrap items-center gap-4">
				<input
					type="text"
					value={search}
					onChange={(event) => setSearch(event.currentTarget.value)}
					placeholder={t("requests.filterResponse")}
					aria-label={t("requests.filterResponse")}
					className="min-h-24 min-w-0 flex-1 rounded-md border-0 bg-control-bg px-8 tr-text-metadata text-text-default placeholder:text-text-subtle hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring"
				/>
				<Button variant="ghost" size="s" onClick={() => setExpandAllVersion((v) => v + 1)}>
					{t("requests.expandAll")}
				</Button>
				<Button variant="ghost" size="s" onClick={() => setCollapseAllVersion((v) => v + 1)}>
					{t("requests.collapseAll")}
				</Button>
			</div>
			<div className="max-h-[26rem] min-w-0 overflow-auto rounded-sm bg-sunken p-8">
				<JsonTreeNode
					label={null}
					value={value}
					depth={0}
					expandAllVersion={expandAllVersion}
					collapseAllVersion={collapseAllVersion}
					needle={needle}
				/>
			</div>
		</div>
	);
}

export function JsonTableView({ value }: { value: unknown }) {
	const t = useT();
	const [search, setSearch] = useState("");
	const [selectedPath, setSelectedPath] = useState<string>("__root__");
	const [drilled, setDrilled] = useState<{ label: string; value: unknown } | null>(null);
	const needle = search.trim().toLowerCase();

	const arrayPaths = useMemo(() => findObjectArrayPaths(value), [value]);

	const activeValue = useMemo(() => {
		if (drilled) return drilled.value;
		if (selectedPath === "__root__") return value;
		const match = arrayPaths.find((item) => item.path === selectedPath);
		return match ? match.rows : value;
	}, [arrayPaths, drilled, selectedPath, value]);

	const table = useMemo(() => extractTableData(activeValue), [activeValue]);

	const copyCell = async (cellValue: unknown) => {
		const text =
			typeof cellValue === "string"
				? cellValue
				: (JSON.stringify(cellValue, null, 2) ?? String(cellValue));
		if (await copyText(text)) toast.success(t("requests.copiedValue"));
	};

	if (!table) {
		return (
			<div className="rounded-sm bg-sunken p-8 tr-code-text text-text-muted">
				{t("requests.tableUnsupported")}
			</div>
		);
	}

	return (
		<div data-testid="requests-json-table" className="flex min-w-0 flex-col gap-6">
			<div className="flex min-w-0 flex-wrap items-center gap-4">
				<input
					type="text"
					value={search}
					onChange={(event) => setSearch(event.currentTarget.value)}
					placeholder={t("requests.filterResponse")}
					aria-label={t("requests.filterResponse")}
					className="min-h-24 min-w-0 flex-1 rounded-md border-0 bg-control-bg px-8 tr-text-metadata text-text-default placeholder:text-text-subtle hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring"
				/>
				{drilled ? (
					<Button variant="ghost" size="s" onClick={() => setDrilled(null)}>
						{t("requests.backToTable")}
					</Button>
				) : null}
			</div>

			{!drilled && arrayPaths.length > 0 ? (
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<button
						type="button"
						onClick={() => setSelectedPath("__root__")}
						className={cn(
							"rounded-sm px-6 py-2 tr-text-metadata transition-colors",
							selectedPath === "__root__"
								? "bg-control-bg text-text-default"
								: "text-text-subtle hover:bg-control-bg-hovered hover:text-text-default",
						)}
					>
						{t("requests.tableRoot")}
					</button>
					{arrayPaths.map((item) => (
						<button
							key={item.path}
							type="button"
							onClick={() => setSelectedPath(item.path)}
							className={cn(
								"rounded-sm px-6 py-2 tr-code-text transition-colors",
								selectedPath === item.path
									? "bg-control-bg text-primary"
									: "text-text-subtle hover:bg-control-bg-hovered hover:text-text-default",
							)}
						>
							{item.path} ({item.count})
						</button>
					))}
				</div>
			) : null}

			{drilled ? <p className="tr-code-text text-text-muted">{drilled.label}</p> : null}

			<div className="max-h-[26rem] min-w-0 overflow-auto rounded-sm bg-sunken">
				{table.kind === "object" ? (
					<table className="w-full border-collapse text-left">
						<thead className="sticky top-0 bg-container-elevated-bg">
							<tr className="border-border-muted border-b">
								<th className="px-8 py-4 tr-text-metadata text-text-muted">
									{t("requests.columnKey")}
								</th>
								<th className="px-8 py-4 tr-text-metadata text-text-muted">
									{t("requests.columnType")}
								</th>
								<th className="px-8 py-4 tr-text-metadata text-text-muted">
									{t("requests.columnValue")}
								</th>
							</tr>
						</thead>
						<tbody>
							{table.entries
								.filter((entry) => matchesSearch(needle, entry.key, entry.value))
								.map((entry) => {
									const isNested = entry.type === "object" || entry.type === "array";
									return (
										<tr
											key={entry.key}
											className="border-border-muted border-b transition-colors hover:bg-control-bg-hovered"
										>
											<td className="align-top px-8 py-4 tr-code-text text-series-1">
												{entry.key}
											</td>
											<td className="align-top px-8 py-4">
												<span
													className={cn(
														"rounded-xs bg-control-bg px-4 py-2 tr-text-metadata",
														valueTypeBadgeClass(entry.type),
													)}
												>
													{entry.type}
												</span>
											</td>
											<td className="align-top px-8 py-4">
												{isNested ? (
													<button
														type="button"
														onClick={() => setDrilled({ label: entry.key, value: entry.value })}
														className={cn(
															"rounded-xs bg-control-bg px-6 py-2 tr-code-text transition-colors hover:bg-control-bg-hovered",
															valueTypeClass(entry.type),
														)}
													>
														{formatJsonCellPreview(entry.value)}
													</button>
												) : (
													<button
														type="button"
														onClick={() => void copyCell(entry.value)}
														title={t("requests.copyValue")}
														className={cn(
															"break-all text-left tr-code-text",
															valueTypeClass(entry.type),
														)}
													>
														{formatJsonCellPreview(entry.value)}
													</button>
												)}
											</td>
										</tr>
									);
								})}
						</tbody>
					</table>
				) : null}

				{table.kind === "array" ? (
					<table className="w-full border-collapse text-left">
						<thead className="sticky top-0 bg-container-elevated-bg">
							<tr className="border-border-muted border-b">
								<th className="px-6 py-4 tr-text-metadata text-text-subtle">#</th>
								{table.columns.map((column) => (
									<th
										key={column}
										className="whitespace-nowrap px-8 py-4 tr-code-text text-series-1"
									>
										{column}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{table.rows
								.map((row, idx) => ({ row, idx }))
								.filter(({ row, idx }) => matchesSearch(needle, String(idx), row))
								.map(({ row, idx }) => (
									<tr
										key={idx}
										className="border-border-muted border-b transition-colors hover:bg-control-bg-hovered"
									>
										<td className="align-top px-6 py-4 tr-code-text text-text-subtle">{idx}</td>
										{table.columns.map((column) => {
											const cell = row[column];
											const cellType = jsonValueType(cell);
											const isNested = cellType === "object" || cellType === "array";
											return (
												<td key={column} className="align-top px-8 py-4">
													{cell === undefined ? (
														<span className="tr-code-text text-text-subtle">—</span>
													) : isNested ? (
														<button
															type="button"
															onClick={() =>
																setDrilled({ label: `[${idx}].${column}`, value: cell })
															}
															className={cn(
																"rounded-xs bg-control-bg px-6 py-2 tr-code-text transition-colors hover:bg-control-bg-hovered",
																valueTypeClass(cellType),
															)}
														>
															{formatJsonCellPreview(cell)}
														</button>
													) : (
														<button
															type="button"
															onClick={() => void copyCell(cell)}
															title={t("requests.copyValue")}
															className={cn(
																"max-w-[20rem] break-words text-left tr-code-text",
																valueTypeClass(cellType),
															)}
														>
															{formatJsonCellPreview(cell)}
														</button>
													)}
												</td>
											);
										})}
									</tr>
								))}
						</tbody>
					</table>
				) : null}

				{table.kind === "list" ? (
					<table className="w-full border-collapse text-left">
						<thead className="sticky top-0 bg-container-elevated-bg">
							<tr className="border-border-muted border-b">
								<th className="px-6 py-4 tr-text-metadata text-text-subtle">#</th>
								<th className="px-8 py-4 tr-text-metadata text-text-muted">
									{t("requests.columnType")}
								</th>
								<th className="px-8 py-4 tr-text-metadata text-text-muted">
									{t("requests.columnValue")}
								</th>
							</tr>
						</thead>
						<tbody>
							{table.items
								.filter((item) => matchesSearch(needle, String(item.index), item.value))
								.map((item) => (
									<tr
										key={item.index}
										className="border-border-muted border-b transition-colors hover:bg-control-bg-hovered"
									>
										<td className="px-6 py-4 tr-code-text text-text-subtle">{item.index}</td>
										<td className="px-8 py-4">
											<span
												className={cn(
													"rounded-xs bg-control-bg px-4 py-2 tr-text-metadata",
													valueTypeBadgeClass(item.type),
												)}
											>
												{item.type}
											</span>
										</td>
										<td className="px-8 py-4">
											<button
												type="button"
												onClick={() => void copyCell(item.value)}
												title={t("requests.copyValue")}
												className={cn(
													"break-all text-left tr-code-text",
													valueTypeClass(item.type),
												)}
											>
												{formatJsonCellPreview(item.value)}
											</button>
										</td>
									</tr>
								))}
						</tbody>
					</table>
				) : null}
			</div>
		</div>
	);
}
