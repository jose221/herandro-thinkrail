import {
	RiCheckLine,
	RiCloseLine,
	RiDatabase2Line,
	RiErrorWarningLine,
	RiPlugLine,
	RiServerLine,
} from "@remixicon/react";
import {
	DB_DEFAULT_PORTS,
	DB_ENGINE_LABELS,
	type DbConnectionInput,
	type DbConnectionMode,
	type DbConnectionProfile,
	type DbEngine,
	type DbTestResult,
	type SshHost,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Switch } from "@thinkrail/ui/switch";
import { cn } from "@thinkrail/ui/utils";
import { type FormEvent, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { errorText, getTransport } from "@/transport";
import { DB_ENGINE_SHORT, DB_INPUT_CLASS } from "./shared";

const ENGINES: readonly DbEngine[] = ["postgres", "mysql", "mssql", "sqlite", "redis"];
const MODES: readonly DbConnectionMode[] = ["localhost", "direct", "ssh"];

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
	const [ssl, setSsl] = useState(false);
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

	if (!open) return null;

	const selectedSshHost = sshHosts.find((h) => h.id === sshHostId);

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
		return {
			...(editing ? { id: editing.id } : {}),
			name:
				name.trim() ||
				`${DB_ENGINE_LABELS[engine]}@${mode === "ssh" ? (selectedSshHost?.alias ?? "ssh") : host || "localhost"}`,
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

	return createPortal(
		<div
			data-testid="db-connection-dialog"
			className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-16"
		>
			<form
				onSubmit={handleSubmit}
				className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border-default bg-container-elevated-bg"
			>
				<div className="flex items-center justify-between border-b border-border-muted px-16 py-12">
					<div className="flex items-center gap-8">
						<RiDatabase2Line className="size-16 text-text-muted" />
						<h2 className="text-text-default tr-text-ui">
							{editing ? t("db.dialog.editTitle") : t("db.dialog.newTitle")}
						</h2>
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

				<div className="flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto p-16">
					<div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
						<label className="flex flex-col gap-4">
							<span className="text-text-muted tr-text-metadata">{t("db.field.name")}</span>
							<input
								className={DB_INPUT_CLASS}
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder={t("db.field.namePlaceholder")}
							/>
						</label>
						<div className="flex flex-col gap-4">
							<span className="text-text-muted tr-text-metadata">{t("db.field.engine")}</span>
							<div className="flex flex-wrap gap-4">
								{ENGINES.map((item) => (
									<button
										key={item}
										type="button"
										onClick={() => handleEngineChange(item)}
										className={cn(
											"h-control-s rounded-md border px-8 tr-text-metadata transition-colors",
											engine === item
												? "border-control-border-active bg-control-bg-hovered text-text-default"
												: "border-border-muted bg-control-bg text-text-muted hover:text-text-default",
										)}
									>
										{DB_ENGINE_SHORT[item]}
									</button>
								))}
							</div>
						</div>
					</div>

					<div className="flex flex-col gap-4">
						<span className="text-text-muted tr-text-metadata">{t("db.field.mode")}</span>
						<div className="grid grid-cols-3 gap-8">
							{MODES.map((item) => (
								<button
									key={item}
									type="button"
									onClick={() => {
										setMode(item);
										if (item === "localhost") setHost("127.0.0.1");
										setTestResult(null);
									}}
									className={cn(
										"flex h-control-m items-center justify-center gap-6 rounded-md border px-8 tr-text-ui transition-colors",
										mode === item
											? "border-control-border-active bg-control-bg-hovered text-text-default"
											: "border-border-muted bg-control-bg text-text-muted hover:text-text-default",
									)}
								>
									{item === "ssh" && <RiServerLine className="size-12" />}
									{item === "localhost"
										? t("db.mode.localhost")
										: item === "direct"
											? t("db.mode.direct")
											: t("db.mode.ssh")}
								</button>
							))}
						</div>
					</div>

					{engine === "sqlite" ? (
						<label className="flex flex-col gap-4">
							<span className="text-text-muted tr-text-metadata">{t("db.field.filePath")}</span>
							<input
								className={DB_INPUT_CLASS}
								value={filePath}
								onChange={(e) => setFilePath(e.target.value)}
								placeholder="/path/to/database.sqlite"
							/>
						</label>
					) : (
						<>
							{mode === "ssh" && (
								<div className="grid grid-cols-1 gap-8 rounded-md border border-border-muted bg-container-workspace-bg p-12 sm:grid-cols-2">
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">
											{t("db.field.sshHost")}
										</span>
										<select
											className={DB_INPUT_CLASS}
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
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">
											{t("db.field.sshLocalPort")}
										</span>
										<select
											className={DB_INPUT_CLASS}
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

							<div className="flex items-center justify-between">
								<span className="text-text-muted tr-text-metadata">{t("db.field.useUrl")}</span>
								<Switch checked={useUrl} label={t("db.field.useUrl")} onCheckedChange={setUseUrl} />
							</div>

							{useUrl ? (
								<label className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">{t("db.field.url")}</span>
									<input
										className={DB_INPUT_CLASS}
										value={url}
										onChange={(e) => setUrl(e.target.value)}
										placeholder={
											engine === "postgres"
												? "postgresql://user@localhost:5432/postgres"
												: engine === "mysql"
													? "mysql://user@localhost:3306/app"
													: engine === "redis"
														? "redis://localhost:6379/0"
														: "sqlserver://localhost:1433;database=master"
										}
									/>
								</label>
							) : (
								<div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
									<label className="flex flex-col gap-4 sm:col-span-2">
										<span className="text-text-muted tr-text-metadata">{t("db.field.host")}</span>
										<input
											className={DB_INPUT_CLASS}
											disabled={mode === "localhost" || mode === "ssh"}
											value={mode === "localhost" || mode === "ssh" ? "127.0.0.1" : host}
											onChange={(e) => setHost(e.target.value)}
											placeholder="localhost"
										/>
									</label>
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">{t("db.field.port")}</span>
										<input
											className={DB_INPUT_CLASS}
											disabled={mode === "ssh"}
											value={mode === "ssh" && sshLocalPort ? sshLocalPort : port}
											onChange={(e) => setPort(e.target.value)}
											inputMode="numeric"
										/>
									</label>
								</div>
							)}

							<div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
								<label className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">{t("db.field.username")}</span>
									<input
										className={DB_INPUT_CLASS}
										value={username}
										onChange={(e) => setUsername(e.target.value)}
										autoComplete="off"
									/>
								</label>
								<label className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">{t("db.field.password")}</span>
									<input
										type="password"
										className={DB_INPUT_CLASS}
										value={password}
										onChange={(e) => setPassword(e.target.value)}
										placeholder={editing?.hasPassword ? "••••••••" : ""}
										autoComplete="new-password"
									/>
								</label>
								<label className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">
										{engine === "redis" ? t("db.field.redisDb") : t("db.field.database")}
									</span>
									<input
										className={DB_INPUT_CLASS}
										value={database}
										onChange={(e) => setDatabase(e.target.value)}
									/>
								</label>
							</div>

							<div className="flex items-center justify-between">
								<span className="text-text-muted tr-text-metadata">{t("db.field.ssl")}</span>
								<Switch checked={ssl} label={t("db.field.ssl")} onCheckedChange={setSsl} />
							</div>
						</>
					)}

					<label className="flex flex-col gap-4">
						<span className="text-text-muted tr-text-metadata">{t("db.field.comment")}</span>
						<input
							className={DB_INPUT_CLASS}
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
									? "border-feedback-success text-feedback-success"
									: "border-feedback-error text-feedback-error",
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
						<div className="rounded-md border border-feedback-error px-12 py-8 text-feedback-error tr-text-metadata">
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
