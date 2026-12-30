import {
	RiCloseLine,
	RiDeleteBinLine,
	RiGlobalLine,
	RiImageAddLine,
	RiSmartphoneLine,
	RiUpload2Line,
	RiWebhookLine,
} from "@remixicon/react";
import type { CaptureFrame, StudioMediaAsset, StudioScope } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@thinkrail/ui/dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { CaptureAnnotator } from "../CaptureAnnotator";
import { formatStudioDate, STUDIO_INPUT_CLASS } from "./shared";

export function MediaPickerModal({
	open,
	projectId,
	workspaceId,
	scope,
	onClose,
	onSelect,
}: {
	open: boolean;
	projectId: string;
	workspaceId: string;
	scope: StudioScope;
	onClose: () => void;
	onSelect: (asset: StudioMediaAsset) => void;
}) {
	const t = useT();
	const [items, setItems] = useState<StudioMediaAsset[]>([]);
	const [search, setSearch] = useState("");
	const [busy, setBusy] = useState(false);
	const [annotatingFrame, setAnnotatingFrame] = useState<{
		frame: CaptureFrame;
		title: string;
		source: StudioMediaAsset["source"];
	} | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const load = useCallback(() => {
		if (!open || !projectId) return;
		const run = async () => {
			const res = await getTransport().request("studio.media.list", {
				projectId,
				workspaceId,
				scope: "all",
				...(search.trim() ? { search: search.trim() } : {}),
			});
			setItems(res);
		};
		void run().catch((err) => toast.error(errorText(err)));
	}, [open, projectId, workspaceId, search]);

	useEffect(() => {
		load();
	}, [load]);

	const captureBrowser = () => {
		setBusy(true);
		const run = async () => {
			const frame = await getTransport().request("browser.screenshot", {
				workspaceId,
			});
			setAnnotatingFrame({
				frame: {
					mimeType: frame.mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
					data: frame.data,
					width: frame.width,
					height: frame.height,
				},
				title: t("studio.media.browserCaptureTitle"),
				source: "browser",
			});
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setBusy(false));
	};

	const captureAndroid = () => {
		setBusy(true);
		const run = async () => {
			const shot = await getTransport().request("android.emulator.screen", {});
			setAnnotatingFrame({
				frame: {
					mimeType: "image/png",
					data: shot.data,
					width: shot.width,
					height: shot.height,
				},
				title: t("studio.media.androidCaptureTitle"),
				source: "android",
			});
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setBusy(false));
	};

	const captureLatestHttp = () => {
		setBusy(true);
		const run = async () => {
			const history = await getTransport().request("http.request.history", {
				workspaceId,
				limit: 1,
			});
			const latest = history[0];
			if (!latest) {
				toast.info(t("studio.media.noHttpHistory"));
				return;
			}
			const asset = await getTransport().request("studio.media.captureHttp", {
				projectId,
				workspaceId,
				scope,
				historyId: latest.id,
				title: `${latest.method} ${latest.status ?? ""}`.trim(),
			});
			setItems((prev) => [asset, ...prev]);
			onSelect(asset);
			onClose();
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setBusy(false));
	};

	const handleUploadFile = (file: File | undefined) => {
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			const result = typeof reader.result === "string" ? reader.result : "";
			const base64 = result.slice(result.indexOf(",") + 1);
			if (!base64) return;
			const mime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
			setAnnotatingFrame({
				frame: { mimeType: mime, data: base64, width: 1280, height: 720 },
				title: file.name.replace(/\.[^.]+$/, ""),
				source: "upload",
			});
		};
		reader.readAsDataURL(file);
	};

	const saveAnnotated = (annotated: CaptureFrame, notes: string[]) => {
		setBusy(true);
		const meta = annotatingFrame;
		const run = async () => {
			const asset = await getTransport().request("studio.media.save", {
				projectId,
				workspaceId,
				scope,
				title: meta?.title || t("studio.media.defaultTitle"),
				source: meta?.source ?? "annotated",
				mimeType: annotated.mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
				dataBase64: annotated.data,
				width: annotated.width,
				height: annotated.height,
				...(notes.length > 0 ? { notes: notes.join("\n") } : {}),
			});
			setAnnotatingFrame(null);
			setItems((prev) => [asset, ...prev]);
			onSelect(asset);
			onClose();
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setBusy(false));
	};

	const handleDelete = (id: string) => {
		const run = async () => {
			await getTransport().request("studio.media.delete", { id, projectId, workspaceId });
			setItems((prev) => prev.filter((item) => item.id !== id));
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent className="flex max-h-[85vh] max-w-4xl flex-col gap-12 overflow-hidden bg-container-elevated-bg p-16">
				<DialogHeader className="flex flex-row items-center justify-between gap-8">
					<DialogTitle className="tr-title-compact text-text-default">
						{t("studio.media.pickerTitle")}
					</DialogTitle>
					<IconButton
						icon={RiCloseLine}
						label={t("common.close")}
						variant="ghost"
						size="s"
						onClick={onClose}
					/>
				</DialogHeader>

				{annotatingFrame ? (
					<div className="flex min-h-0 flex-1 flex-col">
						<CaptureAnnotator
							frame={annotatingFrame.frame}
							busy={busy}
							onCancel={() => setAnnotatingFrame(null)}
							onSend={saveAnnotated}
							onSaveToStudio={saveAnnotated}
						/>
					</div>
				) : (
					<>
						<div className="flex flex-wrap items-center gap-8">
							<Button
								variant="outline"
								size="s"
								iconLeft={RiGlobalLine}
								disabled={busy}
								onClick={captureBrowser}
							>
								{t("studio.media.captureBrowser")}
							</Button>
							<Button
								variant="outline"
								size="s"
								iconLeft={RiSmartphoneLine}
								disabled={busy}
								onClick={captureAndroid}
							>
								{t("studio.media.captureAndroid")}
							</Button>
							<Button
								variant="outline"
								size="s"
								iconLeft={RiWebhookLine}
								disabled={busy}
								onClick={captureLatestHttp}
							>
								{t("studio.media.captureHttp")}
							</Button>
							<Button
								variant="outline"
								size="s"
								iconLeft={RiUpload2Line}
								disabled={busy}
								onClick={() => fileInputRef.current?.click()}
							>
								{t("studio.media.uploadImage")}
							</Button>
							<input
								ref={fileInputRef}
								type="file"
								accept="image/png,image/jpeg,image/webp"
								className="hidden"
								onChange={(e) => {
									handleUploadFile(e.currentTarget.files?.[0]);
									e.currentTarget.value = "";
								}}
							/>
							<div className="min-w-48 flex-1">
								<input
									value={search}
									onChange={(e) => setSearch(e.currentTarget.value)}
									placeholder={t("studio.media.searchPlaceholder")}
									className={STUDIO_INPUT_CLASS}
								/>
							</div>
						</div>

						<div className="grid min-h-0 flex-1 grid-cols-2 gap-12 overflow-y-auto sm:grid-cols-3">
							{items.length === 0 ? (
								<div className="col-span-full flex flex-col items-center justify-center gap-8 rounded-md border border-border-muted bg-container-content-bg p-24 text-center">
									<RiImageAddLine className="size-24 text-text-subtle" />
									<p className="tr-text-ui text-text-muted">{t("studio.media.empty")}</p>
								</div>
							) : (
								items.map((asset) => (
									<div
										key={asset.id}
										className="group flex flex-col overflow-hidden rounded-md border border-border-default bg-container-workspace-bg transition-colors hover:border-control-border-active"
									>
										<button
											type="button"
											onClick={() => {
												onSelect(asset);
												onClose();
											}}
											className="flex aspect-video w-full items-center justify-center overflow-hidden bg-container-content-bg p-4"
										>
											<img
												src={asset.url}
												alt={asset.title}
												className="max-h-full max-w-full object-contain"
											/>
										</button>
										<div className="flex items-center justify-between gap-6 border-border-muted border-t px-8 py-6">
											<div className="min-w-0 flex-1">
												<div className="truncate tr-text-ui text-text-default">{asset.title}</div>
												<div className="truncate tr-text-metadata text-text-subtle">
													{asset.source} · {formatStudioDate(asset.updatedAt)}
												</div>
											</div>
											<IconButton
												icon={RiDeleteBinLine}
												label={t("common.delete")}
												variant="ghost"
												size="s"
												onClick={() => handleDelete(asset.id)}
											/>
										</div>
									</div>
								))
							)}
						</div>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
