import type { ComponentProps, PointerEvent as ReactPointerEvent, Ref } from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	Group,
	type GroupImperativeHandle,
	type Layout,
	Panel,
	type PanelImperativeHandle,
	type PanelSize,
	type SeparatorProps as RrpSeparatorProps,
	Separator,
	useDefaultLayout,
} from "react-resizable-panels";
import { cn } from "./utils";

export interface ImperativePanelGroupHandle {
	getLayout: () => number[];
	setLayout: (sizes: number[]) => void;
}

export interface ImperativePanelHandle {
	collapse: () => void;
	expand: (size?: number) => void;
	getSize: () => number;
	isCollapsed: () => boolean;
	isExpanded: () => boolean;
	resize: (size: number) => void;
}

type LegacySize = number | string;

const asPercent = (value: LegacySize | undefined): string | undefined => {
	if (value === undefined) return undefined;
	if (typeof value === "string") return value;
	return `${value}%`;
};

const asPercentNumber = (value: LegacySize | undefined, fallback = 0): number => {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		const parsed = Number.parseFloat(value);
		return Number.isFinite(parsed) ? parsed : fallback;
	}
	return fallback;
};

interface PanelRecord {
	id: string;
	order?: number;
	sequence: number;
	collapsible: boolean;
	collapsedSize: number;
	collapsed?: boolean;
	onCollapse?: () => void;
	onExpand?: () => void;
}

interface HandleRecord {
	element: HTMLElement | null;
	onDragging?: (active: boolean) => void;
}

interface GroupContextValue {
	registerPanel: (record: Omit<PanelRecord, "sequence">) => () => void;
	registerHandle: (record: HandleRecord) => () => void;
}

const GroupContext = createContext<GroupContextValue | null>(null);

function orderedPanelIds(records: Map<string, PanelRecord>): string[] {
	return [...records.values()]
		.sort((left, right) => {
			if (left.order !== undefined && right.order !== undefined && left.order !== right.order) {
				return left.order - right.order;
			}
			return left.sequence - right.sequence;
		})
		.map((record) => record.id);
}

interface PendingLayoutState {
	groupRef: { current: GroupImperativeHandle | null };
	panelsRef: { current: Map<string, PanelRecord> };
	pendingSizesRef: { current: number[] | null };
	flushScheduledRef: { current: boolean };
	flushRetryRef: { current: number };
}

function flushPendingLayout(state: PendingLayoutState): void {
	const { groupRef, panelsRef, pendingSizesRef, flushScheduledRef, flushRetryRef } = state;
	flushScheduledRef.current = false;
	const sizes = pendingSizesRef.current;
	if (!sizes) return;
	const group = groupRef.current;
	const ids = orderedPanelIds(panelsRef.current);
	if (!group || ids.length !== sizes.length) {
		pendingSizesRef.current = null;
		return;
	}
	const current = group.getLayout();
	const currentIds = Object.keys(current);
	if (currentIds.length === 0) {
		pendingSizesRef.current = null;
		return;
	}
	if (currentIds.length !== ids.length || !ids.every((id) => Object.hasOwn(current, id))) {
		if (flushRetryRef.current >= 3) {
			pendingSizesRef.current = null;
			return;
		}
		flushRetryRef.current += 1;
		flushScheduledRef.current = true;
		requestAnimationFrame(() => flushPendingLayout(state));
		return;
	}
	pendingSizesRef.current = null;
	const layout: Layout = {};
	ids.forEach((id, index) => {
		layout[id] = sizes[index] ?? 0;
	});
	group.setLayout(layout);
}

function listenForPointerRelease(release: () => void): () => void {
	function releaseOnce() {
		window.removeEventListener("pointerup", releaseOnce);
		window.removeEventListener("pointercancel", releaseOnce);
		release();
	}
	window.addEventListener("pointerup", releaseOnce);
	window.addEventListener("pointercancel", releaseOnce);
	return () => {
		window.removeEventListener("pointerup", releaseOnce);
		window.removeEventListener("pointercancel", releaseOnce);
	};
}

interface ResizablePanelGroupProps
	extends Omit<
		ComponentProps<typeof Group>,
		| "direction"
		| "orientation"
		| "defaultLayout"
		| "groupRef"
		| "onLayoutChange"
		| "onLayoutChanged"
	> {
	direction?: "horizontal" | "vertical";
	autoSaveId?: string;
	onLayout?: (sizes: number[]) => void;
	ref?: Ref<ImperativePanelGroupHandle>;
}

interface GroupAdapterProps extends ResizablePanelGroupProps {
	defaultLayout?: Layout | undefined;
	onPersistedLayoutChanged?: ComponentProps<typeof Group>["onLayoutChanged"] | undefined;
}

function GroupAdapter({
	ref,
	direction = "horizontal",
	autoSaveId: _autoSaveId,
	onLayout,
	defaultLayout,
	onPersistedLayoutChanged,
	className,
	children,
	onPointerDownCapture,
	...props
}: GroupAdapterProps) {
	const groupRef = useRef<GroupImperativeHandle>(null);
	const panelsRef = useRef(new Map<string, PanelRecord>());
	const handlesRef = useRef(new Set<HandleRecord>());
	const sequencesRef = useRef(new Map<string, number>());
	const sequenceRef = useRef(0);
	const activeHandleRef = useRef<HandleRecord | null>(null);
	const activeDragCleanupRef = useRef<(() => void) | null>(null);
	const pendingSizesRef = useRef<number[] | null>(null);
	const flushScheduledRef = useRef(false);
	const flushRetryRef = useRef(0);

	const registerPanel = useCallback<GroupContextValue["registerPanel"]>((record) => {
		let sequence = sequencesRef.current.get(record.id);
		if (sequence === undefined) {
			sequence = sequenceRef.current++;
			sequencesRef.current.set(record.id, sequence);
		}
		const entry: PanelRecord = { ...record, sequence };
		panelsRef.current.set(entry.id, entry);
		return () => {
			if (panelsRef.current.get(entry.id) === entry) panelsRef.current.delete(entry.id);
		};
	}, []);

	const registerHandle = useCallback<GroupContextValue["registerHandle"]>((record) => {
		handlesRef.current.add(record);
		return () => {
			handlesRef.current.delete(record);
		};
	}, []);

	const context = useMemo<GroupContextValue>(
		() => ({ registerPanel, registerHandle }),
		[registerPanel, registerHandle],
	);

	const toSizes = useCallback((layout: Layout): number[] => {
		return orderedPanelIds(panelsRef.current).map((id) => layout[id] ?? 0);
	}, []);

	const handleLayoutChange = useCallback(
		(layout: Layout) => {
			for (const panel of panelsRef.current.values()) {
				if (!panel.collapsible) continue;
				const size = layout[panel.id];
				if (typeof size !== "number") continue;
				const collapsed = size <= panel.collapsedSize + 0.001;
				const previous = panel.collapsed;
				panel.collapsed = collapsed;
				if (previous === undefined) {
					if (collapsed) panel.onCollapse?.();
				} else if (previous !== collapsed) {
					if (collapsed) panel.onCollapse?.();
					else panel.onExpand?.();
				}
			}
			onLayout?.(toSizes(layout));
		},
		[onLayout, toSizes],
	);

	const endDrag = useCallback(() => {
		activeDragCleanupRef.current?.();
		activeDragCleanupRef.current = null;
		const handle = activeHandleRef.current;
		if (!handle) return;
		activeHandleRef.current = null;
		handle.onDragging?.(false);
	}, []);

	const pendingLayoutState = useMemo<PendingLayoutState>(
		() => ({
			groupRef,
			panelsRef,
			pendingSizesRef,
			flushScheduledRef,
			flushRetryRef,
		}),
		[],
	);

	const scheduleLayoutFlush = useCallback(() => {
		if (flushScheduledRef.current) return;
		flushScheduledRef.current = true;
		queueMicrotask(() => flushPendingLayout(pendingLayoutState));
	}, [pendingLayoutState]);

	useEffect(() => () => endDrag(), [endDrag]);

	useImperativeHandle(
		ref,
		() => ({
			getLayout: () => toSizes(groupRef.current?.getLayout() ?? {}),
			setLayout: (sizes) => {
				pendingSizesRef.current = [...sizes];
				flushRetryRef.current = 0;
				scheduleLayoutFlush();
			},
		}),
		[scheduleLayoutFlush, toSizes],
	);

	const handlePointerDownCapture = useCallback(
		(event: ReactPointerEvent<HTMLDivElement>) => {
			onPointerDownCapture?.(event);
			if (event.button !== 0) return;
			let nearest: HandleRecord | null = null;
			let nearestDistance = Number.POSITIVE_INFINITY;
			for (const handle of handlesRef.current) {
				const element = handle.element;
				if (!element) continue;
				const rect = element.getBoundingClientRect();
				const dx =
					event.clientX < rect.left
						? rect.left - event.clientX
						: event.clientX > rect.right
							? event.clientX - rect.right
							: 0;
				const dy =
					event.clientY < rect.top
						? rect.top - event.clientY
						: event.clientY > rect.bottom
							? event.clientY - rect.bottom
							: 0;
				const distance = Math.max(dx, dy);
				if (distance <= 12 && distance < nearestDistance) {
					nearest = handle;
					nearestDistance = distance;
				}
			}
			if (!nearest || activeHandleRef.current === nearest) return;
			if (activeHandleRef.current) endDrag();
			activeHandleRef.current = nearest;
			nearest.onDragging?.(true);
			activeDragCleanupRef.current = listenForPointerRelease(endDrag);
		},
		[endDrag, onPointerDownCapture],
	);

	return (
		<GroupContext.Provider value={context}>
			<Group
				{...props}
				data-panel-group=""
				data-panel-group-direction={direction}
				orientation={direction}
				groupRef={groupRef}
				{...(defaultLayout !== undefined ? { defaultLayout } : {})}
				onLayoutChange={handleLayoutChange}
				{...(onPersistedLayoutChanged !== undefined
					? { onLayoutChanged: onPersistedLayoutChanged }
					: {})}
				resizeTargetMinimumSize={{ coarse: 15, fine: 1 }}
				className={cn("flex h-full w-full", className)}
				onPointerDownCapture={handlePointerDownCapture}
			>
				{children}
			</Group>
		</GroupContext.Provider>
	);
}

const noopStorage = { getItem: () => null, setItem: () => {} };

function PersistedGroup({
	autoSaveId,
	...props
}: ResizablePanelGroupProps & { autoSaveId: string }) {
	const storage = typeof localStorage !== "undefined" ? localStorage : noopStorage;
	const persisted = useDefaultLayout({ id: autoSaveId, storage });
	return (
		<GroupAdapter
			{...props}
			defaultLayout={persisted.defaultLayout}
			onPersistedLayoutChanged={persisted.onLayoutChanged}
		/>
	);
}

export function ResizablePanelGroup(props: ResizablePanelGroupProps) {
	return props.autoSaveId ? (
		<PersistedGroup {...props} autoSaveId={props.autoSaveId} />
	) : (
		<GroupAdapter {...props} />
	);
}

interface ResizablePanelProps
	extends Omit<
		ComponentProps<typeof Panel>,
		"ref" | "panelRef" | "defaultSize" | "minSize" | "maxSize" | "collapsedSize" | "onResize"
	> {
	order?: number | undefined;
	defaultSize?: LegacySize | undefined;
	minSize?: LegacySize | undefined;
	maxSize?: LegacySize | undefined;
	collapsedSize?: LegacySize | undefined;
	onCollapse?: (() => void) | undefined;
	onExpand?: (() => void) | undefined;
	onResize?: ((size: number) => void) | undefined;
	ref?: Ref<ImperativePanelHandle> | undefined;
	"data-testid"?: string | undefined;
}

export function ResizablePanel({
	ref,
	id,
	order,
	defaultSize,
	minSize,
	maxSize,
	collapsedSize,
	collapsible,
	onCollapse,
	onExpand,
	onResize,
	"data-testid": testId,
	...props
}: ResizablePanelProps) {
	const context = useContext(GroupContext);
	const generatedId = useId().replace(/:/g, "");
	const panelId = id !== undefined ? String(id) : `panel-${generatedId}`;
	const panelRef = useRef<PanelImperativeHandle>(null);
	const onCollapseRef = useRef(onCollapse);
	const onExpandRef = useRef(onExpand);
	const onResizeRef = useRef(onResize);
	useEffect(() => {
		onCollapseRef.current = onCollapse;
		onExpandRef.current = onExpand;
		onResizeRef.current = onResize;
	});
	useLayoutEffect(() => {
		if (!context) return;
		return context.registerPanel({
			id: panelId,
			...(order !== undefined ? { order } : {}),
			collapsible: Boolean(collapsible),
			collapsedSize: asPercentNumber(collapsedSize),
			onCollapse: () => onCollapseRef.current?.(),
			onExpand: () => onExpandRef.current?.(),
		});
	}, [collapsible, collapsedSize, context, order, panelId]);
	useImperativeHandle(
		ref,
		() => ({
			collapse: () => panelRef.current?.collapse(),
			expand: (size) => {
				if (size === undefined) panelRef.current?.expand();
				else panelRef.current?.resize(`${size}%`);
			},
			getSize: () => panelRef.current?.getSize().asPercentage ?? 0,
			isCollapsed: () => panelRef.current?.isCollapsed() ?? false,
			isExpanded: () => !(panelRef.current?.isCollapsed() ?? false),
			resize: (size) => panelRef.current?.resize(`${size}%`),
		}),
		[],
	);
	const handleResize = useCallback((size: PanelSize) => {
		onResizeRef.current?.(size.asPercentage);
	}, []);
	return (
		<Panel
			{...props}
			id={panelId}
			data-testid={testId ?? `__rrp-panel-${panelId}`}
			data-panel-id={panelId}
			panelRef={panelRef}
			collapsible={collapsible}
			defaultSize={asPercent(defaultSize)}
			minSize={asPercent(minSize)}
			maxSize={asPercent(maxSize)}
			collapsedSize={asPercent(collapsedSize)}
			onResize={handleResize}
		/>
	);
}

type ResizableHandleProps = Omit<RrpSeparatorProps, "elementRef"> & {
	direction?: "horizontal" | "vertical";
	hitAreaMargins?: { coarse: number; fine: number };
	onDragging?: (active: boolean) => void;
	tabIndex?: number | undefined;
};

export function ResizableHandle({
	direction = "horizontal",
	hitAreaMargins: _hitAreaMargins,
	onDragging,
	tabIndex: _tabIndex,
	className,
	disabled,
	onPointerEnter,
	onPointerLeave,
	...props
}: ResizableHandleProps) {
	const context = useContext(GroupContext);
	const handleId = useId().replace(/:/g, "");
	const isVertical = direction === "vertical";
	const elementRef = useRef<HTMLElement | null>(null);
	const onDraggingRef = useRef(onDragging);
	const hoverRef = useRef(false);
	const [handleState, setHandleState] = useState<"inactive" | "hover" | "drag">("inactive");
	const handleRef = useRef<HandleRecord>({ element: null });
	useEffect(() => {
		onDraggingRef.current = onDragging;
	});
	const beginDragging = useCallback((active: boolean) => {
		setHandleState(active ? "drag" : hoverRef.current ? "hover" : "inactive");
		onDraggingRef.current?.(active);
	}, []);
	useEffect(() => {
		handleRef.current.onDragging = beginDragging;
	}, [beginDragging]);
	useEffect(() => {
		if (!context || disabled) return;
		return context.registerHandle(handleRef.current);
	}, [context, disabled]);
	const setElement = useCallback((element: HTMLDivElement | null) => {
		elementRef.current = element;
		handleRef.current.element = element;
	}, []);
	return (
		<Separator
			{...props}
			elementRef={setElement}
			disabled={disabled}
			data-panel-resize-handle-id={handleId}
			data-panel-resize-handle-enabled={disabled ? undefined : ""}
			data-resize-handle-state={disabled ? "inactive" : handleState}
			onPointerEnter={(event) => {
				onPointerEnter?.(event);
				if (disabled) return;
				hoverRef.current = true;
				setHandleState((current) => (current === "drag" ? current : "hover"));
			}}
			onPointerLeave={(event) => {
				onPointerLeave?.(event);
				hoverRef.current = false;
				setHandleState((current) => (current === "drag" ? current : "inactive"));
			}}
			className={cn(
				"relative z-10 shrink-0 before:absolute before:bg-border-default before:transition-colors before:content-['']",
				"data-[resize-handle-state=hover]:before:bg-primary data-[resize-handle-state=drag]:before:bg-primary",
				isVertical
					? "-mb-8 h-9 w-full cursor-row-resize before:inset-x-0 before:top-0 before:h-px focus-visible:outline-hidden focus-visible:before:-top-px focus-visible:before:h-3 focus-visible:before:bg-focus-ring"
					: "-mr-8 w-9 cursor-col-resize before:inset-y-0 before:left-0 before:w-px focus-visible:outline-hidden focus-visible:before:-left-px focus-visible:before:w-3 focus-visible:before:bg-focus-ring",
				className,
			)}
		/>
	);
}
