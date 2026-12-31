import { presentationTabId, reportTabId, useAppStore } from "@/store";

export const STUDIO_INPUT_CLASS =
	"h-control-m w-full min-w-0 rounded-md border border-transparent bg-control-bg px-12 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-workspace-bg focus-visible:focus-ring disabled:cursor-not-allowed disabled:bg-control-disabled-bg disabled:text-control-disabled-text";

export const STUDIO_SELECT_CLASS =
	"h-control-m min-w-0 rounded-md border border-transparent bg-control-bg px-8 text-text-default tr-text-metadata transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-workspace-bg focus-visible:focus-ring";

export const STUDIO_TEXTAREA_CLASS =
	"w-full min-w-0 rounded-md border border-transparent bg-control-bg p-12 text-text-default tr-code-text placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-workspace-bg focus-visible:focus-ring";

export function openReportTab(params: {
	workspaceId: string;
	projectId: string;
	reportId: string;
	title: string;
}): void {
	useAppStore.getState().openTab(
		{
			kind: "report",
			id: reportTabId(params.workspaceId, params.reportId),
			workspaceId: params.workspaceId,
			name: params.title.trim() || "Report",
			reportId: params.reportId,
			projectId: params.projectId,
		},
		"keep",
		true,
	);
}

export function openPresentationTab(params: {
	workspaceId: string;
	projectId: string;
	presentationId: string;
	title: string;
	startPresenting?: boolean;
}): void {
	useAppStore.getState().openTab(
		{
			kind: "presentation",
			id: presentationTabId(params.workspaceId, params.presentationId),
			workspaceId: params.workspaceId,
			name: params.title.trim() || "Presentation",
			presentationId: params.presentationId,
			projectId: params.projectId,
			...(params.startPresenting ? { startPresenting: true } : {}),
		},
		"keep",
		true,
	);
}

export function downloadBase64File(fileName: string, base64: string, mimeType: string): void {
	const raw = atob(base64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i += 1) {
		bytes[i] = raw.charCodeAt(i);
	}
	const blob = new Blob([bytes], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = fileName;
	anchor.rel = "noopener";
	document.body.append(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatStudioDate(timestamp: number): string {
	return new Date(timestamp).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

export function parseTagsInput(raw: string): string[] {
	return raw
		.split(",")
		.map((part) => part.trim().toLowerCase())
		.filter(Boolean);
}
