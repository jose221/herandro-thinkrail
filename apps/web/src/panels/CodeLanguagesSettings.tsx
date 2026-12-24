import {
	RiCodeSSlashLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiRefreshLine,
	RiSearchLine,
	RiShieldCheckLine,
	RiTerminalLine,
} from "@remixicon/react";
import type { LspServerCatalogItem } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { Input } from "@thinkrail/ui/input";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useState } from "react";
import { SettingsNotice, SettingsPage } from "@/settingsKit";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { CodeIndexSettingsSection } from "./CodeIndexSettingsSection";

type CatalogFilter = "all" | "installed" | "available";

export function CodeLanguagesSettings() {
	const t = useT();
	const [items, setItems] = useState<LspServerCatalogItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [failed, setFailed] = useState(false);
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<CatalogFilter>("all");
	const [busyId, setBusyId] = useState<string | null>(null);
	const [lastError, setLastError] = useState<string | null>(null);

	const loadCatalog = useCallback(async () => {
		setLoading(true);
		setFailed(false);
		try {
			const list = await getTransport().request("lsp.list", {});
			setItems(list);
		} catch {
			setFailed(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadCatalog();
	}, [loadCatalog]);

	const handleInstall = async (item: LspServerCatalogItem) => {
		setBusyId(item.id);
		setLastError(null);
		try {
			const res = await getTransport().request("lsp.install", { id: item.id });
			setItems((prev) => prev.map((entry) => (entry.id === item.id ? res.item : entry)));
			if (res.ok) {
				toast.success(t("settings.codeLanguages.installedToast", { name: item.name }));
			} else {
				setLastError(res.output || t("settings.codeLanguages.installFailed"));
			}
		} catch (error) {
			setLastError(errorText(error));
		} finally {
			setBusyId(null);
		}
	};

	const handleUninstall = async (item: LspServerCatalogItem) => {
		setBusyId(item.id);
		setLastError(null);
		try {
			const res = await getTransport().request("lsp.uninstall", { id: item.id });
			setItems((prev) => prev.map((entry) => (entry.id === item.id ? res.item : entry)));
			if (res.ok) {
				toast.success(t("settings.codeLanguages.uninstalledToast", { name: item.name }));
			} else {
				setLastError(res.output || t("settings.codeLanguages.uninstallFailed"));
			}
		} catch (error) {
			setLastError(errorText(error));
		} finally {
			setBusyId(null);
		}
	};

	const installedCount = items.filter((item) => item.installed).length;
	const availableCount = items.length - installedCount;

	const needle = query.trim().toLowerCase();
	const filtered = items.filter((item) => {
		if (filter === "installed" && !item.installed) return false;
		if (filter === "available" && item.installed) return false;
		if (!needle) return true;
		return (
			item.name.toLowerCase().includes(needle) ||
			item.description.toLowerCase().includes(needle) ||
			item.binary.toLowerCase().includes(needle) ||
			item.languages.some((lang) => lang.toLowerCase().includes(needle)) ||
			item.extensions.some((ext) => ext.toLowerCase().includes(needle))
		);
	});

	return (
		<SettingsPage
			title={t("settings.codeLanguages.title")}
			description={t("settings.codeLanguages.description")}
		>
			<SettingsNotice variant="info">
				<span className="flex items-start gap-8">
					<RiCodeSSlashLine
						className="mt-2 size-16 shrink-0 text-feedback-info"
						aria-hidden="true"
					/>
					<span>{t("settings.codeLanguages.treeSitterNote")}</span>
				</span>
			</SettingsNotice>

			<CodeIndexSettingsSection />

			{failed && (
				<SettingsNotice variant="warning">{t("settings.codeLanguages.loadFailed")}</SettingsNotice>
			)}
			{lastError && <SettingsNotice variant="warning">{lastError}</SettingsNotice>}

			<div className="flex flex-wrap items-center justify-between gap-8">
				<div className="relative min-w-192 flex-1">
					<RiSearchLine
						className="pointer-events-none absolute top-1/2 left-8 size-14 -translate-y-1/2 text-text-muted"
						aria-hidden="true"
					/>
					<Input
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={t("settings.codeLanguages.searchPlaceholder")}
						aria-label={t("settings.codeLanguages.searchPlaceholder")}
						className="w-full pl-24"
					/>
				</div>

				<div className="flex flex-wrap items-center gap-8">
					<div
						role="tablist"
						aria-label={t("settings.codeLanguages.groupTitle")}
						className="flex items-center gap-2 rounded-sm border border-border-default bg-control-bg p-2"
					>
						{(
							[
								{
									id: "all" as const,
									label: t("settings.codeLanguages.filterAll", { count: items.length }),
								},
								{
									id: "installed" as const,
									label: t("settings.codeLanguages.filterInstalled", { count: installedCount }),
								},
								{
									id: "available" as const,
									label: t("settings.codeLanguages.filterAvailable", { count: availableCount }),
								},
							] as const
						).map((tab) => {
							const active = filter === tab.id;
							return (
								<button
									key={tab.id}
									type="button"
									role="tab"
									aria-selected={active}
									onClick={() => setFilter(tab.id)}
									className={cn(
										"rounded-xs px-8 py-4 tr-text-metadata transition-colors focus-visible:focus-ring",
										active
											? "bg-container-content-bg text-text-default"
											: "text-text-muted hover:text-text-default",
									)}
								>
									{tab.label}
								</button>
							);
						})}
					</div>

					<Button
						variant="outline"
						size="m"
						iconLeft={RiRefreshLine}
						disabled={loading || busyId !== null}
						onClick={() => void loadCatalog()}
					>
						{t("settings.codeLanguages.refresh")}
					</Button>
				</div>
			</div>

			{loading && items.length === 0 ? (
				<div className="rounded-md border border-border-default bg-control-bg px-16 py-24 text-center text-text-muted tr-text-ui">
					{t("settings.codeLanguages.loading")}
				</div>
			) : filtered.length === 0 ? (
				<div className="rounded-md border border-border-default bg-control-bg px-16 py-24 text-center text-text-muted tr-text-ui">
					{t("settings.codeLanguages.empty")}
				</div>
			) : (
				<ul className="flex min-w-0 flex-col gap-12">
					{filtered.map((item) => {
						const busy = busyId === item.id;
						return (
							<li
								key={item.id}
								className="flex min-w-0 flex-col gap-12 rounded-md border border-border-default bg-control-bg px-16 py-12"
							>
								<div className="flex min-w-0 flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">
									<div className="flex min-w-0 flex-1 flex-col gap-4">
										<div className="flex min-w-0 flex-wrap items-center gap-8">
											<span className="break-words tr-title-compact text-text-default">
												{item.name}
											</span>
											{item.installed ? (
												<span className="inline-flex items-center gap-4 whitespace-nowrap rounded-sm border border-feedback-success bg-feedback-success-subtle px-6 py-2 tr-text-metadata text-feedback-success">
													<RiShieldCheckLine className="size-12 shrink-0" aria-hidden="true" />
													{t("settings.codeLanguages.installedBadge")}
												</span>
											) : (
												<span className="inline-flex items-center whitespace-nowrap rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-muted">
													{t("settings.codeLanguages.availableBadge")}
												</span>
											)}
											{item.running && (
												<span className="inline-flex items-center whitespace-nowrap rounded-sm border border-feedback-info bg-feedback-info-subtle px-6 py-2 tr-text-metadata text-feedback-info">
													{t("settings.codeLanguages.runningBadge")}
												</span>
											)}
										</div>
										<p className="m-0 text-text-muted tr-text-metadata">{item.description}</p>
									</div>

									<div className="flex shrink-0 items-center gap-8">
										{item.installed ? (
											item.canUninstall && (
												<Button
													variant="outline"
													size="m"
													iconLeft={RiDeleteBinLine}
													disabled={busyId !== null}
													onClick={() => void handleUninstall(item)}
												>
													{busy
														? t("settings.codeLanguages.uninstalling")
														: t("settings.codeLanguages.uninstall")}
												</Button>
											)
										) : item.canInstall ? (
											<Button
												variant="primary"
												size="m"
												iconLeft={RiDownloadLine}
												disabled={busyId !== null}
												onClick={() => void handleInstall(item)}
											>
												{busy
													? t("settings.codeLanguages.installing")
													: t("settings.codeLanguages.install")}
											</Button>
										) : (
											<span className="rounded-sm border border-border-default bg-container-content-bg px-8 py-4 text-text-subtle tr-text-metadata">
												{t("settings.codeLanguages.manualHint")}
											</span>
										)}
									</div>
								</div>

								<div className="flex min-w-0 flex-wrap items-center gap-6">
									{item.languages.map((lang) => (
										<span
											key={lang}
											className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-default"
										>
											{lang}
										</span>
									))}
									{item.extensions.slice(0, 6).map((ext) => (
										<span
											key={ext}
											className="rounded-sm bg-container-content-bg px-6 py-2 tr-code-text-small text-text-subtle"
										>
											{ext}
										</span>
									))}
								</div>

								<div className="flex min-w-0 items-center gap-6 rounded-sm border border-border-default bg-container-content-bg px-8 py-4 text-text-muted">
									<RiTerminalLine
										className="size-12 shrink-0 text-text-subtle"
										aria-hidden="true"
									/>
									<code
										className="min-w-0 truncate tr-code-text-small"
										title={item.resolvedPath ?? item.installCommand}
									>
										{item.resolvedPath ?? item.installCommand}
									</code>
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</SettingsPage>
	);
}
