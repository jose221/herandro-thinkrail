import {
	RiCheckLine,
	RiCloseLine,
	RiComputerLine,
	RiDatabase2Line,
	RiErrorWarningLine,
	RiEyeLine,
	RiEyeOffLine,
	RiGlobalLine,
	RiPlugLine,
	RiServerLine,
} from "@remixicon/react";
import {
	DB_DEFAULT_PORTS,
	DB_ENGINE_LABELS,
	DB_ENVIRONMENT_LABELS,
	type DbConnectionInput,
	type DbConnectionMode,
	type DbConnectionProfile,
	type DbEngine,
	type DbEnvironment,
	type DbTestResult,
	type SshHost,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Switch } from "@thinkrail/ui/switch";
import { cn } from "@thinkrail/ui/utils";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { errorText, getTransport } from "@/transport";
import { DB_ENGINE_SHORT, DB_INPUT_CLASS as FIELD_CLASS } from "./shared";

const ENGINES: readonly DbEngine[] = ["postgres", "mysql", "mssql", "sqlite", "redis"];
const MODES: readonly DbConnectionMode[] = ["localhost", "direct", "ssh"];
const ENVIRONMENTS: readonly DbEnvironment[] = ["local", "dev", "staging", "prod"];

const LABEL_CLASS = "text-text-muted tr-text-metadata";

function enginePortHint(engine: DbEngine): string {
	return engine === "sqlite" ? "file" : `:${DB_DEFAULT_PORTS[engine]}`;
}

function enginePlaceholder(engine: DbEngine): string {
	switch (engine) {
		case "postgres":
			return "postgresql://user@localhost:5432/postgres";
		case "mysql":
			return "mysql://user@localhost:3306/app";
		case "redis":
			return "redis://localhost:6379/0";
		case "mssql":
			return "sqlserver://localhost:1433;database=master";
		case "sqlite":
			return "/path/to/database.sqlite";
	}
}

function buildDsnPreview(params: {
	engine: DbEngine;
	host: string;
	port: string;
	database: string;
	username: string;
	filePath: string;
}): string {
	const { engine, host, port, database, username, filePath } = params;
	if (engine === "sqlite") return `sqlite://${filePath.trim() || "/path/to/database.sqlite"}`;
	const scheme = engine === "postgres" ? "postgresql" : engine === "mssql" ? "sqlserver" : engine;
	const userPart = username.trim() ? `${encodeURIComponent(username.trim())}@` : "";
	const hostPart = host.trim() || "127.0.0.1";
	const portPart = port.trim() || String(DB_DEFAULT_PORTS[engine]);
	const dbPart = database.trim() ? `/${database.trim()}` : "";
	return `${scheme}://${userPart}${hostPart}:${portPart}${dbPart}`;
}

interface DbConnectionDialogProps {
	open: boolean;
	editing: DbConnectionProfile | null;
	onClose: () => void;
	onSaved: (profile: DbConnectionProfile) => void;
}

export function DbConnectionDialog({ open, editing, onClose, onSaved }: DbConnectionDialogProps) {
	const t = useT();
	const [name, setName] = useState("");
	const [engine, setEngine] = useState<DbEngine>("postgres");
	const [mode, setMode] = useState<DbConnectionMode>("localhost");
	const [useUrl, setUseUrl] = useState(false);
	const [url, setUrl] = useState("");
	const [host, setHost] = useState("127.0.0.1");
	const [port, setPort] = useState(String(DB_DEFAULT_PORTS.postgres));
	const [database, setDatabase] = useState("postgres");
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [ssl, setSsl] = useState(false);
	const [environment, setEnvironment] = useState<DbEnvironment>("local");
	const [readOnly, setReadOnly] = useState(false);
	const [filePath, setFilePath] = useState("");
	const [sshHostId, setSshHostId] = useState("");
	const [sshLocalPort, setSshLocalPort] = useState("");
	const [comment, setComment] = useState("");
	const [sshHosts, setSshHosts] = useState<SshHost[]>([]);
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [testResult, setTestResult] = useState<DbTestResult | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setTestResult(null);
		setError(null);
		setPassword("");
		setShowPassword(false);
		if (editing) {
			setName(editing.name);
			setEngine(editing.engine);
			setMode(editing.mode);
			setUseUrl(editing.useUrl);
			setUrl(editing.url ?? "");
			setHost(editing.host);
			setPort(String(editing.port || DB_DEFAULT_PORTS[editing.engine]));
			setDatabase(editing.database);
			setUsername(editing.username);
			setSsl(editing.ssl);
			setEnvironment(editing.environment ?? (editing.mode === "localhost" ? "local" : "dev"));
			setReadOnly(Boolean(editing.readOnly));
			setFilePath(editing.filePath ?? "");
			setSshHostId(editing.sshHostId ?? "");
			setSshLocalPort(editing.sshLocalPort ? String(editing.sshLocalPort) : "");
			setComment(editing.comment ?? "");
		} else {
			setName("");
			setEngine("postgres");
			setMode("localhost");
			setUseUrl(false);
			setUrl("");
			setHost("127.0.0.1");
			setPort(String(DB_DEFAULT_PORTS.postgres));
			setDatabase("postgres");
			setUsername("");
			setSsl(false);
			setEnvironment("local");
			setReadOnly(false);
			setFilePath("");
			setSshHostId("");
			setSshLocalPort("");
			setComment("");
		}
		void getTransport()
			.request("ssh.host.list", {})
			.then((hosts) => setSshHosts(hosts))
			.catch(() => setSshHosts([]));
	}, [open, editing]);

	const selectedSshHost = sshHosts.find((h) => h.id === sshHostId);
	const effectiveHost = mode === "localhost" || mode === "ssh" ? "127.0.0.1" : host;
	const effectivePort = mode === "ssh" && sshLocalPort ? sshLocalPort : port;

	const dsnPreview = useMemo(
		() =>
			buildDsnPreview({
				engine,
				host: effectiveHost,
				port: effectivePort,
				database,
				username,
				filePath,
			}),
		[engine, effectiveHost, effectivePort, database, username, filePath],
	);

	if (!open) return null;

	const handleEngineChange = (next: DbEngine) => {
		setEngine(next);
		if (!editing) {
			setPort(String(DB_DEFAULT_PORTS[next]));
			setDatabase(next === "postgres" ? "postgres" : next === "redis" ? "0" : "");
		}
		setTestResult(null);
	};

	const buildInput = (): DbConnectionInput => {
		const parsedPort = Number.parseInt(port, 10);
		const parsedSshPort = Number.parseInt(sshLocalPort, 10);
		const fallbackHost =
			mode === "ssh" ? (selectedSshHost?.alias ?? "ssh") : effectiveHost || "localhost";
		return {
			...(editing ? { id: editing.id } : {}),
			name: name.trim() || `${DB_ENGINE_LABELS[engine]}@${fallbackHost}`,
			engine,
			mode,
			useUrl: engine !== "sqlite" && useUrl,
			...(engine !== "sqlite" && useUrl && url.trim() ? { url: url.trim() } : {}),
			host: mode === "localhost" || mode === "ssh" ? "127.0.0.1" : host.trim(),
			...(Number.isFinite(parsedPort) && parsedPort > 0 ? { port: parsedPort } : {}),
			database: database.trim(),
			username: username.trim(),
			...(password.length > 0 ? { password } : {}),
			ssl,
			environment,
			readOnly,
			...(engine === "sqlite" && filePath.trim() ? { filePath: filePath.trim() } : {}),
			...(mode === "ssh" && sshHostId ? { sshHostId } : {}),
			...(mode === "ssh" && Number.isFinite(parsedSshPort) && parsedSshPort > 0
				? { sshLocalPort: parsedSshPort }
				: {}),
			...(comment.trim() ? { comment: comment.trim() } : {}),
		};
	};

	const handleTest = async () => {
		setTesting(true);
		setTestResult(null);
		setError(null);
		try {
			const res = await getTransport().request("db.connection.test", { input: buildInput() });
			setTestResult(res);
		} catch (err) {
			setTestResult({ ok: false, latencyMs: 0, error: errorText(err) });
		} finally {
			setTesting(false);
		}
	};

	const handleSubmit = async (event: FormEvent) => {
		event.preventDefault();
		setSaving(true);
		setError(null);
		try {
			const saved = await getTransport().request("db.connection.save", { input: buildInput() });
			onSaved(saved);
			onClose();
		} catch (err) {
			setError(errorText(err));
		} finally {
			setSaving(false);
		}
	};

	const defaultNamePlaceholder = `${engine}@${mode === "ssh" ? (selectedSshHost?.alias ?? "ssh") : mode === "localhost" ? "localhost" : host.trim() || "host"}`;

	return createPortal(
		<div
			data-testid="db-connection-dialog"
			className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-16"
		>
			<form
				onSubmit={handleSubmit}
				className="flex max-h-[90vh] w-full max-w-[660px] flex-col overflow-hidden rounded-lg border border-border-default bg-container-elevated-bg"
			>
				<div className="flex items-center justify-between border-b border-border-muted px-16 py-16">
					<div className="flex items-center gap-12">
						<div className="flex size-32 items-center justify-center rounded-md border border-border-default bg-container-workspace-bg text-text-default">
							<RiDatabase2Line className="size-16" />
						</div>
						<div className="flex flex-col">
							<h2 className="text-text-default tr-text-ui">
								{editing ? t("db.dialog.editTitle") : t("db.dialog.newTitle")}
							</h2>
							<span className="text-text-subtle tr-text-metadata">{t("db.dialog.subtitle")}</span>
						</div>
					</div>
					<IconButton
						type="button"
						variant="ghost"
						size="s"
						icon={RiCloseLine}
						label={t("db.action.close")}
						onClick={onClose}
					/>
				</div>

				<div className="flex min-h-0 flex-1 flex-col gap-16 overflow-y-auto px-16 py-16">
					<div className="flex flex-col gap-6">
						<span className={LABEL_CLASS}>{t("db.field.engine")}</span>
						<div className="grid grid-cols-5 gap-6">
							{ENGINES.map((item) => {
								const active = engine === item;
								return (
									<button
										key={item}
										type="button"
										onClick={() => handleEngineChange(item)}
										className={cn(
											"flex flex-col items-center justify-center gap-2 rounded-md border px-8 py-8 transition-colors",
											active
												? "border-control-border-active bg-container-workspace-bg text-text-default"
												: "border-border-muted bg-transparent text-text-muted hover:border-border-default hover:bg-control-bg-hovered hover:text-text-default",
										)}
									>
										<span className="tr-text-ui">{DB_ENGINE_SHORT[item]}</span>
										<span className="text-text-subtle tr-code-text">{enginePortHint(item)}</span>
									</button>
								);
							})}
						</div>
					</div>

					<div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
						<label className="flex flex-col gap-6">
							<span className={LABEL_CLASS}>{t("db.field.name")}</span>
							<input
								className={FIELD_CLASS}
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder={defaultNamePlaceholder}
							/>
						</label>

						<div className="flex flex-col gap-6">
							<span className={LABEL_CLASS}>{t("db.field.mode")}</span>
							<div className="grid h-control-m grid-cols-3 gap-2 rounded-md border border-border-default bg-container-workspace-bg p-2">
								{MODES.map((item) => {
									const active = mode === item;
									const Icon =
										item === "localhost"
											? RiComputerLine
											: item === "ssh"
												? RiServerLine
												: RiGlobalLine;
									return (
										<button
											key={item}
											type="button"
											onClick={() => {
												setMode(item);
												if (item === "localhost") setHost("127.0.0.1");
												setTestResult(null);
											}}
											className={cn(
												"flex items-center justify-center gap-4 rounded-sm px-6 tr-text-metadata transition-colors",
												active
													? "border border-border-default bg-container-elevated-bg text-text-default"
													: "border border-transparent text-text-muted hover:text-text-default",
											)}
										>
											<Icon className="size-12 shrink-0" />
											<span className="truncate">
												{item === "localhost"
													? t("db.mode.localhost")
													: item === "direct"
														? t("db.mode.directShort")
														: t("db.mode.sshShort")}
											</span>
										</button>
									);
								})}
							</div>
						</div>
					</div>

					<div className="flex flex-col gap-12 rounded-md border border-border-muted p-16">
						{engine === "sqlite" ? (
							<label className="flex flex-col gap-6">
								<span className={LABEL_CLASS}>{t("db.field.filePath")}</span>
								<input
									className={cn(FIELD_CLASS, "tr-code-text")}
									value={filePath}
									onChange={(e) => setFilePath(e.target.value)}
									placeholder={enginePlaceholder("sqlite")}
								/>
							</label>
						) : (
							<>
								<div className="flex items-center justify-between border-b border-border-muted pb-8">
									<span className="text-text-default tr-text-metadata">
										{t("db.dialog.credentialsSection")}
									</span>
									<div className="flex items-center gap-8">
										<span className={LABEL_CLASS}>{t("db.field.useUrl")}</span>
										<Switch
											checked={useUrl}
											label={t("db.field.useUrl")}
											onCheckedChange={setUseUrl}
										/>
									</div>
								</div>

								{mode === "ssh" && (
									<div className="grid grid-cols-1 gap-12 rounded-md border border-border-muted bg-container-workspace-bg p-12 sm:grid-cols-2">
										<label className="flex flex-col gap-6">
											<span className={LABEL_CLASS}>{t("db.field.sshHost")}</span>
											<select
												className={FIELD_CLASS}
												value={sshHostId}
												onChange={(e) => {
													const nextId = e.target.value;
													setSshHostId(nextId);
													const found = sshHosts.find((h) => h.id === nextId);
													const forward = found?.forwards[0];
													if (forward && !sshLocalPort) {
														setSshLocalPort(String(forward.localPort));
													}
												}}
											>
												<option value="">{t("db.field.selectSshHost")}</option>
												{sshHosts.map((h) => (
													<option key={h.id} value={h.id}>
														{h.alias} ({h.host})
													</option>
												))}
											</select>
										</label>
										<label className="flex flex-col gap-6">
											<span className={LABEL_CLASS}>{t("db.field.sshLocalPort")}</span>
											<select
												className={FIELD_CLASS}
												value={sshLocalPort}
												onChange={(e) => setSshLocalPort(e.target.value)}
											>
												<option value="">{t("db.field.firstForward")}</option>
												{(selectedSshHost?.forwards ?? []).map((f) => (
													<option key={f.id} value={String(f.localPort)}>
														127.0.0.1:{f.localPort} → {f.remoteHost}:{f.remotePort}
													</option>
												))}
											</select>
										</label>
										{sshHosts.length === 0 && (
											<p className="text-text-subtle tr-text-metadata sm:col-span-2">
												{t("db.field.noSshHosts")}
											</p>
										)}
									</div>
								)}

								{useUrl ? (
									<label className="flex flex-col gap-6">
										<span className={LABEL_CLASS}>{t("db.field.url")}</span>
										<input
											className={cn(FIELD_CLASS, "tr-code-text")}
											value={url}
											onChange={(e) => setUrl(e.target.value)}
											placeholder={enginePlaceholder(engine)}
										/>
									</label>
								) : (
									<div className="grid grid-cols-1 gap-12 sm:grid-cols-[1fr_120px]">
										<label className="flex flex-col gap-6">
											<span className={LABEL_CLASS}>{t("db.field.host")}</span>
											<input
												className={FIELD_CLASS}
												disabled={mode === "localhost" || mode === "ssh"}
												value={effectiveHost}
												onChange={(e) => setHost(e.target.value)}
												placeholder="localhost"
											/>
										</label>
										<label className="flex flex-col gap-6">
											<span className={LABEL_CLASS}>{t("db.field.port")}</span>
											<input
												className={cn(FIELD_CLASS, "tr-code-text")}
												disabled={mode === "ssh"}
												value={effectivePort}
												onChange={(e) => setPort(e.target.value)}
												inputMode="numeric"
											/>
										</label>
									</div>
								)}

								<div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
									<label className="flex flex-col gap-6">
										<span className={LABEL_CLASS}>{t("db.field.username")}</span>
										<input
											className={FIELD_CLASS}
											value={username}
											onChange={(e) => setUsername(e.target.value)}
											placeholder={
												engine === "postgres" ? "postgres" : engine === "mysql" ? "root" : ""
											}
											autoComplete="off"
										/>
									</label>
									<label className="flex flex-col gap-6">
										<span className={LABEL_CLASS}>{t("db.field.password")}</span>
										<div className="relative flex items-center">
											<input
												type={showPassword ? "text" : "password"}
												className={cn(FIELD_CLASS, "pr-24")}
												value={password}
												onChange={(e) => setPassword(e.target.value)}
												placeholder={editing?.hasPassword ? "••••••••" : ""}
												autoComplete="new-password"
											/>
											<button
												type="button"
												onClick={() => setShowPassword((v) => !v)}
												aria-label={
													showPassword ? t("db.field.hidePassword") : t("db.field.showPassword")
												}
												className="absolute right-8 text-text-subtle hover:text-text-default"
											>
												{showPassword ? (
													<RiEyeOffLine className="size-14" />
												) : (
													<RiEyeLine className="size-14" />
												)}
											</button>
										</div>
									</label>
								</div>

								<div className="grid grid-cols-1 items-end gap-12 sm:grid-cols-[1fr_auto]">
									<label className="flex flex-col gap-6">
										<span className={LABEL_CLASS}>
											{engine === "redis" ? t("db.field.redisDb") : t("db.field.database")}
										</span>
										<input
											className={FIELD_CLASS}
											value={database}
											onChange={(e) => setDatabase(e.target.value)}
											placeholder={
												engine === "postgres" ? "postgres" : engine === "redis" ? "0" : ""
											}
										/>
									</label>
									<div className="flex h-control-m items-center gap-8 rounded-md border border-border-default bg-container-workspace-bg px-12">
										<Switch checked={ssl} label={t("db.field.ssl")} onCheckedChange={setSsl} />
										<span className="text-text-default tr-text-metadata">{t("db.field.ssl")}</span>
									</div>
								</div>

								{!useUrl && (
									<div className="flex items-center gap-8 rounded-md border border-border-muted bg-container-workspace-bg px-12 py-6">
										<span className="shrink-0 text-text-subtle tr-text-metadata">
											{t("db.field.urlPreview")}
										</span>
										<span className="truncate text-text-muted tr-code-text">{dsnPreview}</span>
									</div>
								)}
							</>
						)}
					</div>

					<div className="grid grid-cols-1 items-end gap-12 sm:grid-cols-[1fr_auto]">
						<label className="flex flex-col gap-6">
							<span className={LABEL_CLASS}>{t("db.field.environment")}</span>
							<select
								className={FIELD_CLASS}
								value={environment}
								onChange={(e) => setEnvironment(e.target.value as DbEnvironment)}
							>
								{ENVIRONMENTS.map((env) => (
									<option key={env} value={env}>
										{DB_ENVIRONMENT_LABELS[env]}
									</option>
								))}
							</select>
						</label>
						<div className="flex h-control-m items-center gap-8 rounded-md border border-border-default bg-container-workspace-bg px-12">
							<Switch
								checked={readOnly}
								label={t("db.field.readOnly")}
								onCheckedChange={setReadOnly}
							/>
							<span className="text-text-default tr-text-metadata">{t("db.field.readOnly")}</span>
						</div>
					</div>

					<label className="flex flex-col gap-6">
						<span className={LABEL_CLASS}>{t("db.field.comment")}</span>
						<input
							className={FIELD_CLASS}
							value={comment}
							onChange={(e) => setComment(e.target.value)}
							placeholder={t("db.field.commentPlaceholder")}
						/>
					</label>

					{testResult && (
						<div
							className={cn(
								"flex items-start gap-8 rounded-md border px-12 py-8 tr-text-metadata",
								testResult.ok
									? "border-feedback-success bg-container-workspace-bg text-feedback-success"
									: "border-feedback-error bg-container-workspace-bg text-feedback-error",
							)}
						>
							{testResult.ok ? (
								<RiCheckLine className="mt-2 size-14 shrink-0" />
							) : (
								<RiErrorWarningLine className="mt-2 size-14 shrink-0" />
							)}
							<div className="min-w-0 flex-1 break-words">
								{testResult.ok
									? t("db.test.ok", {
											ms: testResult.latencyMs,
											version: testResult.serverVersion ?? DB_ENGINE_LABELS[engine],
										})
									: (testResult.error ?? t("db.test.failed"))}
							</div>
						</div>
					)}

					{error && (
						<div className="rounded-md border border-feedback-error bg-container-workspace-bg px-12 py-8 text-feedback-error tr-text-metadata">
							{error}
						</div>
					)}
				</div>

				<div className="flex items-center justify-between border-t border-border-muted px-16 py-12">
					<Button
						type="button"
						variant="outline"
						size="m"
						disabled={testing}
						onClick={() => void handleTest()}
					>
						<RiPlugLine className="size-14" />
						{testing ? t("db.action.testing") : t("db.action.test")}
					</Button>
					<div className="flex items-center gap-8">
						<Button type="button" variant="ghost" size="m" onClick={onClose}>
							{t("db.action.cancel")}
						</Button>
						<Button type="submit" variant="primary" size="m" disabled={saving}>
							{saving ? t("db.action.saving") : t("db.action.save")}
						</Button>
					</div>
				</div>
			</form>
		</div>,
		document.body,
	);
}
