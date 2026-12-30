import {
	RiArrowGoBackLine,
	RiCloseLine,
	RiExternalLinkLine,
	RiFullscreenExitLine,
	RiFullscreenLine,
} from "@remixicon/react";
import type { NativeDetachedWindowBridge } from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { AndroidEmulatorPane } from "../panels/AndroidEmulatorPane";
import { ArtifactsPanel } from "../panels/ArtifactsPanel";
import { BrowserPane } from "../panels/BrowserPane";
import { DatabasePane } from "../panels/database/DatabasePane";
import { GitPane } from "../panels/GitPane";
import { MemoryPane } from "../panels/MemoryPane";
import { RequestsPane } from "../panels/RequestsPane";
import { SshPane } from "../panels/SshPane";
import { PresentationsPane } from "../panels/studio/PresentationsPane";
import { ReportsPane } from "../panels/studio/ReportsPane";
import { useAppStore } from "../store";
import type { LayoutToolId } from "./layout";

export type WindowableToolId =
	| "browser"
	| "emulator"
	| "memory"
	| "requests"
	| "artifacts"
	| "git"
	| "ssh"
	| "database"
	| "reports"
	| "presentations";

const WINDOWABLE_TOOLS = new Set<LayoutToolId>([
	"browser",
	"emulator",
	"memory",
	"requests",
	"artifacts",
	"git",
	"ssh",
	"database",
	"reports",
	"presentations",
]);

const TOOL_TITLE_KEYS: Record<WindowableToolId, MessageKey> = {
	browser: "workbench.tool.browser",
	emulator: "workbench.tool.emulator",
	memory: "workbench.tool.memory",
	requests: "workbench.tool.requests",
	artifacts: "workbench.tool.artifacts",
	git: "workbench.tool.git",
	ssh: "workbench.tool.ssh",
	database: "workbench.tool.database",
	reports: "workbench.tool.reports",
	presentations: "workbench.tool.presentations",
};

const DETACHED_CHANNEL = "thinkrail-detached-tools";

type DetachedChannelMessage =
	{ type: "dock"; key: string } | { type: "close-detached"; key: string };

function readNativeDetachedBridge(): NativeDetachedWindowBridge | undefined {
	if (typeof window === "undefined") return undefined;
	const bridge = Reflect.get(window, "__THINKRAIL_DETACHED_WINDOW__");
	if (
		typeof bridge === "object" &&
		bridge !== null &&
		"open" in bridge &&
		"close" in bridge &&
		"subscribeClosed" in bridge
	) {
		return bridge as NativeDetachedWindowBridge;
	}
	return undefined;
}

export function isWindowableTool(tool: LayoutToolId): tool is WindowableToolId {
	return WINDOWABLE_TOOLS.has(tool);
}

export function detachedToolKey(workspaceId: string, tool: WindowableToolId): string {
	return `${workspaceId}:${tool}`;
}

export function readDetachedToolRoute(
	search = typeof window !== "undefined" ? window.location.search : "",
): { workspaceId: string; tool: WindowableToolId } | null {
	const params = new URLSearchParams(search);
	const tool = params.get("detachedTool");
	const workspaceId = params.get("workspaceId");
	if (!tool || !workspaceId || !isWindowableTool(tool as LayoutToolId)) return null;
	return { workspaceId, tool: tool as WindowableToolId };
}

function detachedToolUrl(workspaceId: string, tool: WindowableToolId): string {
	const url = new URL(window.location.href);
	url.search = "";
	url.hash = "";
	url.searchParams.set("detachedTool", tool);
	url.searchParams.set("workspaceId", workspaceId);
	return url.toString();
}

export function useDetachedTools(workspaceId: string) {
	const t = useT();
	const [detached, setDetached] = useState<ReadonlySet<WindowableToolId>>(() => new Set());

	const markDocked = useCallback((tool: WindowableToolId) => {
		setDetached((current) => {
			if (!current.has(tool)) return current;
			const next = new Set(current);
			next.delete(tool);
			return next;
		});
	}, []);

	useEffect(() => {
		const bridge = readNativeDetachedBridge();
		const unsubscribeNative = bridge?.subscribeClosed((key) => {
			const prefix = `${workspaceId}:`;
			if (!key.startsWith(prefix)) return;
			const tool = key.slice(prefix.length) as LayoutToolId;
			if (isWindowableTool(tool)) markDocked(tool);
		});
		const channel =
			typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(DETACHED_CHANNEL) : null;
		const onMessage = (event: MessageEvent<DetachedChannelMessage>) => {
			if (event.data?.type !== "dock") return;
			const prefix = `${workspaceId}:`;
			if (!event.data.key.startsWith(prefix)) return;
			const tool = event.data.key.slice(prefix.length) as LayoutToolId;
			if (isWindowableTool(tool)) markDocked(tool);
		};
		channel?.addEventListener("message", onMessage);
		return () => {
			unsubscribeNative?.();
			channel?.removeEventListener("message", onMessage);
			channel?.close();
		};
	}, [markDocked, workspaceId]);

	const openWindow = useCallback(
		(tool: WindowableToolId) => {
			const key = detachedToolKey(workspaceId, tool);
			const url = detachedToolUrl(workspaceId, tool);
			const title = t(TOOL_TITLE_KEYS[tool]);
			setDetached((current) => {
				const next = new Set(current);
				next.add(tool);
				return next;
			});
			const bridge = readNativeDetachedBridge();
			if (bridge) {
				void bridge.open({ key, url, title });
				return;
			}
			window.open(url, `thinkrail-detached-${key}`, "popup=yes,width=1180,height=780");
		},
		[t, workspaceId],
	);

	const dockWindow = useCallback(
		(tool: WindowableToolId) => {
			const key = detachedToolKey(workspaceId, tool);
			markDocked(tool);
			const bridge = readNativeDetachedBridge();
			if (bridge) {
				void bridge.close(key);
			}
			if (typeof BroadcastChannel !== "undefined") {
				const channel = new BroadcastChannel(DETACHED_CHANNEL);
				channel.postMessage({ type: "close-detached", key } satisfies DetachedChannelMessage);
				channel.close();
			}
		},
		[markDocked, workspaceId],
	);

	return { detached, openWindow, dockWindow };
}

export function ToolSurfaceActions({
	expanded,
	detached,
	onToggleExpand,
	onToggleWindow,
}: {
	expanded: boolean;
	detached: boolean;
	onToggleExpand: () => void;
	onToggleWindow: () => void;
}) {
	const t = useT();
	return (
		<>
			<IconButton
				variant="ghost"
				size="m"
				icon={detached ? RiArrowGoBackLine : RiExternalLinkLine}
				label={
					detached ? t("workbench.toolSurface.dockBack") : t("workbench.toolSurface.openWindow")
				}
				tooltip={
					detached ? t("workbench.toolSurface.dockBack") : t("workbench.toolSurface.openWindow")
				}
				onClick={onToggleWindow}
				className="shrink-0 self-center"
			/>
			<IconButton
				variant="ghost"
				size="m"
				icon={expanded ? RiFullscreenExitLine : RiFullscreenLine}
				label={expanded ? t("workbench.toolSurface.collapse") : t("workbench.toolSurface.expand")}
				tooltip={expanded ? t("workbench.toolSurface.collapse") : t("workbench.toolSurface.expand")}
				onClick={onToggleExpand}
				className="shrink-0 self-center"
			/>
		</>
	);
}

export function ToolSurfacePlaceholder({
	mode,
	onRestore,
}: {
	mode: "expanded" | "detached";
	onRestore: () => void;
}) {
	const t = useT();
	return (
		<div className="flex h-full flex-col items-center justify-center gap-12 p-16 text-center">
			<p className="tr-text-ui text-text-muted">
				{mode === "expanded"
					? t("workbench.toolSurface.expandedPlaceholder")
					: t("workbench.toolSurface.detachedPlaceholder")}
			</p>
			<Button variant="outline" size="m" iconLeft={RiArrowGoBackLine} onClick={onRestore}>
				{mode === "expanded"
					? t("workbench.toolSurface.collapse")
					: t("workbench.toolSurface.dockBack")}
			</Button>
		</div>
	);
}

export function ExpandedToolModal({
	tool,
	onClose,
	onOpenWindow,
	children,
}: {
	tool: WindowableToolId;
	onClose: () => void;
	onOpenWindow: () => void;
	children: ReactNode;
}) {
	const t = useT();
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.stopPropagation();
				onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [onClose]);

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={t(TOOL_TITLE_KEYS[tool])}
			className="fixed inset-0 z-50 flex flex-col bg-container-content-bg"
		>
			<header className="flex h-panel-header-row shrink-0 items-center justify-between border-border-muted border-b bg-container-header-bg px-12">
				<span className="truncate tr-title-compact text-text-default">
					{t(TOOL_TITLE_KEYS[tool])}
				</span>
				<div className="flex items-center gap-4">
					<IconButton
						variant="ghost"
						size="m"
						icon={RiExternalLinkLine}
						label={t("workbench.toolSurface.openWindow")}
						tooltip={t("workbench.toolSurface.openWindow")}
						onClick={onOpenWindow}
					/>
					<IconButton
						variant="ghost"
						size="m"
						icon={RiFullscreenExitLine}
						label={t("workbench.toolSurface.collapse")}
						tooltip={t("workbench.toolSurface.collapse")}
						onClick={onClose}
					/>
					<IconButton
						variant="ghost"
						size="m"
						icon={RiCloseLine}
						label={t("workbench.toolSurface.collapse")}
						onClick={onClose}
					/>
				</div>
			</header>
			<div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
		</div>
	);
}

function DetachedToolBody({ tool, workspaceId }: { tool: WindowableToolId; workspaceId: string }) {
	switch (tool) {
		case "browser":
			return <BrowserPane workspaceId={workspaceId} />;
		case "emulator":
			return <AndroidEmulatorPane workspaceId={workspaceId} />;
		case "memory":
			return <MemoryPane workspaceId={workspaceId} />;
		case "requests":
			return <RequestsPane workspaceId={workspaceId} />;
		case "artifacts":
			return <ArtifactsPanel workspaceId={workspaceId} failed={false} onRetry={() => {}} />;
		case "git":
			return <GitPane workspaceId={workspaceId} />;
		case "ssh":
			return <SshPane workspaceId={workspaceId} />;
		case "database":
			return <DatabasePane workspaceId={workspaceId} />;
		case "reports":
			return <ReportsPane workspaceId={workspaceId} />;
		case "presentations":
			return <PresentationsPane workspaceId={workspaceId} />;
	}
}

export function DetachedToolView({
	tool,
	workspaceId,
}: {
	tool: WindowableToolId;
	workspaceId: string;
}) {
	const t = useT();
	const workspaceName = useAppStore(
		(s) =>
			Object.values(s.workspaces)
				.flat()
				.find((entry) => entry?.id === workspaceId)?.name,
	);
	const key = detachedToolKey(workspaceId, tool);

	const dockBack = useCallback(() => {
		if (typeof BroadcastChannel !== "undefined") {
			const channel = new BroadcastChannel(DETACHED_CHANNEL);
			channel.postMessage({ type: "dock", key } satisfies DetachedChannelMessage);
			channel.close();
		}
		window.close();
	}, [key]);

	useEffect(() => {
		const channel =
			typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(DETACHED_CHANNEL) : null;
		const onMessage = (event: MessageEvent<DetachedChannelMessage>) => {
			if (event.data?.type === "close-detached" && event.data.key === key) {
				window.close();
			}
		};
		const onUnload = () => {
			channel?.postMessage({ type: "dock", key } satisfies DetachedChannelMessage);
		};
		channel?.addEventListener("message", onMessage);
		window.addEventListener("beforeunload", onUnload);
		return () => {
			window.removeEventListener("beforeunload", onUnload);
			channel?.removeEventListener("message", onMessage);
			channel?.close();
		};
	}, [key]);

	return (
		<div className="flex h-screen w-screen flex-col bg-container-content-bg text-text-default">
			<header className="flex h-panel-header-row shrink-0 items-center justify-between border-border-muted border-b bg-container-header-bg px-12">
				<div className="flex min-w-0 items-center gap-8">
					<span className="truncate tr-title-compact text-text-default">
						{t(TOOL_TITLE_KEYS[tool])}
					</span>
					{workspaceName ? (
						<span className="truncate tr-text-metadata text-text-muted">{workspaceName}</span>
					) : null}
				</div>
				<Button variant="outline" size="m" iconLeft={RiArrowGoBackLine} onClick={dockBack}>
					{t("workbench.toolSurface.dockBack")}
				</Button>
			</header>
			<div className="relative min-h-0 flex-1 overflow-hidden">
				<ErrorBoundary
					label={t("shell.workbench.panel.tool", { tool })}
					reportId={`${tool}_detached`}
					resetKeys={[workspaceId, tool]}
				>
					<DetachedToolBody tool={tool} workspaceId={workspaceId} />
				</ErrorBoundary>
			</div>
		</div>
	);
}
