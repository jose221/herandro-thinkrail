import {
	RiAddLine,
	RiBugLine,
	RiCodeSSlashLine,
	RiDeleteBinLine,
	RiFileCopyLine,
	RiPlayLine,
} from "@remixicon/react";
import type { DebugAdapterKind, DebugConfiguration, DebugRequestKind } from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@thinkrail/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@thinkrail/ui/dropdown-menu";
import { Switch } from "@thinkrail/ui/switch";
import { cn } from "@thinkrail/ui/utils";
import { useEffect, useState } from "react";
import { EMPTY_WORKSPACE_DEBUG_STATE, useAppStore } from "../store";
import {
	launchWorkspaceRunOrDebug,
	openDebugJsonInTab,
	saveWorkspaceDebugConfigs,
} from "./debugActions";

const INPUT_CLASS =
	"min-h-28 w-full min-w-0 rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus-visible:border-control-border-active focus-visible:focus-ring";

const DEFAULT_TEMPLATE: Omit<DebugConfiguration, "id"> = {
	name: "TypeScript",
	type: "typescript",
	request: "launch",
	program: "src/index.ts",
};

const TEMPLATES: ReadonlyArray<{ labelKey: MessageKey; config: Omit<DebugConfiguration, "id"> }> = [
	{
		labelKey: "debug.template.typescript",
		config: DEFAULT_TEMPLATE,
	},
	{
		labelKey: "debug.template.bun",
		config: { name: "Bun Script", type: "bun", request: "launch", program: "src/index.ts" },
	},
	{
		labelKey: "debug.template.node",
		config: { name: "Node.js", type: "node", request: "launch", program: "index.js" },
	},
	{
		labelKey: "debug.template.dotnet",
		config: {
			name: ".NET Core App",
			type: "dotnet",
			request: "launch",
			program: "App.csproj",
		},
	},
	{
		labelKey: "debug.template.php",
		config: { name: "PHP Script (Xdebug)", type: "php", request: "launch", program: "index.php" },
	},
	{
		labelKey: "debug.template.phpListen",
		config: {
			name: "PHP Xdebug Listen (:9003)",
			type: "php",
			request: "attach",
			host: "127.0.0.1",
			port: 9003,
		},
	},
	{
		labelKey: "debug.template.python",
		config: { name: "Python File", type: "python", request: "launch", program: "main.py" },
	},
	{
		labelKey: "debug.template.go",
		config: { name: "Go Main", type: "go", request: "launch", program: "." },
	},
	{
		labelKey: "debug.template.rust",
		config: { name: "Rust Binary", type: "rust", request: "launch", program: "target/debug/app" },
	},
	{
		labelKey: "debug.template.java",
		config: { name: "Java / Gradle", type: "java", request: "launch", command: "./gradlew run" },
	},
	{
		labelKey: "debug.template.ruby",
		config: { name: "Ruby Script", type: "ruby", request: "launch", program: "app.rb" },
	},
	{
		labelKey: "debug.template.dap",
		config: {
			name: "Custom DAP",
			type: "dap",
			request: "launch",
			adapterCommand: "lldb-dap",
			program: "",
		},
	},
	{
		labelKey: "debug.template.shell",
		config: { name: "Shell Script", type: "shell", request: "launch", command: "npm test" },
	},
];

const ADAPTER_OPTIONS: readonly DebugAdapterKind[] = [
	"typescript",
	"bun",
	"node",
	"dotnet",
	"php",
	"python",
	"go",
	"rust",
	"java",
	"ruby",
	"lldb",
	"dap",
	"shell",
];

function makeConfigId(name: string): string {
	return `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "config"}-${Math.random().toString(36).slice(2, 7)}`;
}

export function RunDebugConfigDialog({ workspaceId }: { workspaceId: string | null }) {
	const t = useT();
	const open = useAppStore((s) => s.debugConfigDialogOpen);
	const savedConfigs = useAppStore(
		(s) =>
			(workspaceId ? s.debugByWorkspace[workspaceId] : undefined)?.configs ??
			EMPTY_WORKSPACE_DEBUG_STATE.configs,
	);
	const [drafts, setDrafts] = useState<DebugConfiguration[]>([]);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!open) return;
		const copy = savedConfigs.map((cfg) => ({
			...cfg,
			...(cfg.args ? { args: [...cfg.args] } : {}),
		}));
		setDrafts(copy);
		setSelectedId(copy[0]?.id ?? null);
	}, [open, savedConfigs]);

	if (!workspaceId) return null;

	const active = drafts.find((cfg) => cfg.id === selectedId) ?? null;

	const updateActive = (patch: Partial<DebugConfiguration>) => {
		if (!active) return;
		setDrafts((prev) =>
			prev.map((cfg) => {
				if (cfg.id !== active.id) return cfg;
				const { detected: _detected, ...rest } = cfg;
				return { ...rest, ...patch };
			}),
		);
	};

	const addTemplate = (tpl: Omit<DebugConfiguration, "id">) => {
		const created: DebugConfiguration = { ...tpl, id: makeConfigId(tpl.name) };
		setDrafts((prev) => [...prev, created]);
		setSelectedId(created.id);
	};

	const duplicateActive = () => {
		if (!active) return;
		const { detected: _detected, ...rest } = active;
		const copy: DebugConfiguration = {
			...rest,
			id: makeConfigId(`${active.name}-copy`),
			name: `${active.name} Copy`,
		};
		setDrafts((prev) => [...prev, copy]);
		setSelectedId(copy.id);
	};

	const deleteActive = () => {
		if (!active) return;
		setDrafts((prev) => {
			const next = prev.filter((cfg) => cfg.id !== active.id);
			setSelectedId(next[0]?.id ?? null);
			return next;
		});
	};

	const persist = async (): Promise<boolean> => {
		const toSave = drafts.filter((cfg) => !cfg.detected);
		const hadSaved = savedConfigs.some((cfg) => !cfg.detected);
		if (toSave.length === 0 && !hadSaved) {
			return true;
		}
		setSaving(true);
		try {
			const ok = await saveWorkspaceDebugConfigs(workspaceId, toSave);
			setSaving(false);
			return ok;
		} catch (error) {
			setSaving(false);
			throw error;
		}
	};

	const close = () => useAppStore.getState().setDebugConfigDialogOpen(false);

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => useAppStore.getState().setDebugConfigDialogOpen(next)}
		>
			<DialogContent
				data-testid="run-debug-config-dialog"
				className="flex h-[min(36rem,calc(100dvh-48px))] w-[min(52rem,calc(100vw-32px))] max-w-none flex-col gap-0 overflow-hidden p-0"
			>
				<DialogHeader className="shrink-0 border-border-default border-b px-16 py-12">
					<DialogTitle>{t("debug.config.editTitle")}</DialogTitle>
				</DialogHeader>

				<div className="flex min-h-0 flex-1">
					<aside className="flex w-[15rem] shrink-0 flex-col border-border-default border-r bg-container-sidebar-bg">
						<div className="flex items-center gap-4 border-border-default border-b px-8 py-6">
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<IconButton
										variant="ghost"
										size="s"
										icon={RiAddLine}
										label={t("debug.addConfig")}
										tooltip={t("debug.addConfig")}
										data-testid="debug-config-add"
									/>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="start">
									{TEMPLATES.map((tpl) => (
										<DropdownMenuItem key={tpl.labelKey} onSelect={() => addTemplate(tpl.config)}>
											{t(tpl.labelKey)}
										</DropdownMenuItem>
									))}
								</DropdownMenuContent>
							</DropdownMenu>
							<IconButton
								variant="ghost"
								size="s"
								icon={RiDeleteBinLine}
								label={t("debug.config.delete")}
								disabled={!active}
								onClick={deleteActive}
							/>
							<IconButton
								variant="ghost"
								size="s"
								icon={RiFileCopyLine}
								label={t("debug.config.duplicate")}
								disabled={!active}
								onClick={duplicateActive}
							/>
						</div>

						<div className="min-h-0 flex-1 overflow-y-auto p-6">
							{drafts.length === 0 ? (
								<div className="flex h-full flex-col items-center justify-center gap-6 px-8 text-center">
									<p className="tr-text-metadata text-text-muted">{t("debug.config.empty")}</p>
									<Button size="s" variant="ghost" onClick={() => addTemplate(DEFAULT_TEMPLATE)}>
										{t("debug.addConfig")}
									</Button>
								</div>
							) : (
								<ul className="flex flex-col gap-2">
									{drafts.map((cfg) => (
										<li key={cfg.id}>
											<button
												type="button"
												onClick={() => setSelectedId(cfg.id)}
												className={cn(
													"flex w-full items-center justify-between gap-6 rounded-sm px-8 py-6 text-left tr-text-ui",
													cfg.id === selectedId
														? "bg-control-bg-selected text-text-default"
														: "text-text-muted hover:bg-control-bg-hovered",
												)}
											>
												<span className="min-w-0 truncate">{cfg.name}</span>
												<span className="flex shrink-0 items-center gap-4 tr-text-metadata uppercase text-text-subtle">
													{cfg.detected ? (
														<span className="rounded-sm border border-border-muted px-4 text-text-subtle">
															{t("debug.config.detectedBadge")}
														</span>
													) : null}
													<span>{cfg.type}</span>
												</span>
											</button>
										</li>
									))}
								</ul>
							)}
						</div>
					</aside>

					<div className="min-h-0 flex-1 overflow-y-auto p-16">
						{!active ? (
							<div className="flex h-full flex-col items-center justify-center gap-8 text-center">
								<p className="tr-text-ui text-text-muted">{t("debug.config.emptyHint")}</p>
								<Button
									size="s"
									variant="primary"
									iconLeft={RiAddLine}
									onClick={() => addTemplate(DEFAULT_TEMPLATE)}
								>
									{t("debug.addConfig")}
								</Button>
							</div>
						) : (
							<div className="flex flex-col gap-12">
								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">{t("debug.config.name")}</span>
									<input
										type="text"
										value={active.name}
										onChange={(e) => updateActive({ name: e.target.value })}
										className={INPUT_CLASS}
									/>
								</label>

								<div className="grid grid-cols-2 gap-12">
									<label className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("debug.config.type")}
										</span>
										<select
											value={active.type}
											onChange={(e) => updateActive({ type: e.target.value as DebugAdapterKind })}
											className={INPUT_CLASS}
										>
											{ADAPTER_OPTIONS.map((opt) => (
												<option key={opt} value={opt}>
													{opt}
												</option>
											))}
										</select>
									</label>

									<label className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("debug.config.request")}
										</span>
										<select
											value={active.request}
											onChange={(e) =>
												updateActive({ request: e.target.value as DebugRequestKind })
											}
											className={INPUT_CLASS}
										>
											<option value="launch">{t("debug.config.requestLaunch")}</option>
											<option value="attach">{t("debug.config.requestAttach")}</option>
										</select>
									</label>
								</div>

								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("debug.config.program")}
									</span>
									<input
										type="text"
										value={active.program ?? ""}
										onChange={(e) => updateActive({ program: e.target.value })}
										className={INPUT_CLASS}
									/>
								</label>

								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("debug.config.command")}
									</span>
									<input
										type="text"
										value={active.command ?? ""}
										onChange={(e) => updateActive({ command: e.target.value })}
										className={INPUT_CLASS}
									/>
								</label>

								<div className="grid grid-cols-2 gap-12">
									<label className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("debug.config.args")}
										</span>
										<input
											type="text"
											value={(active.args ?? []).join(" ")}
											onChange={(e) => {
												const parts = e.target.value.trim().split(/\s+/).filter(Boolean);
												updateActive({ args: parts });
											}}
											className={INPUT_CLASS}
										/>
									</label>

									<label className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("debug.config.cwd")}
										</span>
										<input
											type="text"
											value={active.cwd ?? ""}
											onChange={(e) => updateActive({ cwd: e.target.value })}
											className={INPUT_CLASS}
										/>
									</label>
								</div>

								{active.request === "attach" ? (
									<label className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("debug.config.port")}
										</span>
										<input
											type="number"
											value={active.port ?? (active.type === "php" ? 9003 : 9229)}
											onChange={(e) => {
												const port = Number.parseInt(e.target.value, 10);
												if (Number.isInteger(port) && port > 0) updateActive({ port });
											}}
											className={INPUT_CLASS}
										/>
									</label>
								) : null}

								{active.type === "dap" || active.type === "java" || active.adapterCommand ? (
									<label className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("debug.config.adapterCommand")}
										</span>
										<input
											type="text"
											value={active.adapterCommand ?? ""}
											onChange={(e) => updateActive({ adapterCommand: e.target.value })}
											className={INPUT_CLASS}
										/>
									</label>
								) : null}

								<div className="flex items-center justify-between pt-4">
									<span className="tr-text-ui text-text-default">
										{t("debug.config.stopOnEntry")}
									</span>
									<Switch
										label={t("debug.config.stopOnEntry")}
										checked={active.stopOnEntry === true}
										onCheckedChange={(checked) => updateActive({ stopOnEntry: checked })}
									/>
								</div>
							</div>
						)}
					</div>
				</div>

				<div className="flex shrink-0 items-center justify-between gap-8 border-border-default border-t bg-container-header-bg px-16 py-8">
					<Button
						size="s"
						variant="ghost"
						iconLeft={RiCodeSSlashLine}
						onClick={() => {
							close();
							void openDebugJsonInTab(workspaceId);
						}}
					>
						{t("debug.editDebugJson")}
					</Button>

					<div className="flex items-center gap-6">
						{active ? (
							<>
								<Button
									size="s"
									variant="ghost"
									iconLeft={RiPlayLine}
									disabled={saving}
									onClick={async () => {
										const ok = await persist();
										if (!ok) return;
										useAppStore.getState().setSelectedDebugConfig(workspaceId, active.id);
										close();
										void launchWorkspaceRunOrDebug(workspaceId, "run", active.id);
									}}
								>
									{t("debug.run")}
								</Button>
								<Button
									size="s"
									variant="ghost"
									iconLeft={RiBugLine}
									disabled={saving}
									onClick={async () => {
										const ok = await persist();
										if (!ok) return;
										useAppStore.getState().setSelectedDebugConfig(workspaceId, active.id);
										close();
										void launchWorkspaceRunOrDebug(workspaceId, "debug", active.id);
									}}
								>
									{t("debug.debug")}
								</Button>
							</>
						) : null}
						<Button size="s" variant="ghost" onClick={close}>
							{t("common.cancel")}
						</Button>
						<Button size="s" variant="ghost" disabled={saving} onClick={() => void persist()}>
							{t("debug.apply")}
						</Button>
						<Button
							size="s"
							variant="primary"
							disabled={saving}
							data-testid="debug-config-ok"
							onClick={async () => {
								const ok = await persist();
								if (ok) close();
							}}
						>
							{t("debug.ok")}
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
