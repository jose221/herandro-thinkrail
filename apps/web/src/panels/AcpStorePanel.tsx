import {
	RiArrowLeftSLine,
	RiArrowRightSLine,
	RiCheckLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiExternalLinkLine,
	RiRefreshLine,
	RiSearchLine,
} from "@remixicon/react";
import type {
	AcpDistributionKind,
	AcpHostEnvironment,
	AcpStoreCatalog,
	AcpStoreEntry,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { useMemo, useState } from "react";

type StoreFilter = "featured" | "compatible" | "installed" | "all";
const ACP_STORE_PAGE_SIZE = 6;

export function formatHostOsLabel(host: AcpHostEnvironment, t: ReturnType<typeof useT>): string {
	const osLabel =
		host.os === "macos"
			? t("settings.acp.osMacos")
			: host.os === "windows"
				? t("settings.acp.osWindows")
				: t("settings.acp.osLinux");
	return t("settings.acp.storeHostOs", {
		os: osLabel,
		target: host.target ?? `${host.os}-${host.arch}`,
	});
}

function methodLabel(method: AcpDistributionKind | null, t: ReturnType<typeof useT>): string {
	if (method === "binary") return t("settings.acp.storeMethodBinary");
	if (method === "npx") return t("settings.acp.storeMethodNpx");
	if (method === "uvx") return t("settings.acp.storeMethodUvx");
	return t("settings.acp.storeMethodUnsupported");
}

export function AcpStorePanel({
	catalog,
	loading,
	busy,
	installingId,
	uninstallingId,
	onRefresh,
	onInstall,
	onUninstall,
	onActivateFromSystem,
}: {
	catalog: AcpStoreCatalog | null;
	loading: boolean;
	busy: boolean;
	installingId: string | null;
	uninstallingId: string | null;
	onRefresh: () => void;
	onInstall: (entry: AcpStoreEntry) => void;
	onUninstall: (entry: AcpStoreEntry) => void;
	onActivateFromSystem: (entry: AcpStoreEntry) => void;
}) {
	const t = useT();
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<StoreFilter>("featured");
	const [page, setPage] = useState(1);

	const filtered = useMemo(() => {
		if (!catalog) return [];
		const q = query.trim().toLowerCase();
		return catalog.agents.filter((entry) => {
			if (filter === "featured" && !entry.featured) return false;
			if (filter === "compatible" && entry.preferredMethod === null) return false;
			if (filter === "installed" && !entry.installed) return false;
			if (!q) return true;
			return (
				entry.name.toLowerCase().includes(q) ||
				entry.id.toLowerCase().includes(q) ||
				entry.clientId.toLowerCase().includes(q) ||
				entry.description.toLowerCase().includes(q) ||
				entry.authors.some((a) => a.toLowerCase().includes(q))
			);
		});
	}, [catalog, filter, query]);

	const totalPages = Math.max(1, Math.ceil(filtered.length / ACP_STORE_PAGE_SIZE));
	const currentPage = Math.min(page, totalPages);
	const paged = useMemo(() => {
		const start = (currentPage - 1) * ACP_STORE_PAGE_SIZE;
		return filtered.slice(start, start + ACP_STORE_PAGE_SIZE);
	}, [currentPage, filtered]);

	const filters: ReadonlyArray<{ id: StoreFilter; label: string }> = [
		{ id: "featured", label: t("settings.acp.storeFilterFeatured") },
		{ id: "compatible", label: t("settings.acp.storeFilterCompatible") },
		{ id: "installed", label: t("settings.acp.storeFilterInstalled") },
		{ id: "all", label: t("settings.acp.storeFilterAll") },
	];

	return (
		<div
			data-testid="acp-store"
			className="flex min-w-0 flex-col gap-12 rounded-md border border-border-default bg-container-content-bg p-12"
		>
			<div className="flex flex-wrap items-start justify-between gap-8">
				<div className="flex min-w-0 flex-1 flex-col gap-4">
					<div className="flex flex-wrap items-center gap-8">
						<h4 className="tr-title-compact text-text-default">{t("settings.acp.storeTitle")}</h4>
						{catalog ? (
							<span className="rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-muted">
								{catalog.source === "registry"
									? t("settings.acp.storeOfficialSource")
									: t("settings.acp.storeFallbackSource")}
							</span>
						) : null}
					</div>
					<p className="tr-text-metadata text-text-muted">{t("settings.acp.storeDescription")}</p>
					{catalog ? (
						<p className="tr-text-metadata text-text-subtle">
							{formatHostOsLabel(catalog.host, t)}
						</p>
					) : null}
				</div>
				<Button
					type="button"
					variant="outline"
					size="s"
					iconLeft={RiRefreshLine}
					disabled={loading || busy}
					onClick={onRefresh}
					data-testid="acp-store-refresh"
				>
					{loading ? t("settings.acp.checking") : t("settings.acp.refreshStatus")}
				</Button>
			</div>

			<div className="flex flex-col gap-8 sm:flex-row sm:items-center sm:justify-between">
				<label className="flex h-32 min-w-0 flex-1 items-center gap-8 rounded-sm border border-control-border-default bg-control-bg px-8 focus-within:border-control-border-active focus-within:focus-ring">
					<RiSearchLine className="size-14 shrink-0 text-text-muted" aria-hidden="true" />
					<input
						type="search"
						value={query}
						onChange={(event) => {
							setQuery(event.currentTarget.value);
							setPage(1);
						}}
						placeholder={t("settings.acp.storeSearchPlaceholder")}
						data-testid="acp-store-search"
						className="min-w-0 flex-1 bg-transparent tr-text-ui text-text-default placeholder:text-text-muted focus:outline-none"
					/>
				</label>
				<div className="flex flex-wrap gap-4">
					{filters.map((item) => (
						<Button
							key={item.id}
							type="button"
							variant={filter === item.id ? "primary" : "outline"}
							size="s"
							onClick={() => {
								setFilter(item.id);
								setPage(1);
							}}
							data-testid={`acp-store-filter-${item.id}`}
						>
							{item.label}
						</Button>
					))}
				</div>
			</div>

			{!catalog && loading ? (
				<p role="status" className="tr-text-metadata text-text-muted">
					{t("settings.acp.checking")}
				</p>
			) : null}

			{catalog ? (
				filtered.length === 0 ? (
					<p data-testid="acp-store-empty" className="tr-text-metadata text-text-muted">
						{t("settings.acp.storeEmpty")}
					</p>
				) : (
					<>
						<ul className="grid min-w-0 grid-cols-1 gap-8 md:grid-cols-2">
							{paged.map((entry) => {
								const isInstalling = installingId === entry.id;
								const isUninstalling = uninstallingId === entry.id;
								const externalUrl = entry.repository ?? entry.website;
								return (
									<li
										key={entry.id}
										data-testid={`acp-store-item-${entry.id}`}
										className="flex min-w-0 flex-col justify-between gap-8 rounded-sm border border-border-default bg-control-bg p-12"
									>
										<div className="flex min-w-0 flex-col gap-6">
											<div className="flex min-w-0 flex-wrap items-center justify-between gap-6">
												<div className="flex min-w-0 flex-wrap items-center gap-6">
													<span className="break-words tr-title-compact text-text-default">
														{entry.name}
													</span>
													<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-code-text-small text-text-muted">
														v{entry.version}
													</span>
												</div>
												{entry.enabled ? (
													<span className="inline-flex items-center gap-4 rounded-sm border border-feedback-success bg-feedback-success-subtle px-6 py-2 tr-text-metadata text-feedback-success">
														<RiCheckLine className="size-12 shrink-0" aria-hidden="true" />
														{t("settings.acp.readyBadge")}
													</span>
												) : entry.managed ? (
													<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-default">
														{t("settings.acp.installedManagedBadge")}
													</span>
												) : entry.installed ? (
													<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-text-metadata text-text-default">
														{t("settings.acp.detectedPathBadge")}
													</span>
												) : null}
											</div>

											{entry.description ? (
												<p className="break-words tr-text-metadata text-text-muted">
													{entry.description}
												</p>
											) : null}

											<div className="flex flex-wrap items-center gap-6 tr-text-metadata text-text-subtle">
												<span className="rounded-sm border border-border-default bg-container-content-bg px-6 py-2">
													{methodLabel(entry.preferredMethod, t)}
												</span>
												{entry.license ? <span>{entry.license}</span> : null}
												{entry.authors.length > 0 ? (
													<span className="truncate">{entry.authors.join(", ")}</span>
												) : null}
												{externalUrl ? (
													<a
														href={externalUrl}
														target="_blank"
														rel="noopener noreferrer"
														className="inline-flex items-center gap-2 text-primary underline underline-offset-2"
													>
														<RiExternalLinkLine className="size-12 shrink-0" aria-hidden="true" />
													</a>
												) : null}
											</div>
										</div>

										<div className="flex flex-wrap items-center gap-6 border-border-default border-t pt-8">
											{entry.installed && !entry.enabled ? (
												<Button
													type="button"
													variant="primary"
													size="s"
													disabled={busy}
													onClick={() => onActivateFromSystem(entry)}
													data-testid={`acp-store-activate-${entry.id}`}
												>
													{t("settings.acp.activate")}
												</Button>
											) : null}
											{entry.preferredMethod !== null ? (
												<Button
													type="button"
													variant={entry.installed ? "outline" : "primary"}
													size="s"
													iconLeft={RiDownloadLine}
													disabled={busy}
													onClick={() => onInstall(entry)}
													data-testid={`acp-store-install-${entry.id}`}
												>
													{isInstalling
														? t("settings.acp.storeInstalling")
														: entry.managed
															? t("settings.acp.storeReinstall")
															: t("settings.acp.storeInstall")}
												</Button>
											) : null}
											{entry.managed ? (
												<Button
													type="button"
													variant="destructive"
													size="s"
													iconLeft={RiDeleteBinLine}
													disabled={busy}
													onClick={() => onUninstall(entry)}
													data-testid={`acp-store-uninstall-${entry.id}`}
												>
													{isUninstalling
														? t("settings.acp.storeUninstalling")
														: t("settings.acp.storeUninstall")}
												</Button>
											) : null}
										</div>
									</li>
								);
							})}
						</ul>
						{totalPages > 1 ? (
							<div
								data-testid="acp-store-pagination"
								className="flex flex-wrap items-center justify-between gap-8 border-border-default border-t pt-8"
							>
								<span className="tr-text-metadata text-text-muted">
									{t("settings.acp.storePageStatus", {
										page: currentPage,
										total: totalPages,
										count: filtered.length,
									})}
								</span>
								<div className="flex items-center gap-6">
									<Button
										type="button"
										variant="outline"
										size="s"
										iconLeft={RiArrowLeftSLine}
										disabled={currentPage <= 1 || busy}
										onClick={() => setPage(currentPage - 1)}
										data-testid="acp-store-page-prev"
									>
										{t("settings.acp.storePagePrev")}
									</Button>
									<Button
										type="button"
										variant="outline"
										size="s"
										iconRight={RiArrowRightSLine}
										disabled={currentPage >= totalPages || busy}
										onClick={() => setPage(currentPage + 1)}
										data-testid="acp-store-page-next"
									>
										{t("settings.acp.storePageNext")}
									</Button>
								</div>
							</div>
						) : null}
					</>
				)
			) : null}
		</div>
	);
}
