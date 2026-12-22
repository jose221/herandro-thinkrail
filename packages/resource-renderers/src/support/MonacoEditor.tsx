import { useT } from "@thinkrail/locales/react";
import { onFontsChange } from "@thinkrail/ui/fonts";
import { readingCommand } from "@thinkrail/ui/reading";
import type { editor } from "monaco-editor/editor/editor.api.js";
import {
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type ResourceHost, useResourceHost, useResourcePreferences } from "../host";
import type { ResourceViewProps, SurfaceReview } from "../registry";
import { MonacoReviewZones } from "./MonacoReviewZones";
import { decorateEditorContextMenus } from "./monacoMenuIcons";
import {
	applyDebugDecorations,
	applyModelDiagnostics,
	attachDebugGutter,
	attachEditorSaveCommand,
	createFileEditor,
	disposeFileEditor,
	editorFont,
	ensureMonaco,
	fileEditorOptions,
	readCode,
	remeasureEditorFonts,
	revealLineNow,
	syncFileModel,
} from "./monacoSetup";
import { READER_SCOPE, useReaderKeys } from "./readingSurface";
import { focusCommentCardWhenRendered } from "./revealFocus";
import {
	applyReviewDecorations,
	attachReviewCommenting,
	attachReviewThreads,
	type MonacoReviewZoneState,
	type ReviewCommenting,
} from "./reviewWidgets";

function focusLine(review: SurfaceReview): number | null {
	const range = review.focus?.anchor.selectors.find((selector) => selector.kind === "lineRange");
	return range?.kind === "lineRange" ? range.startLine : null;
}

const NATIVE_READING_KEYS = new Set(["PageUp", "PageDown", "ArrowLeft", "ArrowRight"]);

function isEditorViewState(value: unknown): value is editor.ICodeEditorViewState {
	if (typeof value !== "object" || value === null) return false;
	return Array.isArray(Reflect.get(value, "cursorState")) && Reflect.has(value, "viewState");
}

export function warm(host: ResourceHost): void {
	ensureMonaco(host);
}

export default function MonacoEditor({
	resource,
	content,
	review,
	viewState,
	onViewState,
	reveal,
	onRevealHandled,
	editable = false,
	onChange,
	onSave,
	onCursorChange,
	onDiagnosticsChange,
	debug,
}: ResourceViewProps) {
	const t = useT();
	const host = useResourceHost();
	const readerKeys = useReaderKeys();
	const { fileLineWidth, fileLineWidthBounded } = useResourcePreferences();
	ensureMonaco(host);
	const scope = useId().replace(/[^\w-]/g, "");
	const path = resource.path;
	const text = content.kind === "text" ? content.text : "";
	const commentLabels = {
		selection: t("review.widget.commentOnSelection"),
		line: t("viewer.code.commentOnLine"),
	};
	const font = useSyncExternalStore(onFontsChange, editorFont);
	const options = fileEditorOptions(
		t,
		fileLineWidth,
		fileLineWidthBounded,
		resource.path,
		font,
		editable,
		debug !== undefined,
	);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const commentingRef = useRef<ReviewCommenting | null>(null);
	const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
	const threadsRef = useRef<ReturnType<typeof attachReviewThreads> | null>(null);
	const decorationsRef = useRef<string[]>([]);
	const debugDecorationsRef = useRef<string[]>([]);
	const syncingModelRef = useRef(false);
	const freshMountRef = useRef(false);
	const appliedRef = useRef({ scope, workspaceId: resource.workspaceId, path, text, options });
	const diagTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const diagSeqRef = useRef(0);
	const latestRef = useRef({
		scope,
		workspaceId: resource.workspaceId,
		path,
		text,
		options,
		commentLabels,
		viewState,
		review,
		onViewState,
		readerKeys,
		onChange,
		onSave,
		onCursorChange,
		onDiagnosticsChange,
		debug,
	});
	const [reviewZones, setReviewZones] = useState<MonacoReviewZoneState>({
		threads: [],
		composer: null,
	});

	useLayoutEffect(() => {
		latestRef.current = {
			scope,
			workspaceId: resource.workspaceId,
			path,
			text,
			options,
			commentLabels,
			viewState,
			review,
			onViewState,
			readerKeys,
			onChange,
			onSave,
			onCursorChange,
			onDiagnosticsChange,
			debug,
		};
	});

	const scheduleDiagnostics = useEffectEvent(() => {
		const codeEditor = editorRef.current;
		const diagnose = host.code.diagnostics;
		const model = codeEditor?.getModel();
		if (!diagnose || !model || model.isDisposed()) return;
		if (diagTimerRef.current) clearTimeout(diagTimerRef.current);
		const seq = ++diagSeqRef.current;
		const targetWorkspaceId = latestRef.current.workspaceId;
		const targetPath = latestRef.current.path;
		const targetText = model.getValue();
		diagTimerRef.current = setTimeout(() => {
			void diagnose({ workspaceId: targetWorkspaceId, path: targetPath, text: targetText })
				.then((diags) => {
					if (seq === diagSeqRef.current && !model.isDisposed()) {
						applyModelDiagnostics(model, diags);
						latestRef.current.onDiagnosticsChange?.(diags);
					}
				})
				.catch(() => {});
		}, 350);
	});

	useLayoutEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const mount = latestRef.current;
		const codeEditor = createFileEditor(container, mount);
		editorRef.current = codeEditor;
		freshMountRef.current = true;
		appliedRef.current = {
			scope: mount.scope,
			workspaceId: mount.workspaceId,
			path: mount.path,
			text: mount.text,
			options: mount.options,
		};
		const menuIcons = decorateEditorContextMenus(codeEditor);
		if (isEditorViewState(mount.viewState)) codeEditor.restoreViewState(mount.viewState);
		const threads = mount.review ? attachReviewThreads(codeEditor, setReviewZones) : null;
		const commenting = threads
			? attachReviewCommenting(codeEditor, threads, mount.commentLabels)
			: null;
		threadsRef.current = threads;
		commentingRef.current = commenting;
		const reading = () => codeEditor.getRawOptions().readOnly === true;
		const textFocus = codeEditor.onDidFocusEditorText(() => {
			container.setAttribute("data-text-entry", reading() ? "false" : "true");
		});
		const textBlur = codeEditor.onDidBlurEditorText(() => {
			container.removeAttribute("data-text-entry");
		});
		const contentChange = codeEditor.onDidChangeModelContent(() => {
			if (syncingModelRef.current) return;
			const value = codeEditor.getValue();
			appliedRef.current = { ...appliedRef.current, text: value };
			latestRef.current.onChange?.(value);
			scheduleDiagnostics();
		});
		const cursorChange = codeEditor.onDidChangeCursorPosition((event) => {
			latestRef.current.onCursorChange?.({
				line: event.position.lineNumber,
				column: event.position.column,
			});
		});
		const saveCmd = attachEditorSaveCommand(codeEditor, () => {
			latestRef.current.onSave?.();
		});
		const debugGutter = attachDebugGutter(codeEditor, (line) => {
			latestRef.current.debug?.onToggleBreakpoint(line);
		});
		const readingKeys = codeEditor.onKeyDown((event) => {
			const press = event.browserEvent;
			if (!reading() || !codeEditor.hasTextFocus() || NATIVE_READING_KEYS.has(press.key)) return;
			const keys = latestRef.current.readerKeys;
			const command = readingCommand(press, keys, keys.match(press, { textEntry: false }));
			if (!command) return;
			event.preventDefault();
			event.stopPropagation();
			readCode(codeEditor, command);
		});
		return () => {
			if (diagTimerRef.current) clearTimeout(diagTimerRef.current);
			const currentModel = codeEditor.getModel();
			if (currentModel && !currentModel.isDisposed()) applyModelDiagnostics(currentModel, []);
			debugGutter.dispose();
			saveCmd.dispose();
			cursorChange.dispose();
			contentChange.dispose();
			readingKeys.dispose();
			textFocus.dispose();
			textBlur.dispose();
			const saved = codeEditor.saveViewState();
			if (saved) latestRef.current.onViewState?.(saved);
			menuIcons.dispose();
			commenting?.dispose();
			threads?.dispose();
			threadsRef.current = null;
			commentingRef.current = null;
			editorRef.current = null;
			decorationsRef.current = [];
			debugDecorationsRef.current = [];
			disposeFileEditor(codeEditor);
		};
	}, []);

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		const applied = appliedRef.current;
		if (
			!codeEditor ||
			(applied.scope === scope &&
				applied.workspaceId === resource.workspaceId &&
				applied.path === path &&
				applied.text === text)
		) {
			return;
		}
		syncingModelRef.current = true;
		try {
			syncFileModel(
				codeEditor,
				{ scope, workspaceId: resource.workspaceId, path, text },
				applied.text,
			);
			appliedRef.current = { ...applied, scope, workspaceId: resource.workspaceId, path, text };
			syncingModelRef.current = false;
		} catch (error) {
			syncingModelRef.current = false;
			throw error;
		}
	}, [scope, resource.workspaceId, path, text]);

	useEffect(() => {
		const codeEditor = editorRef.current;
		if (!codeEditor) return;
		scheduleDiagnostics();
		const unsub = host.code.subscribeDiagnostics?.(resource.workspaceId, path, (diags) => {
			const currentModel = codeEditor.getModel();
			if (currentModel && !currentModel.isDisposed()) {
				applyModelDiagnostics(currentModel, diags);
				latestRef.current.onDiagnosticsChange?.(diags);
			}
		});
		return () => {
			unsub?.();
		};
	}, [host.code, resource.workspaceId, path]);

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		if (!codeEditor) return;
		debugDecorationsRef.current = applyDebugDecorations(
			codeEditor,
			debugDecorationsRef.current,
			debug?.breakpoints ?? [],
			debug?.pausedLine,
		);
	}, [debug?.breakpoints, debug?.pausedLine]);

	useLayoutEffect(() => {
		commentingRef.current?.setLabels(commentLabels);
	}, [commentLabels]);

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		if (!codeEditor || appliedRef.current.options === options) return;
		appliedRef.current = { ...appliedRef.current, options };
		codeEditor.updateOptions(options);
	}, [options]);

	useEffect(() => remeasureEditorFonts(font), [font]);

	const closeComposer = () => threadsRef.current?.closeComposer();
	const returnFocus = (line?: number) => {
		const codeEditor = editorRef.current;
		if (!codeEditor) return;
		if (line !== undefined) codeEditor.setPosition({ lineNumber: line, column: 1 });
		codeEditor.focus();
	};
	const layoutReviewZones = () => threadsRef.current?.layout();

	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		const freshMount = freshMountRef.current;
		freshMountRef.current = false;
		if (!review || !codeEditor) return;
		threadsRef.current?.setThreads(review.threads);
		decorationsRef.current = applyReviewDecorations(
			codeEditor,
			decorationsRef.current,
			review.threads,
		);
		const line = focusLine(review);
		if (line === null) return;
		if (freshMount) revealLineNow(codeEditor, line);
		else codeEditor.revealLineInCenter(line);
		const focus = review.focus;
		if (focus?.moveFocus) focusCommentCardWhenRendered(() => containerRef.current, focus.id);
		review.onFocusHandled();
	}, [review]);

	const revealLine = reveal?.line;
	const revealColumn = reveal?.column;
	const revealLength = reveal?.length;
	const revealTick = reveal?.tick;
	const revealHandled = useEffectEvent((tick: number) => onRevealHandled?.(tick));
	useLayoutEffect(() => {
		const codeEditor = editorRef.current;
		if (!codeEditor || revealLine === undefined || revealTick === undefined) return;
		revealLineNow(codeEditor, revealLine);
		const column = revealColumn ?? 1;
		codeEditor.setSelection({
			startLineNumber: revealLine,
			startColumn: column,
			endLineNumber: revealLine,
			endColumn: column + (revealLength ?? 0),
		});
		revealHandled(revealTick);
	}, [revealLine, revealColumn, revealLength, revealTick]);

	return (
		<>
			<div
				ref={containerRef}
				data-focus-default
				data-key-scope={READER_SCOPE}
				className="h-full w-full text-left"
			/>
			<MonacoReviewZones
				zones={reviewZones}
				review={review}
				onCloseComposer={closeComposer}
				onReturnFocus={returnFocus}
				onRendered={layoutReviewZones}
			/>
		</>
	);
}
