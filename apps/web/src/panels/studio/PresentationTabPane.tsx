import {
	RiAddLine,
	RiArrowDownLine,
	RiArrowLeftLine,
	RiArrowRightLine,
	RiArrowUpLine,
	RiBarChartBoxLine,
	RiCloseLine,
	RiCodeBoxLine,
	RiDeleteBinLine,
	RiFileCopyLine,
	RiFilePdf2Line,
	RiFilePpt2Line,
	RiFullscreenExitLine,
	RiFullscreenLine,
	RiGlobalLine,
	RiImageAddLine,
	RiLayoutLeftLine,
	RiLayoutRightLine,
	RiPaintBrushLine,
	RiPauseLine,
	RiPlayLine,
	RiRestartLine,
	RiSaveLine,
	RiShapeLine,
	RiSkipForwardLine,
	RiTableLine,
	RiText,
	RiVideoLine,
	RiVolumeUpLine,
	RiZoomInLine,
	RiZoomOutLine,
} from "@remixicon/react";
import {
	type ElementAnimation,
	getPresentationThemePreset,
	PRESENTATION_THEME_PRESETS,
	type PresentationDeck,
	SLIDE_CANVAS_HEIGHT,
	SLIDE_CANVAS_WIDTH,
	type SlideData,
	type SlideElement,
	type SlideTransition,
	STUDIO_COLOR_SWATCHES,
	type StudioMediaAsset,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@thinkrail/ui/dialog";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { randomId } from "@/lib";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import {
	ReadAloudButton,
	setTtsPlaybackRate,
	speakMessage,
	stopSpeaking,
	togglePauseSpeaking,
	useTtsPlayerState,
} from "@/tts";
import { ConfirmDialog } from "../ConfirmDialog";
import { exportPresentationToVideo } from "./exportPresentationVideo";
import { MediaPickerModal } from "./MediaPickerModal";
import { SlideRenderer } from "./SlideRenderer";
import {
	downloadBase64File,
	STUDIO_INPUT_CLASS,
	STUDIO_SELECT_CLASS,
	STUDIO_TEXTAREA_CLASS,
} from "./shared";

const TRANSITION_CLASSES: Record<SlideTransition, string> = {
	none: "",
	fade: "animate-in fade-in duration-300",
	slide: "animate-in fade-in slide-in-from-right-8 duration-300",
	zoom: "animate-in fade-in zoom-in-95 duration-300",
	flip: "animate-in fade-in zoom-in-90 duration-300",
};

function ColorSwatches({
	value,
	onChange,
}: {
	value?: string | undefined;
	onChange: (color: string) => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-4">
			{STUDIO_COLOR_SWATCHES.map((swatch) => (
				<button
					key={swatch}
					type="button"
					aria-label={swatch}
					onClick={() => onChange(swatch)}
					style={{ backgroundColor: swatch }}
					className={cn(
						"size-16 rounded-full border transition-transform",
						value?.toUpperCase() === swatch.toUpperCase()
							? "scale-110 border-text-default ring-2 ring-focus-ring"
							: "border-border-default",
					)}
				/>
			))}
			<input
				type="color"
				value={value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : STUDIO_COLOR_SWATCHES[0]}
				onChange={(e) => onChange(e.currentTarget.value)}
				className="h-20 w-24 cursor-pointer rounded-xs border border-border-default bg-transparent"
			/>
		</div>
	);
}

function buildSlideSpeechText(slide: SlideData | undefined): string {
	if (!slide) return "";
	if (slide.notes?.trim()) return slide.notes.trim();
	const parts: string[] = [];
	for (const el of slide.elements) {
		if (el.type === "text" && el.text?.trim()) {
			parts.push(el.text.trim());
		} else if (el.type === "table") {
			const header = el.headers.join(", ");
			const rows = el.rows.slice(0, 6).map((r) => r.join(", "));
			parts.push(`Tabla: ${header}. ${rows.join(". ")}`);
		} else if (el.type === "chart") {
			const seriesSummary = el.series
				.map((s) => `${s.name}: ${s.values.slice(0, 6).join(", ")}`)
				.join("; ");
			const heading = el.title ? `Gráfico ${el.title}` : "Gráfico de datos";
			parts.push(
				`${heading}. ${el.labels.length > 0 ? `Etiquetas: ${el.labels.slice(0, 6).join(", ")}. ` : ""}${seriesSummary}`,
			);
		}
	}
	return parts.join(". ");
}

export function PresentationTabPane({
	workspaceId,
	projectId,
	presentationId,
	initialPresenting = false,
	onDeleted,
}: {
	workspaceId: string;
	projectId: string;
	presentationId: string;
	initialPresenting?: boolean;
	onDeleted?: () => void;
}) {
	const t = useT();
	const [deck, setDeck] = useState<PresentationDeck | null>(null);
	const [activeSlideIdx, setActiveSlideIdx] = useState(0);
	const [selectedElId, setSelectedElId] = useState<string | null>(null);
	const [zoom, setZoom] = useState(0.68);
	const [showSlidesPanel, setShowSlidesPanel] = useState(true);
	const [showInspector, setShowInspector] = useState(true);
	const [leftWidth, setLeftWidth] = useState(224);
	const [rightWidth, setRightWidth] = useState(280);
	const leftResizeRef = useRef<{ startX: number; startW: number } | null>(null);
	const rightResizeRef = useRef<{ startX: number; startW: number } | null>(null);
	const [presentMode, setPresentMode] = useState<"off" | "expanded" | "fullscreen">(
		initialPresenting ? "expanded" : "off",
	);
	const presenting = presentMode !== "off";
	const [autoAdvance, setAutoAdvance] = useState(false);
	const [showNotes, setShowNotes] = useState(false);
	const [dirty, setDirty] = useState(false);
	const [saving, setSaving] = useState(false);
	const [exporting, setExporting] = useState<"pptx" | "pdf" | null>(null);
	const [videoModalOpen, setVideoModalOpen] = useState(false);
	const [videoIncludeAudio, setVideoIncludeAudio] = useState(true);
	const [videoIncludeNotes, setVideoIncludeNotes] = useState(true);
	const [videoProgress, setVideoProgress] = useState<string | null>(null);
	const [mediaOpen, setMediaOpen] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const stageWrapRef = useRef<HTMLDivElement>(null);
	const ttsPlayer = useTtsPlayerState();
	const autoAdvanceRef = useRef(autoAdvance);
	autoAdvanceRef.current = autoAdvance;

	const load = useCallback(() => {
		const run = async () => {
			const loaded = await getTransport().request("studio.presentation.get", {
				id: presentationId,
				projectId,
				workspaceId,
			});
			setDeck(loaded);
			setDirty(false);
			setActiveSlideIdx(0);
			setSelectedElId(null);
		};
		void run().catch((err) => toast.error(errorText(err)));
	}, [presentationId, projectId, workspaceId]);

	useEffect(() => {
		load();
	}, [load]);

	const fitZoom = useCallback(() => {
		const el = stageWrapRef.current;
		if (!el) return;
		const pad = 48;
		const availW = Math.max(240, el.clientWidth - pad);
		const availH = Math.max(180, el.clientHeight - pad);
		const next = Math.min(availW / SLIDE_CANVAS_WIDTH, availH / SLIDE_CANVAS_HEIGHT, 1.2);
		setZoom(Math.max(0.3, Math.round(next * 100) / 100));
	}, []);

	useEffect(() => {
		if (!deck) return;
		fitZoom();
	}, [deck?.id, showSlidesPanel, showInspector, fitZoom]);

	const activeSlide: SlideData | undefined = deck?.slides[activeSlideIdx] ?? deck?.slides[0];
	const selectedEl = activeSlide?.elements.find((e) => e.id === selectedElId) ?? null;

	const mutateDeck = useCallback((updater: (prev: PresentationDeck) => PresentationDeck) => {
		setDeck((prev) => (prev ? updater(prev) : prev));
		setDirty(true);
	}, []);

	const handleSave = useCallback(() => {
		if (!deck) return;
		setSaving(true);
		const current = deck;
		const run = async () => {
			const saved = await getTransport().request("studio.presentation.update", {
				id: current.id,
				projectId,
				workspaceId,
				title: current.title,
				...(current.subtitle !== undefined ? { subtitle: current.subtitle } : {}),
				tags: current.tags,
				themeId: current.themeId,
				theme: current.theme,
				defaultTransition: current.defaultTransition,
				slides: current.slides,
			});
			setDeck(saved);
			setDirty(false);
			toast.success(t("studio.presentations.saved"));
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setSaving(false));
	}, [deck, projectId, workspaceId, t]);

	const enterPresentMode = useCallback((mode: "expanded" | "fullscreen") => {
		setPresentMode(mode);
		if (mode === "fullscreen" && typeof document !== "undefined") {
			void document.documentElement.requestFullscreen?.().catch(() => {});
		}
	}, []);

	const exitPresentMode = useCallback(() => {
		setPresentMode("off");
		if (typeof document !== "undefined" && document.fullscreenElement) {
			void document.exitFullscreen?.().catch(() => {});
		}
	}, []);

	useEffect(() => {
		const onFsChange = () => {
			if (!document.fullscreenElement && presentMode === "fullscreen") {
				setPresentMode("off");
			}
		};
		document.addEventListener("fullscreenchange", onFsChange);
		return () => document.removeEventListener("fullscreenchange", onFsChange);
	}, [presentMode]);

	// Keyboard shortcuts for presentation mode and editor
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (!deck) return;
			if (presenting) {
				if (e.key === "Escape") {
					exitPresentMode();
				} else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
					e.preventDefault();
					setActiveSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1));
				} else if (e.key === "ArrowLeft" || e.key === "PageUp") {
					e.preventDefault();
					setActiveSlideIdx((i) => Math.max(0, i - 1));
				}
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				handleSave();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [deck, presenting, handleSave, exitPresentMode]);

	const updateActiveSlide = useCallback(
		(patch: Partial<SlideData>) => {
			if (!activeSlide) return;
			mutateDeck((prev) => ({
				...prev,
				slides: prev.slides.map((s) => (s.id === activeSlide.id ? { ...s, ...patch } : s)),
			}));
		},
		[activeSlide, mutateDeck],
	);

	const updateElement = useCallback(
		(elId: string, patch: Partial<SlideElement>) => {
			if (!activeSlide) return;
			mutateDeck((prev) => ({
				...prev,
				slides: prev.slides.map((s) =>
					s.id === activeSlide.id
						? {
								...s,
								elements: s.elements.map((el) =>
									el.id === elId ? ({ ...el, ...patch } as SlideElement) : el,
								),
							}
						: s,
				),
			}));
		},
		[activeSlide, mutateDeck],
	);

	const addElement = (el: SlideElement) => {
		if (!activeSlide) return;
		updateActiveSlide({ elements: [...activeSlide.elements, el] });
		setSelectedElId(el.id);
	};

	const deleteElement = (elId: string) => {
		if (!activeSlide) return;
		updateActiveSlide({ elements: activeSlide.elements.filter((e) => e.id !== elId) });
		if (selectedElId === elId) setSelectedElId(null);
	};

	const addSlide = () => {
		if (!deck) return;
		const nextSlide: SlideData = {
			id: randomId("sld"),
			title: t("studio.presentations.newSlideTitle"),
			layout: "content",
			transition: deck.defaultTransition,
			elements: [
				{
					id: randomId("el"),
					type: "text",
					role: "title",
					text: t("studio.presentations.newSlideTitle"),
					x: 64,
					y: 44,
					width: 1152,
					height: 64,
					fontSize: 38,
					fontWeight: "bold",
					align: "left",
				},
				{
					id: randomId("el"),
					type: "text",
					role: "body",
					text: t("studio.presentations.newSlideBody"),
					x: 64,
					y: 136,
					width: 1152,
					height: 460,
					fontSize: 20,
					bullets: true,
				},
			],
		};
		const nextIdx = activeSlideIdx + 1;
		mutateDeck((prev) => {
			const slides = [...prev.slides];
			slides.splice(nextIdx, 0, nextSlide);
			return { ...prev, slides, slideCount: slides.length };
		});
		setActiveSlideIdx(nextIdx);
		setSelectedElId(null);
	};

	const duplicateSlide = (idx: number) => {
		if (!deck) return;
		const src = deck.slides[idx];
		if (!src) return;
		const copy: SlideData = {
			...src,
			id: randomId("sld"),
			elements: src.elements.map((el) => ({ ...el, id: randomId("el") })),
		};
		mutateDeck((prev) => {
			const slides = [...prev.slides];
			slides.splice(idx + 1, 0, copy);
			return { ...prev, slides, slideCount: slides.length };
		});
		setActiveSlideIdx(idx + 1);
	};

	const moveSlide = (idx: number, delta: -1 | 1) => {
		if (!deck) return;
		const target = idx + delta;
		if (target < 0 || target >= deck.slides.length) return;
		mutateDeck((prev) => {
			const slides = [...prev.slides];
			const [moved] = slides.splice(idx, 1);
			if (moved) slides.splice(target, 0, moved);
			return { ...prev, slides };
		});
		setActiveSlideIdx(target);
	};

	const deleteSlide = (idx: number) => {
		if (!deck || deck.slides.length <= 1) return;
		mutateDeck((prev) => {
			const slides = prev.slides.filter((_, i) => i !== idx);
			return { ...prev, slides, slideCount: slides.length };
		});
		setActiveSlideIdx((cur) => Math.max(0, Math.min(deck.slides.length - 2, cur)));
		setSelectedElId(null);
	};

	const handleExport = (format: "pptx" | "pdf") => {
		if (!deck) return;
		setExporting(format);
		const current = deck;
		const run = async () => {
			if (dirty) {
				await getTransport().request("studio.presentation.update", {
					id: current.id,
					projectId,
					workspaceId,
					title: current.title,
					...(current.subtitle !== undefined ? { subtitle: current.subtitle } : {}),
					tags: current.tags,
					themeId: current.themeId,
					theme: current.theme,
					defaultTransition: current.defaultTransition,
					slides: current.slides,
				});
				setDirty(false);
			}
			const res =
				format === "pptx"
					? await getTransport().request("studio.presentation.exportPptx", {
							id: current.id,
							projectId,
							workspaceId,
						})
					: await getTransport().request("studio.presentation.exportPdf", {
							id: current.id,
							projectId,
							workspaceId,
						});
			if (res.ok && res.dataBase64 && res.fileName) {
				downloadBase64File(
					res.fileName,
					res.dataBase64,
					format === "pptx"
						? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
						: "application/pdf",
				);
				toast.success(t("studio.presentations.exported", { name: res.fileName }));
			} else {
				toast.error(t("studio.presentations.exportFailed"));
			}
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setExporting(null));
	};

	const handleInsertMedia = (asset: StudioMediaAsset) => {
		const aspect = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9;
		const w = Math.min(720, Math.max(320, Math.round(420 * aspect)));
		const h = Math.round(w / aspect);
		addElement({
			id: randomId("el"),
			type: "image",
			src: asset.url,
			mediaId: asset.id,
			alt: asset.title,
			fit: "contain",
			borderRadius: 10,
			x: Math.round((SLIDE_CANVAS_WIDTH - w) / 2),
			y: Math.round((SLIDE_CANVAS_HEIGHT - h) / 2),
			width: w,
			height: h,
		});
	};

	const handleDeleteDeck = () => {
		if (!deck) return;
		const run = async () => {
			await getTransport().request("studio.presentation.delete", {
				id: deck.id,
				projectId,
				workspaceId,
			});
			setConfirmDelete(false);
			onDeleted?.();
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	const speakSlideAt = useCallback(
		(idx: number, restart = false) => {
			if (!deck) return;
			const target = deck.slides[idx];
			if (!target) return;
			const text = buildSlideSpeechText(target);
			if (!text.trim()) return;
			void speakMessage(`slide-${deck.id}-${target.id}`, text, undefined, {
				restart,
				onComplete: () => {
					if (autoAdvanceRef.current && idx < deck.slides.length - 1) {
						const nextIdx = idx + 1;
						setActiveSlideIdx(nextIdx);
						window.setTimeout(() => speakSlideAt(nextIdx, true), 250);
					}
				},
			});
		},
		[deck],
	);

	if (!deck || !activeSlide) {
		return (
			<div className="flex flex-1 items-center justify-center bg-container-workspace-bg p-24 tr-text-ui text-text-muted">
				{t("common.loading")}
			</div>
		);
	}

	const activeTransition = activeSlide.transition ?? deck.defaultTransition;

	// ── Expanded / True Fullscreen Presenter Mode ──────────────────────────
	if (presenting) {
		const slideMessageId = `slide-${deck.id}-${activeSlide.id}`;
		const isSlideAudioActive = ttsPlayer.activeId === slideMessageId;
		const isSlidePaused = isSlideAudioActive && ttsPlayer.phase === "paused";
		const isSlidePlaying = isSlideAudioActive && ttsPlayer.phase === "playing";
		const presentScale =
			typeof window !== "undefined"
				? Math.min(
						(window.innerWidth - 48) / SLIDE_CANVAS_WIDTH,
						(window.innerHeight - (showNotes ? 190 : 96)) / SLIDE_CANVAS_HEIGHT,
					)
				: 0.9;

		const overlayNode = (
			<div
				className={cn(
					"flex flex-col bg-container-content-bg",
					presentMode === "fullscreen" ? "fixed inset-0 z-[100]" : "fixed inset-0 z-50",
				)}
			>
				<div className="flex min-h-0 flex-1 items-center justify-center p-16">
					<div key={activeSlide.id} className={TRANSITION_CLASSES[activeTransition]}>
						<SlideRenderer
							slide={activeSlide}
							theme={deck.theme}
							scale={Math.max(0.3, presentScale)}
							animate
						/>
					</div>
				</div>

				{showNotes && activeSlide.notes ? (
					<div className="mx-auto mb-12 max-w-4xl rounded-md border border-border-default bg-container-header-bg px-16 py-12 tr-text-ui text-text-default shadow-floating">
						{activeSlide.notes}
					</div>
				) : null}

				<div className="pointer-events-none flex shrink-0 items-center justify-center px-16 pb-16">
					<div className="pointer-events-auto flex flex-wrap items-center justify-center gap-8 rounded-full border border-border-default bg-container-header-bg px-12 py-6 shadow-floating">
						<IconButton
							icon={RiArrowLeftLine}
							label={t("studio.presentations.prevSlide")}
							variant="outline"
							size="s"
							disabled={activeSlideIdx <= 0}
							onClick={() => {
								stopSpeaking();
								setActiveSlideIdx((i) => Math.max(0, i - 1));
							}}
						/>
						<span className="min-w-48 text-center tabular-nums tr-text-ui text-text-default">
							{activeSlideIdx + 1} / {deck.slides.length}
						</span>
						<IconButton
							icon={RiArrowRightLine}
							label={t("studio.presentations.nextSlide")}
							variant="outline"
							size="s"
							disabled={activeSlideIdx >= deck.slides.length - 1}
							onClick={() => {
								stopSpeaking();
								setActiveSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1));
							}}
						/>

						<div className="mx-4 h-16 w-px bg-border-default" />

						<IconButton
							icon={isSlidePlaying ? RiPauseLine : RiPlayLine}
							label={
								isSlidePlaying
									? t("studio.presentations.pauseAudio")
									: isSlidePaused
										? t("studio.presentations.resumeAudio")
										: t("studio.presentations.playAudio")
							}
							variant={isSlideAudioActive ? "primary" : "outline"}
							size="s"
							onClick={() => {
								if (isSlideAudioActive) {
									void togglePauseSpeaking();
								} else {
									speakSlideAt(activeSlideIdx, true);
								}
							}}
						/>
						<IconButton
							icon={RiRestartLine}
							label={t("studio.presentations.restartAudio")}
							variant="ghost"
							size="s"
							onClick={() => speakSlideAt(activeSlideIdx, true)}
						/>
						<select
							aria-label={t("studio.presentations.speed")}
							value={ttsPlayer.playbackRate}
							onChange={(e) => setTtsPlaybackRate(Number(e.currentTarget.value))}
							className={cn(STUDIO_SELECT_CLASS, "h-28 rounded-full px-8 py-0 tabular-nums")}
						>
							<option value={0.75}>0.75×</option>
							<option value={1}>1×</option>
							<option value={1.25}>1.25×</option>
							<option value={1.5}>1.5×</option>
							<option value={2}>2×</option>
						</select>
						<Button
							variant={autoAdvance ? "primary" : "outline"}
							size="s"
							iconLeft={RiSkipForwardLine}
							onClick={() => setAutoAdvance((v) => !v)}
						>
							{t("studio.presentations.autoAdvance")}
						</Button>

						<div className="mx-4 h-16 w-px bg-border-default" />

						<Button variant="ghost" size="s" onClick={() => setShowNotes((v) => !v)}>
							{t("studio.presentations.notes")}
						</Button>
						<IconButton
							icon={RiVolumeUpLine}
							label={t("tts.stop")}
							variant="ghost"
							size="s"
							disabled={!isSlideAudioActive}
							onClick={() => stopSpeaking()}
						/>
						<Button
							variant="outline"
							size="s"
							iconLeft={RiFullscreenExitLine}
							onClick={exitPresentMode}
						>
							{t("studio.presentations.exitPresent")}
						</Button>
					</div>
				</div>
			</div>
		);

		return presentMode === "fullscreen" && typeof document !== "undefined"
			? createPortal(overlayNode, document.body)
			: overlayNode;
	}

	// ── PowerPoint Lite Editor ─────────────────────────────────────────────
	return (
		<div className="flex min-h-0 flex-1 flex-col bg-container-workspace-bg">
			{/* Top bar */}
			<div className="flex shrink-0 flex-wrap items-center gap-8 border-border-default border-b bg-container-header-bg px-12 py-8">
				<IconButton
					icon={RiLayoutLeftLine}
					label={t("studio.presentations.toggleSlides")}
					variant={showSlidesPanel ? "primary" : "ghost"}
					size="s"
					onClick={() => setShowSlidesPanel((v) => !v)}
				/>
				<input
					value={deck.title}
					onChange={(e) => {
						const val = e.currentTarget.value;
						mutateDeck((prev) => ({ ...prev, title: val }));
					}}
					className={cn(STUDIO_INPUT_CLASS, "max-w-xs tr-title-compact")}
					aria-label={t("studio.presentations.titlePlaceholder")}
				/>

				<select
					value={deck.themeId}
					onChange={(e) => {
						const nextTheme = getPresentationThemePreset(e.currentTarget.value);
						mutateDeck((prev) => ({ ...prev, themeId: nextTheme.id, theme: nextTheme }));
					}}
					className={STUDIO_SELECT_CLASS}
				>
					{PRESENTATION_THEME_PRESETS.map((preset) => (
						<option key={preset.id} value={preset.id}>
							{preset.name}
						</option>
					))}
				</select>

				<select
					value={deck.defaultTransition}
					onChange={(e) => {
						const tr = e.currentTarget.value as SlideTransition;
						mutateDeck((prev) => ({ ...prev, defaultTransition: tr }));
					}}
					className={STUDIO_SELECT_CLASS}
				>
					<option value="fade">{t("studio.transition.fade")}</option>
					<option value="slide">{t("studio.transition.slide")}</option>
					<option value="zoom">{t("studio.transition.zoom")}</option>
					<option value="flip">{t("studio.transition.flip")}</option>
					<option value="none">{t("studio.transition.none")}</option>
				</select>

				<div className="ml-auto flex flex-wrap items-center gap-6">
					<div className="flex items-center gap-2 rounded-md border border-border-default bg-container-workspace-bg px-4 py-2">
						<IconButton
							icon={RiZoomOutLine}
							label={t("studio.presentations.zoomOut")}
							variant="ghost"
							size="s"
							onClick={() => setZoom((z) => Math.max(0.3, Math.round((z - 0.1) * 100) / 100))}
						/>
						<button
							type="button"
							onClick={fitZoom}
							className="px-4 tr-text-metadata text-text-muted hover:text-text-default"
						>
							{Math.round(zoom * 100)}%
						</button>
						<IconButton
							icon={RiZoomInLine}
							label={t("studio.presentations.zoomIn")}
							variant="ghost"
							size="s"
							onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.1) * 100) / 100))}
						/>
					</div>

					{activeSlide ? (
						<ReadAloudButton
							messageId={`slide-${deck.id}-${activeSlide.id}`}
							text={buildSlideSpeechText(activeSlide)}
						/>
					) : null}

					<Button
						variant="outline"
						size="s"
						iconLeft={RiFullscreenLine}
						onClick={() => enterPresentMode("expanded")}
					>
						{t("studio.presentations.expand")}
					</Button>

					<Button
						variant="primary"
						size="s"
						iconLeft={RiPlayLine}
						onClick={() => enterPresentMode("fullscreen")}
					>
						{t("studio.presentations.present")}
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiFilePpt2Line}
						loading={exporting === "pptx"}
						onClick={() => handleExport("pptx")}
					>
						.pptx
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiFilePdf2Line}
						loading={exporting === "pdf"}
						onClick={() => handleExport("pdf")}
					>
						.pdf
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiVideoLine}
						onClick={() => setVideoModalOpen(true)}
					>
						{t("studio.presentations.exportVideo")}
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiSaveLine}
						loading={saving}
						disabled={!dirty}
						onClick={handleSave}
					>
						{t("common.save")}
					</Button>

					<IconButton
						icon={RiDeleteBinLine}
						label={t("common.delete")}
						variant="ghost"
						size="s"
						onClick={() => setConfirmDelete(true)}
					/>
					<IconButton
						icon={RiLayoutRightLine}
						label={t("studio.presentations.toggleInspector")}
						variant={showInspector ? "primary" : "ghost"}
						size="s"
						onClick={() => setShowInspector((v) => !v)}
					/>
				</div>
			</div>

			{/* Insert toolbar */}
			<div className="flex shrink-0 flex-wrap items-center gap-6 border-border-muted border-b bg-container-content-bg px-12 py-6">
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiText}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "text",
							role: "body",
							text: t("studio.presentations.sampleText"),
							x: 120,
							y: 160,
							width: 480,
							height: 120,
							fontSize: 22,
						})
					}
				>
					{t("studio.presentations.addText")}
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiImageAddLine}
					onClick={() => setMediaOpen(true)}
				>
					{t("studio.presentations.addImage")}
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiShapeLine}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "shape",
							shape: "roundRect",
							fill: deck.theme.surface,
							stroke: deck.theme.primary,
							strokeWidth: 2,
							borderRadius: 14,
							x: 160,
							y: 180,
							width: 340,
							height: 180,
						})
					}
				>
					{t("studio.presentations.addShape")}
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiTableLine}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "table",
							headers: ["Metric", "Q1", "Q2"],
							rows: [
								["Adoption", "42%", "78%"],
								["Latency", "210 ms", "84 ms"],
							],
							x: 100,
							y: 180,
							width: 560,
							height: 220,
						})
					}
				>
					{t("studio.presentations.addTable")}
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiBarChartBoxLine}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "chart",
							chartType: "bar",
							title: "Quarterly Growth",
							labels: ["Q1", "Q2", "Q3", "Q4"],
							series: [{ name: "Growth", values: [24, 48, 66, 92] }],
							showValues: true,
							x: 100,
							y: 160,
							width: 580,
							height: 360,
						})
					}
				>
					{t("studio.presentations.addChart")}
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiCodeBoxLine}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "svg",
							title: "SVG Graphic",
							markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 140"><rect x="10" y="10" width="220" height="120" rx="16" fill="${deck.theme.primary}" opacity="0.2"/><circle cx="120" cy="70" r="38" fill="${deck.theme.primary}"/></svg>`,
							x: 420,
							y: 220,
							width: 280,
							height: 160,
						})
					}
				>
					SVG
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiPaintBrushLine}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "canvas",
							title: "Canvas Diagram",
							backgroundColor: deck.theme.surface,
							commands: [
								{ op: "grid", step: 32, stroke: deck.theme.border },
								{ op: "rect", x: 32, y: 64, w: 140, h: 72, fill: deck.theme.primary, radius: 10 },
								{ op: "arrow", x1: 180, y1: 100, x2: 280, y2: 100, stroke: deck.theme.accent },
								{ op: "circle", cx: 330, cy: 100, r: 40, fill: deck.theme.secondary },
							],
							x: 200,
							y: 180,
							width: 440,
							height: 220,
						})
					}
				>
					Canvas
				</Button>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiGlobalLine}
					onClick={() =>
						addElement({
							id: randomId("el"),
							type: "iframe",
							title: "Live Embed",
							html: "<!doctype html><html><body><p>Interactive Embed</p></body></html>",
							x: 160,
							y: 160,
							width: 640,
							height: 360,
						})
					}
				>
					Iframe
				</Button>
			</div>

			{/* 3-pane workspace: Slide strip | Interactive Stage | Inspector */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				{/* Left slide thumbnails */}
				{showSlidesPanel ? (
					<>
						<div
							style={{ width: leftWidth }}
							className="flex shrink-0 flex-col border-border-default border-r bg-container-sidebar-bg"
						>
							<div className="flex items-center justify-between gap-6 border-border-muted border-b px-12 py-8">
								<span className="truncate tr-text-metadata text-text-muted">
									{t("studio.presentations.slidesCount", { count: deck.slides.length })}
								</span>
								<Button variant="ghost" size="s" iconLeft={RiAddLine} onClick={addSlide}>
									{t("studio.presentations.addSlide")}
								</Button>
							</div>
							<div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-8">
								{deck.slides.map((slide, idx) => (
									<div
										key={slide.id}
										className={cn(
											"flex flex-col gap-6 rounded-md border p-6 transition-colors",
											idx === activeSlideIdx
												? "border-primary bg-primary-subtle"
												: "border-border-muted bg-container-workspace-bg hover:border-control-border-active",
										)}
									>
										<button
											type="button"
											onClick={() => {
												setActiveSlideIdx(idx);
												setSelectedElId(null);
											}}
											className="flex justify-center overflow-hidden rounded-xs"
										>
											<SlideRenderer
												slide={slide}
												theme={deck.theme}
												scale={Math.max(
													0.11,
													Math.min(0.24, (leftWidth - 36) / SLIDE_CANVAS_WIDTH),
												)}
											/>
										</button>
										<div className="flex items-center justify-between gap-4 tr-text-metadata text-text-muted">
											<span className="tabular-nums">#{idx + 1}</span>
											<div className="flex items-center gap-2">
												<IconButton
													icon={RiArrowUpLine}
													label={t("studio.presentations.moveUp")}
													variant="ghost"
													size="s"
													disabled={idx === 0}
													onClick={() => moveSlide(idx, -1)}
												/>
												<IconButton
													icon={RiArrowDownLine}
													label={t("studio.presentations.moveDown")}
													variant="ghost"
													size="s"
													disabled={idx === deck.slides.length - 1}
													onClick={() => moveSlide(idx, 1)}
												/>
												<IconButton
													icon={RiFileCopyLine}
													label={t("studio.presentations.duplicateSlide")}
													variant="ghost"
													size="s"
													onClick={() => duplicateSlide(idx)}
												/>
												<IconButton
													icon={RiDeleteBinLine}
													label={t("common.delete")}
													variant="ghost"
													size="s"
													disabled={deck.slides.length <= 1}
													onClick={() => deleteSlide(idx)}
												/>
											</div>
										</div>
									</div>
								))}
							</div>
						</div>
						<hr
							aria-orientation="vertical"
							aria-valuemin={168}
							aria-valuemax={360}
							aria-valuenow={leftWidth}
							tabIndex={0}
							onPointerDown={(e) => {
								e.preventDefault();
								e.currentTarget.setPointerCapture(e.pointerId);
								leftResizeRef.current = { startX: e.clientX, startW: leftWidth };
							}}
							onPointerMove={(e) => {
								const drag = leftResizeRef.current;
								if (!drag) return;
								setLeftWidth(Math.max(168, Math.min(360, drag.startW + (e.clientX - drag.startX))));
								fitZoom();
							}}
							onPointerUp={(e) => {
								leftResizeRef.current = null;
								if (e.currentTarget.hasPointerCapture(e.pointerId)) {
									e.currentTarget.releasePointerCapture(e.pointerId);
								}
							}}
							onPointerCancel={() => {
								leftResizeRef.current = null;
							}}
							className="m-0 h-full w-4 shrink-0 cursor-col-resize border-0 bg-transparent transition-colors hover:bg-primary"
						/>
					</>
				) : null}

				{/* Center canvas stage */}
				<div
					ref={stageWrapRef}
					className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-container-content-bg p-24"
				>
					<SlideRenderer
						slide={activeSlide}
						theme={deck.theme}
						scale={zoom}
						interactive
						selectedId={selectedElId}
						onSelectElement={setSelectedElId}
						onChangeElement={updateElement}
					/>
				</div>

				{/* Right inspector */}
				{showInspector ? (
					<>
						<hr
							aria-orientation="vertical"
							aria-valuemin={220}
							aria-valuemax={440}
							aria-valuenow={rightWidth}
							tabIndex={0}
							onPointerDown={(e) => {
								e.preventDefault();
								e.currentTarget.setPointerCapture(e.pointerId);
								rightResizeRef.current = { startX: e.clientX, startW: rightWidth };
							}}
							onPointerMove={(e) => {
								const drag = rightResizeRef.current;
								if (!drag) return;
								setRightWidth(
									Math.max(220, Math.min(440, drag.startW + (drag.startX - e.clientX))),
								);
								fitZoom();
							}}
							onPointerUp={(e) => {
								rightResizeRef.current = null;
								if (e.currentTarget.hasPointerCapture(e.pointerId)) {
									e.currentTarget.releasePointerCapture(e.pointerId);
								}
							}}
							onPointerCancel={() => {
								rightResizeRef.current = null;
							}}
							className="m-0 h-full w-4 shrink-0 cursor-col-resize border-0 bg-transparent transition-colors hover:bg-primary"
						/>
						<div
							style={{ width: rightWidth }}
							className="flex shrink-0 flex-col gap-12 overflow-y-auto border-border-default border-l bg-container-sidebar-bg p-12"
						>
							{selectedEl ? (
								<>
									<div className="flex items-center justify-between">
										<span className="tr-title-compact text-text-default">
											{t("studio.presentations.elementInspector")} ({selectedEl.type})
										</span>
										<div className="flex items-center gap-4">
											<IconButton
												icon={RiDeleteBinLine}
												label={t("common.delete")}
												variant="ghost"
												size="s"
												onClick={() => deleteElement(selectedEl.id)}
											/>
											<IconButton
												icon={RiCloseLine}
												label={t("common.close")}
												variant="ghost"
												size="s"
												onClick={() => setSelectedElId(null)}
											/>
										</div>
									</div>

									{selectedEl.type === "text" ? (
										<div className="flex flex-col gap-8">
											<textarea
												rows={4}
												value={selectedEl.text}
												onChange={(e) =>
													updateElement(selectedEl.id, { text: e.currentTarget.value })
												}
												className={STUDIO_TEXTAREA_CLASS}
											/>
											<div className="grid grid-cols-2 gap-8">
												<input
													type="number"
													min={10}
													max={120}
													value={selectedEl.fontSize ?? 18}
													onChange={(e) =>
														updateElement(selectedEl.id, {
															fontSize: Number(e.currentTarget.value) || 18,
														})
													}
													className={STUDIO_INPUT_CLASS}
												/>
												<select
													value={selectedEl.align ?? "left"}
													onChange={(e) =>
														updateElement(selectedEl.id, {
															align: e.currentTarget.value as "left" | "center" | "right",
														})
													}
													className={STUDIO_SELECT_CLASS}
												>
													<option value="left">{t("studio.align.left")}</option>
													<option value="center">{t("studio.align.center")}</option>
													<option value="right">{t("studio.align.right")}</option>
												</select>
											</div>
											<div className="flex flex-wrap gap-6">
												<Button
													variant={selectedEl.fontWeight === "bold" ? "primary" : "outline"}
													size="s"
													onClick={() =>
														updateElement(selectedEl.id, {
															fontWeight: selectedEl.fontWeight === "bold" ? "normal" : "bold",
														})
													}
												>
													B
												</Button>
												<Button
													variant={selectedEl.italic ? "primary" : "outline"}
													size="s"
													onClick={() =>
														updateElement(selectedEl.id, { italic: !selectedEl.italic })
													}
												>
													I
												</Button>
												<Button
													variant={selectedEl.bullets ? "primary" : "outline"}
													size="s"
													onClick={() =>
														updateElement(selectedEl.id, { bullets: !selectedEl.bullets })
													}
												>
													{t("studio.presentations.bullets")}
												</Button>
											</div>
											<div className="flex flex-col gap-4">
												<span className="tr-text-metadata text-text-muted">
													{t("studio.presentations.textColor")}
												</span>
												<ColorSwatches
													value={selectedEl.color ?? deck.theme.text}
													onChange={(c) => updateElement(selectedEl.id, { color: c })}
												/>
											</div>
											<div className="flex flex-col gap-4">
												<span className="tr-text-metadata text-text-muted">
													{t("studio.presentations.bgColor")}
												</span>
												<ColorSwatches
													value={selectedEl.backgroundColor}
													onChange={(c) => updateElement(selectedEl.id, { backgroundColor: c })}
												/>
											</div>
										</div>
									) : null}

									{selectedEl.type === "shape" ? (
										<div className="flex flex-col gap-8">
											<div className="flex flex-col gap-4">
												<span className="tr-text-metadata text-text-muted">
													{t("studio.presentations.fillColor")}
												</span>
												<ColorSwatches
													value={selectedEl.fill}
													onChange={(c) => updateElement(selectedEl.id, { fill: c })}
												/>
											</div>
											<div className="flex flex-col gap-4">
												<span className="tr-text-metadata text-text-muted">
													{t("studio.presentations.strokeColor")}
												</span>
												<ColorSwatches
													value={selectedEl.stroke}
													onChange={(c) => updateElement(selectedEl.id, { stroke: c })}
												/>
											</div>
										</div>
									) : null}

									{selectedEl.type === "chart" ? (
										<div className="flex flex-col gap-8">
											<input
												value={selectedEl.title ?? ""}
												onChange={(e) =>
													updateElement(selectedEl.id, { title: e.currentTarget.value })
												}
												placeholder={t("studio.presentations.chartTitle")}
												className={STUDIO_INPUT_CLASS}
											/>
											<select
												value={selectedEl.chartType}
												onChange={(e) =>
													updateElement(selectedEl.id, {
														chartType: e.currentTarget.value as typeof selectedEl.chartType,
													})
												}
												className={STUDIO_SELECT_CLASS}
											>
												<option value="bar">Bar</option>
												<option value="line">Line</option>
												<option value="area">Area</option>
												<option value="pie">Pie</option>
												<option value="donut">Donut</option>
												<option value="kpi">KPI Cards</option>
											</select>
											<input
												value={selectedEl.labels.join(", ")}
												onChange={(e) =>
													updateElement(selectedEl.id, {
														labels: e.currentTarget.value.split(",").map((s) => s.trim()),
													})
												}
												placeholder="Q1, Q2, Q3, Q4"
												className={STUDIO_INPUT_CLASS}
											/>
											<input
												value={(selectedEl.series[0]?.values ?? []).join(", ")}
												onChange={(e) => {
													const vals = e.currentTarget.value
														.split(",")
														.map((n) => Number(n.trim()) || 0);
													const first = selectedEl.series[0] ?? { name: "Series 1", values: [] };
													updateElement(selectedEl.id, {
														series: [{ ...first, values: vals }, ...selectedEl.series.slice(1)],
													});
												}}
												placeholder="20, 45, 70, 95"
												className={STUDIO_INPUT_CLASS}
											/>
										</div>
									) : null}

									{selectedEl.type === "iframe" ? (
										<div className="flex flex-col gap-8">
											<input
												value={selectedEl.url ?? ""}
												onChange={(e) => {
													const nextUrl = e.currentTarget.value.trim();
													updateElement(selectedEl.id, nextUrl ? { url: nextUrl } : { url: "" });
												}}
												placeholder="https://..."
												className={STUDIO_INPUT_CLASS}
											/>
										</div>
									) : null}

									{selectedEl.type === "svg" ? (
										<textarea
											rows={6}
											value={selectedEl.markup}
											onChange={(e) =>
												updateElement(selectedEl.id, { markup: e.currentTarget.value })
											}
											className={STUDIO_TEXTAREA_CLASS}
										/>
									) : null}

									<div className="flex flex-col gap-4 border-border-muted border-t pt-8">
										<span className="tr-text-metadata text-text-muted">
											{t("studio.presentations.animation")}
										</span>
										<select
											value={selectedEl.animation ?? "none"}
											onChange={(e) =>
												updateElement(selectedEl.id, {
													animation: e.currentTarget.value as ElementAnimation,
												})
											}
											className={STUDIO_SELECT_CLASS}
										>
											<option value="none">{t("studio.transition.none")}</option>
											<option value="fade">{t("studio.transition.fade")}</option>
											<option value="rise">{t("studio.animation.rise")}</option>
											<option value="scale">{t("studio.animation.scale")}</option>
											<option value="slide-left">{t("studio.animation.slideLeft")}</option>
										</select>
									</div>
								</>
							) : (
								<>
									<span className="tr-title-compact text-text-default">
										{t("studio.presentations.slideInspector")} #{activeSlideIdx + 1}
									</span>
									<div className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("studio.presentations.slideBackground")}
										</span>
										<ColorSwatches
											value={activeSlide.backgroundColor ?? deck.theme.background}
											onChange={(c) => updateActiveSlide({ backgroundColor: c })}
										/>
									</div>
									<div className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("studio.presentations.transition")}
										</span>
										<select
											value={activeSlide.transition ?? deck.defaultTransition}
											onChange={(e) =>
												updateActiveSlide({
													transition: e.currentTarget.value as SlideTransition,
												})
											}
											className={STUDIO_SELECT_CLASS}
										>
											<option value="fade">{t("studio.transition.fade")}</option>
											<option value="slide">{t("studio.transition.slide")}</option>
											<option value="zoom">{t("studio.transition.zoom")}</option>
											<option value="flip">{t("studio.transition.flip")}</option>
											<option value="none">{t("studio.transition.none")}</option>
										</select>
									</div>
									<div className="flex flex-col gap-4">
										<span className="tr-text-metadata text-text-muted">
											{t("studio.presentations.notes")}
										</span>
										<textarea
											rows={5}
											value={activeSlide.notes ?? ""}
											onChange={(e) => updateActiveSlide({ notes: e.currentTarget.value })}
											placeholder={t("studio.presentations.notesPlaceholder")}
											className={STUDIO_TEXTAREA_CLASS}
										/>
									</div>
								</>
							)}
						</div>
					</>
				) : null}
			</div>

			<MediaPickerModal
				open={mediaOpen}
				projectId={projectId}
				workspaceId={workspaceId}
				scope={deck.scope}
				onClose={() => setMediaOpen(false)}
				onSelect={handleInsertMedia}
			/>

			<ConfirmDialog
				open={confirmDelete}
				onOpenChange={setConfirmDelete}
				title={t("studio.presentations.deleteTitle")}
				description={t("studio.presentations.deleteBody", { title: deck.title })}
				confirmLabel={t("common.delete")}
				cancelLabel={t("common.cancel")}
				destructive
				onConfirm={handleDeleteDeck}
			/>

			<Dialog
				open={videoModalOpen}
				onOpenChange={(open) => {
					if (!videoProgress) setVideoModalOpen(open);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{t("studio.presentations.videoTitle")}</DialogTitle>
					</DialogHeader>
					<div className="flex flex-col gap-12 pt-8">
						<label className="flex items-center gap-8 tr-text-ui text-text-default">
							<input
								type="checkbox"
								checked={videoIncludeAudio}
								onChange={(e) => setVideoIncludeAudio(e.currentTarget.checked)}
							/>
							<span>{t("studio.presentations.videoIncludeAudio")}</span>
						</label>
						<label className="flex items-center gap-8 tr-text-ui text-text-default">
							<input
								type="checkbox"
								checked={videoIncludeNotes}
								onChange={(e) => setVideoIncludeNotes(e.currentTarget.checked)}
							/>
							<span>{t("studio.presentations.videoIncludeNotes")}</span>
						</label>
						{videoProgress ? (
							<div className="tr-text-metadata text-text-muted">{videoProgress}</div>
						) : null}
						<div className="flex justify-end gap-8">
							<Button
								variant="ghost"
								size="s"
								disabled={Boolean(videoProgress)}
								onClick={() => setVideoModalOpen(false)}
							>
								{t("common.cancel")}
							</Button>
							<Button
								variant="primary"
								size="s"
								loading={Boolean(videoProgress)}
								onClick={() => {
									setVideoProgress(
										t("studio.presentations.videoExporting", {
											current: 1,
											total: deck.slides.length,
										}),
									);
									void exportPresentationToVideo(deck, {
										includeAudio: videoIncludeAudio,
										includeNotes: videoIncludeNotes,
										onProgress: (current, total) => {
											setVideoProgress(
												t("studio.presentations.videoExporting", { current, total }),
											);
										},
									})
										.then(() => {
											toast.success(t("studio.presentations.videoDone"));
											setVideoModalOpen(false);
										})
										.catch((err) => toast.error(errorText(err)))
										.finally(() => setVideoProgress(null));
								}}
							>
								{t("studio.presentations.videoExportStart")}
							</Button>
						</div>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
