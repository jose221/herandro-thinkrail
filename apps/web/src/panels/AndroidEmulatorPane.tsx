import {
	RiAddLine,
	RiAndroidLine,
	RiArrowDownSLine,
	RiArrowGoBackLine,
	RiArrowUpSLine,
	RiDeleteBinLine,
	RiEdit2Line,
	RiFileCopyLine,
	RiHome2Line,
	RiLinksLine,
	RiMarkPenLine,
	RiPlayLine,
	RiRecordCircleLine,
	RiRefreshLine,
	RiScreenshotLine,
	RiSettings3Line,
	RiSparklingLine,
	RiStackLine,
	RiStopCircleLine,
	RiStopLine,
	RiSubtractLine,
	RiTerminalBoxLine,
	RiTimeLine,
	RiVolumeDownLine,
	RiVolumeUpLine,
} from "@remixicon/react";
import {
	ANDROID_EMULATOR_CAPTURE_PROTOCOL_VERSION,
	ANDROID_EMULATOR_PROTOCOL_VERSION,
	ANDROID_STREAM_PROTOCOL_VERSION,
	type AndroidDisplayMode,
	type AndroidEmulatorDetails,
	type AndroidEmulatorLogs,
	type AndroidEmulatorScreenshot,
	type AndroidEmulatorState,
	type AndroidEmulatorStatus,
	type AndroidFramePush,
	type AndroidKeyEvent,
	type AndroidLogPush,
	type AndroidPerformanceMode,
	type CaptureFrame,
	TOOL_SYNC_PROTOCOL_VERSION,
	WS_CHANNELS,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { isImeComposing } from "@thinkrail/ui/keyboard";
import { ToggleSegment } from "@thinkrail/ui/toggle-segment";
import { cn } from "@thinkrail/ui/utils";
import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeChatSessionId } from "../lib/activeChatSession";
import { announceMediaCapture } from "../lib/mediaCapture";
import { toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { AndroidApkPicker } from "./AndroidApkPicker";
import { CaptureAnnotator } from "./CaptureAnnotator";
import { DebugConsoleHighlightsDialog } from "./DebugConsoleHighlightsDialog";
import {
	ANDROID_LOGCAT_HIGHLIGHT_STORAGE_KEY,
	ansiStyleClasses,
	type ConsoleHighlightPrefs,
	defaultAndroidLogcatHighlightRules,
	highlightConsoleLine,
	highlightLineClasses,
	highlightMatchClasses,
	loadConsoleHighlightPrefs,
	saveConsoleHighlightPrefs,
} from "./debugConsoleHighlight";

const STATE_KEYS: Record<AndroidEmulatorState, MessageKey> = {
	starting: "androidEmulator.state.starting",
	running: "androidEmulator.state.running",
	stopping: "androidEmulator.state.stopping",
	stopped: "androidEmulator.state.stopped",
};

const ISSUE_KEYS: Record<NonNullable<AndroidEmulatorStatus["issue"]>, MessageKey> = {
	"sdk-not-found": "androidEmulator.issue.sdk",
	"adb-not-found": "androidEmulator.issue.adb",
	"emulator-not-found": "androidEmulator.issue.emulator",
};

const INPUT_CLASS =
	"h-32 min-w-0 rounded-md border-0 bg-container-elevated-bg px-12 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring";

interface ScreenPoint {
	x: number;
	y: number;
	at: number;
}

function formatMemory(bytes: number): string {
	const megabytes = bytes / (1024 * 1024);
	return megabytes >= 1024 ? `${(megabytes / 1024).toFixed(1)} GB` : `${Math.round(megabytes)} MB`;
}

function formatRecordingTime(elapsedMs: number): string {
	const seconds = Math.max(0, Math.round(elapsedMs / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

async function captureFrameFromScreenshot(shot: AndroidEmulatorScreenshot): Promise<CaptureFrame> {
	const image = new Image();
	image.src = `data:${shot.mimeType};base64,${shot.data}`;
	await image.decode();
	const scale = Math.min(1, 720 / shot.width);
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(shot.width * scale));
	canvas.height = Math.max(1, Math.round(shot.height * scale));
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Android emulator frame canvas is unavailable");
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
	const comma = dataUrl.indexOf(",");
	if (comma < 0) throw new Error("Android emulator frame encoding failed");
	return {
		mimeType: "image/jpeg",
		data: dataUrl.slice(comma + 1),
		width: canvas.width,
		height: canvas.height,
	};
}

const LOGCAT_LEVELS = ["ALL", "V", "D", "I", "W", "E"] as const;
type LogcatLevel = (typeof LOGCAT_LEVELS)[number];

function logLineLevel(line: string): LogcatLevel | null {
	const match = /\s([VDIWEF])\//.exec(line);
	const lvl = match?.[1];
	if (lvl === "V" || lvl === "D" || lvl === "I" || lvl === "W" || lvl === "E") return lvl;
	if (lvl === "F") return "E";
	return null;
}

function logLineClass(line: string): string {
	const lvl = logLineLevel(line);
	if (lvl === "E") return "text-feedback-error";
	if (lvl === "W") return "text-feedback-warning";
	if (lvl === "I") return "text-series-1";
	return "text-text-muted";
}

function readScreenPoint(
	clientX: number,
	clientY: number,
	element: HTMLButtonElement,
	screen: AndroidEmulatorScreenshot,
): ScreenPoint {
	const bounds = element.getBoundingClientRect();
	const x = bounds.width > 0 ? ((clientX - bounds.left) / bounds.width) * screen.width : 0;
	const y = bounds.height > 0 ? ((clientY - bounds.top) / bounds.height) * screen.height : 0;
	return {
		x: Math.max(0, Math.min(screen.width - 1, Math.round(x))),
		y: Math.max(0, Math.min(screen.height - 1, Math.round(y))),
		at: Date.now(),
	};
}

export function supportsAndroidEmulatorProtocol(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= ANDROID_EMULATOR_PROTOCOL_VERSION;
}

const ANDROID_PREFS_STORAGE_KEY = "thinkrail:android-emulator:prefs";

interface AndroidEmulatorPrefs {
	avd?: string;
	performanceMode?: AndroidPerformanceMode;
	displayMode?: AndroidDisplayMode;
	reversePort?: string;
	idleTtlMinutes?: number;
}

function loadAndroidPrefs(): AndroidEmulatorPrefs {
	try {
		if (typeof localStorage === "undefined") return {};
		const raw = localStorage.getItem(ANDROID_PREFS_STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object") return {};
		const rec = parsed as Record<string, unknown>;
		return {
			...(typeof rec.avd === "string" ? { avd: rec.avd } : {}),
			...(rec.performanceMode === "eco" ||
			rec.performanceMode === "balanced" ||
			rec.performanceMode === "performance"
				? { performanceMode: rec.performanceMode }
				: {}),
			...(rec.displayMode === "embedded" || rec.displayMode === "native"
				? { displayMode: rec.displayMode }
				: {}),
			...(typeof rec.reversePort === "string" ? { reversePort: rec.reversePort } : {}),
			...(typeof rec.idleTtlMinutes === "number" &&
			Number.isFinite(rec.idleTtlMinutes) &&
			rec.idleTtlMinutes >= 1 &&
			rec.idleTtlMinutes <= 120
				? { idleTtlMinutes: Math.round(rec.idleTtlMinutes) }
				: {}),
		};
	} catch {
		return {};
	}
}

function saveAndroidPrefs(prefs: AndroidEmulatorPrefs): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(ANDROID_PREFS_STORAGE_KEY, JSON.stringify(prefs));
	} catch {}
}

export function AndroidEmulatorPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const supported = supportsAndroidEmulatorProtocol(protocolVersion);
	const captureSupported =
		protocolVersion !== null && protocolVersion >= ANDROID_EMULATOR_CAPTURE_PROTOCOL_VERSION;
	const streamSupported =
		protocolVersion !== null && protocolVersion >= ANDROID_STREAM_PROTOCOL_VERSION;
	const syncSupported = protocolVersion !== null && protocolVersion >= TOOL_SYNC_PROTOCOL_VERSION;
	const initialPrefs = useRef<AndroidEmulatorPrefs | null>(null);
	if (initialPrefs.current === null) {
		initialPrefs.current = loadAndroidPrefs();
	}
	const [status, setStatus] = useState<AndroidEmulatorStatus | null>(null);
	const [avds, setAvds] = useState<string[]>([]);
	const [selectedAvd, setSelectedAvd] = useState(() => initialPrefs.current?.avd ?? "");
	const [details, setDetails] = useState<AndroidEmulatorDetails | null>(null);
	const [screen, setScreen] = useState<AndroidEmulatorScreenshot | null>(null);
	const [logs, setLogs] = useState<AndroidEmulatorLogs | null>(null);
	const [liveLogLines, setLiveLogLines] = useState<string[]>([]);
	const [logsSearch, setLogsSearch] = useState("");
	const [logLevel, setLogLevel] = useState<LogcatLevel>("ALL");
	const [autoScrollLogs, setAutoScrollLogs] = useState(true);
	const [performanceMode, setPerformanceMode] = useState<AndroidPerformanceMode>(
		() => initialPrefs.current?.performanceMode ?? "balanced",
	);
	const [displayMode, setDisplayMode] = useState<AndroidDisplayMode>(
		() => initialPrefs.current?.displayMode ?? "embedded",
	);
	const [reversePortInput, setReversePortInput] = useState(
		() => initialPrefs.current?.reversePort ?? "8081",
	);
	const [idleTtlMinutes, setIdleTtlMinutes] = useState(
		() => initialPrefs.current?.idleTtlMinutes ?? 30,
	);
	const [nowMs, setNowMs] = useState(() => Date.now());
	const [liveStreamActive, setLiveStreamActive] = useState(false);
	const [logcatExpanded, setLogcatExpanded] = useState(false);
	const [logHighlightPrefs, setLogHighlightPrefs] = useState<ConsoleHighlightPrefs>(() =>
		loadConsoleHighlightPrefs(
			ANDROID_LOGCAT_HIGHLIGHT_STORAGE_KEY,
			defaultAndroidLogcatHighlightRules,
		),
	);
	const [logHighlightsOpen, setLogHighlightsOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);

	const updateLogHighlightPrefs = useCallback((next: ConsoleHighlightPrefs) => {
		setLogHighlightPrefs(next);
		saveConsoleHighlightPrefs(next, ANDROID_LOGCAT_HIGHLIGHT_STORAGE_KEY);
	}, []);
	const serverPrefsReady = useRef(false);

	useEffect(() => {
		const nextPrefs: AndroidEmulatorPrefs = {
			...(selectedAvd ? { avd: selectedAvd } : {}),
			performanceMode,
			displayMode,
			reversePort: reversePortInput,
			idleTtlMinutes,
		};
		saveAndroidPrefs(nextPrefs);
		if (!syncSupported || !serverPrefsReady.current) return;
		void getTransport()
			.request("android.emulator.prefs.set", {
				...(selectedAvd ? { avdName: selectedAvd } : {}),
				performanceMode,
				displayMode,
				reversePort: reversePortInput,
				idleTtlMinutes,
			})
			.catch(() => {});
	}, [selectedAvd, performanceMode, displayMode, reversePortInput, idleTtlMinutes, syncSupported]);
	const logContainerRef = useRef<HTMLDivElement | null>(null);
	const [annotatingFrame, setAnnotatingFrame] = useState<CaptureFrame | null>(null);
	const [annotatingBusy, setAnnotatingBusy] = useState(false);
	const [initialLoading, setInitialLoading] = useState(true);
	const [isBusy, setIsBusy] = useState(false);
	const [requestFailed, setRequestFailed] = useState(false);
	const [tapX, setTapX] = useState("");
	const [tapY, setTapY] = useState("");
	const [fromX, setFromX] = useState("");
	const [fromY, setFromY] = useState("");
	const [toX, setToX] = useState("");
	const [toY, setToY] = useState("");
	const [apkPath, setApkPath] = useState("");
	const [captureBusy, setCaptureBusy] = useState(false);
	const [recording, setRecording] = useState<{ startedAt: number; durationMs: number } | null>(
		null,
	);
	const [recordedMs, setRecordedMs] = useState(0);
	const pointerStart = useRef<ScreenPoint | null>(null);
	const screenButtonRef = useRef<HTMLButtonElement | null>(null);
	const suppressClick = useRef(false);
	const keyBufferRef = useRef("");
	const keyFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const recordingRef = useRef<{
		startedAt: number;
		durationMs: number;
		sessionId: string;
		deviceLabel: string;
	} | null>(null);
	const recordingFrames = useRef<CaptureFrame[]>([]);
	const recordingInterval = useRef<number | null>(null);
	const recordingAutoStop = useRef<number | null>(null);
	const state = status?.state;
	const running = supported && state === "running";

	useEffect(() => {
		if (!supported) {
			setStatus(null);
			setAvds([]);
			setSelectedAvd("");
			setDetails(null);
			setScreen(null);
			setLogs(null);
			setInitialLoading(protocolVersion === null);
			setRequestFailed(false);
			serverPrefsReady.current = false;
			return;
		}
		let mounted = true;
		setInitialLoading(true);
		serverPrefsReady.current = false;
		void Promise.allSettled([
			getTransport().request("android.emulator.status", {}),
			getTransport().request("android.avds.list", {}),
			...(syncSupported ? [getTransport().request("android.emulator.prefs.get", {})] : []),
		]).then(([statusResult, avdsResult, prefsResult]) => {
			if (!mounted) return;
			let failed = false;
			const serverPrefs =
				prefsResult && prefsResult.status === "fulfilled" ? prefsResult.value : undefined;
			if (serverPrefs) {
				if (serverPrefs.performanceMode) setPerformanceMode(serverPrefs.performanceMode);
				if (serverPrefs.displayMode) setDisplayMode(serverPrefs.displayMode);
				if (serverPrefs.reversePort) setReversePortInput(serverPrefs.reversePort);
				if (serverPrefs.idleTtlMinutes !== undefined) {
					setIdleTtlMinutes(serverPrefs.idleTtlMinutes);
				}
			}
			if (statusResult.status === "fulfilled") {
				setStatus(statusResult.value);
				if (statusResult.value.state !== "stopped") {
					if (statusResult.value.performanceMode) {
						setPerformanceMode(statusResult.value.performanceMode);
					}
					if (statusResult.value.displayMode) {
						setDisplayMode(statusResult.value.displayMode);
					}
				}
			} else failed = true;
			if (avdsResult.status === "fulfilled") {
				const list = avdsResult.value;
				setAvds(list);
				const runningAvd =
					statusResult.status === "fulfilled" && statusResult.value.state !== "stopped"
						? statusResult.value.avdName
						: undefined;
				const savedAvd = serverPrefs?.avdName ?? initialPrefs.current?.avd;
				const preferredAvd =
					runningAvd ?? (savedAvd && list.includes(savedAvd) ? savedAvd : (list[0] ?? ""));
				setSelectedAvd(preferredAvd);
			} else if (statusResult.status !== "fulfilled" || statusResult.value.available) failed = true;
			serverPrefsReady.current = true;
			setRequestFailed(failed);
			setInitialLoading(false);
		});
		return () => {
			mounted = false;
		};
	}, [protocolVersion, supported, syncSupported]);

	useEffect(() => {
		if (!running) return;
		setNowMs(Date.now());
		const timer = window.setInterval(() => {
			setNowMs(Date.now());
		}, 1000);
		return () => window.clearInterval(timer);
	}, [running]);

	useEffect(() => {
		if (!supported || !syncSupported) return;
		const unsubscribe = getTransport().subscribe(WS_CHANNELS.androidStatus, (data) => {
			const nextStatus = data as AndroidEmulatorStatus;
			if (!nextStatus || typeof nextStatus.state !== "string") return;
			setStatus(nextStatus);
			if (nextStatus.state !== "stopped") {
				if (nextStatus.avdName) setSelectedAvd(nextStatus.avdName);
				if (nextStatus.performanceMode) setPerformanceMode(nextStatus.performanceMode);
				if (nextStatus.displayMode) setDisplayMode(nextStatus.displayMode);
			}
		});
		return () => {
			unsubscribe();
		};
	}, [supported, syncSupported]);

	const refreshInspection = useCallback(async () => {
		const [detailsResult, screenResult, logsResult] = await Promise.allSettled([
			getTransport().request("android.emulator.details", {}),
			getTransport().request("android.emulator.screen", {}),
			getTransport().request("android.emulator.logs", { lines: 200 }),
		]);
		let failed = false;
		if (detailsResult.status === "fulfilled") setDetails(detailsResult.value);
		else failed = true;
		if (screenResult.status === "fulfilled") setScreen(screenResult.value);
		else failed = true;
		if (logsResult.status === "fulfilled") setLogs(logsResult.value);
		else failed = true;
		if (failed) throw new Error("Android emulator inspection failed");
	}, []);

	useEffect(() => {
		if (!supported || state !== "running") return;
		void refreshInspection().catch(() => setRequestFailed(true));
	}, [state, refreshInspection, supported]);

	useEffect(() => {
		if (!running || !streamSupported) {
			setLiveStreamActive(false);
			return;
		}
		let cancelled = false;
		const transport = getTransport();
		const unsubscribe = transport.subscribe(WS_CHANNELS.androidFrame, (data) => {
			const frame = data as AndroidFramePush;
			if (!frame || typeof frame.data !== "string") return;
			setScreen({
				mimeType: "image/png",
				data: frame.data,
				width: frame.width,
				height: frame.height,
			});
		});
		const startStream = async () => {
			try {
				await transport.request("android.emulator.stream.start", { performanceMode });
				if (!cancelled) setLiveStreamActive(true);
			} catch {
				if (!cancelled) setLiveStreamActive(false);
			}
		};
		void startStream();
		return () => {
			cancelled = true;
			unsubscribe();
			setLiveStreamActive(false);
			void transport.request("android.emulator.stream.stop", {}).catch(() => {});
		};
	}, [running, streamSupported, performanceMode]);

	useEffect(() => {
		if (!running) {
			setLiveLogLines([]);
			return;
		}
		const transport = getTransport();
		const unsubscribeLogs = transport.subscribe(WS_CHANNELS.androidLog, (data) => {
			const batch = data as AndroidLogPush;
			if (!batch || !Array.isArray(batch.lines)) return;
			setLiveLogLines((prev) => {
				if (batch.reset) return batch.lines.slice(-400);
				return [...prev, ...batch.lines].slice(-400);
			});
		});
		void transport.request("android.emulator.logcat.start", {}).catch(() => {});
		return () => {
			unsubscribeLogs();
			void transport.request("android.emulator.logcat.stop", {}).catch(() => {});
		};
	}, [running]);

	useEffect(() => {
		if (!supported || (state !== "starting" && state !== "running")) return;
		const intervalMs = state === "starting" ? 2000 : 10_000;
		let requestPending = false;
		let mounted = true;
		const timer = window.setInterval(() => {
			if (requestPending) return;
			requestPending = true;
			void getTransport()
				.request("android.emulator.status", {})
				.then(
					(nextStatus) => {
						requestPending = false;
						if (mounted) setStatus(nextStatus);
					},
					() => {
						requestPending = false;
					},
				);
		}, intervalMs);
		return () => {
			mounted = false;
			window.clearInterval(timer);
		};
	}, [state, supported]);

	const runAction = async (action: () => Promise<void>) => {
		if (!supported) return;
		setIsBusy(true);
		setRequestFailed(false);
		try {
			await action();
		} catch {
			setRequestFailed(true);
		} finally {
			setIsBusy(false);
		}
	};

	const refresh = () =>
		runAction(async () => {
			const [statusResult, avdsResult] = await Promise.allSettled([
				getTransport().request("android.emulator.status", {}),
				getTransport().request("android.avds.list", {}),
			]);
			if (statusResult.status === "fulfilled") setStatus(statusResult.value);
			if (avdsResult.status === "fulfilled") {
				setAvds(avdsResult.value);
				const activeAvd =
					statusResult.status === "fulfilled" ? statusResult.value.avdName : undefined;
				setSelectedAvd(
					(current) =>
						activeAvd ??
						(avdsResult.value.includes(current) ? current : (avdsResult.value[0] ?? "")),
				);
			}
			if (
				statusResult.status === "rejected" ||
				(avdsResult.status === "rejected" &&
					(statusResult.status !== "fulfilled" || statusResult.value.available))
			) {
				throw new Error("Android emulator refresh failed");
			}
		});

	const refreshScreen = () =>
		runAction(async () => {
			setScreen(await getTransport().request("android.emulator.screen", {}));
		});

	useEffect(() => {
		if (!recording) {
			setRecordedMs(0);
			return;
		}
		const update = () =>
			setRecordedMs(Math.min(recording.durationMs, Date.now() - recording.startedAt));
		update();
		const timer = window.setInterval(update, 500);
		return () => window.clearInterval(timer);
	}, [recording]);

	const clearRecordingState = () => {
		if (recordingInterval.current !== null) window.clearInterval(recordingInterval.current);
		if (recordingAutoStop.current !== null) window.clearTimeout(recordingAutoStop.current);
		recordingInterval.current = null;
		recordingAutoStop.current = null;
		recordingRef.current = null;
		recordingFrames.current = [];
		setRecording(null);
		setRecordedMs(0);
	};

	const captureDeviceLabel = () => {
		const label = [details?.manufacturer, details?.model].filter(Boolean).join(" ");
		return label || t("androidEmulator.captureDeviceFallback");
	};

	const readRecordingFrame = async () => {
		const shot = await getTransport().request("android.emulator.screen", {});
		setScreen(shot);
		if (recordingFrames.current.length < 8) {
			recordingFrames.current.push(await captureFrameFromScreenshot(shot));
		}
	};

	const captureRecordingFrame = async () => {
		if (!recordingRef.current) return;
		try {
			await readRecordingFrame();
		} catch {}
	};

	const captureScreen = async () => {
		if (!captureSupported || !running) return;
		const sessionId = activeChatSessionId(workspaceId);
		if (!sessionId) {
			toast.error(t("androidEmulator.captureNoChat"));
			return;
		}
		setCaptureBusy(true);
		try {
			const shot = await getTransport().request("android.emulator.screen", {});
			setScreen(shot);
			const capture = await getTransport().request("capture.save", {
				workspaceId,
				kind: "image",
				data: shot.data,
				mimeType: shot.mimeType,
				width: shot.width,
				height: shot.height,
			});
			const note = t("androidEmulator.captureNote", {
				path: capture.path,
				device: captureDeviceLabel(),
				width: shot.width,
				height: shot.height,
			});
			announceMediaCapture({
				workspaceId,
				sessionId,
				capture,
				image: shot,
				device: captureDeviceLabel(),
				url: "android-emulator",
				note,
			});
			toast.success(t("androidEmulator.captureSaved"));
		} catch (error) {
			toast.error(errorText(error, t("androidEmulator.captureFailed")));
		} finally {
			setCaptureBusy(false);
		}
	};

	const stopRecording = async () => {
		const active = recordingRef.current;
		if (!active) return;
		const frames = recordingFrames.current;
		clearRecordingState();
		setCaptureBusy(true);
		try {
			const capture = await getTransport().request("android.emulator.record.stop", {
				workspaceId,
			});
			try {
				const shot = await getTransport().request("android.emulator.screen", {});
				setScreen(shot);
				if (frames.length < 8) frames.push(await captureFrameFromScreenshot(shot));
			} catch {}
			const note = t("androidEmulator.recordNote", {
				path: capture.path,
				device: active.deviceLabel,
				width: capture.width,
				height: capture.height,
				duration: String(Math.max(1, Math.round((capture.durationMs ?? active.durationMs) / 1000))),
			});
			announceMediaCapture({
				workspaceId,
				sessionId: active.sessionId,
				capture,
				...(frames[0] ? { poster: frames[0] } : {}),
				frames,
				device: active.deviceLabel,
				url: "android-emulator",
				note,
			});
			toast.success(t("androidEmulator.recordSaved"));
		} catch (error) {
			toast.error(errorText(error, t("androidEmulator.recordFailed")));
		} finally {
			frames.length = 0;
			setCaptureBusy(false);
		}
	};

	const startRecording = async () => {
		if (!captureSupported || !running || recordingRef.current) return;
		const sessionId = activeChatSessionId(workspaceId);
		if (!sessionId) {
			toast.error(t("androidEmulator.captureNoChat"));
			return;
		}
		setCaptureBusy(true);
		try {
			const started = await getTransport().request("android.emulator.record.start", {
				workspaceId,
				durationMs: 30_000,
			});
			recordingRef.current = {
				startedAt: started.startedAt,
				durationMs: started.durationMs,
				sessionId,
				deviceLabel: captureDeviceLabel(),
			};
			recordingFrames.current = [];
			setRecording(started);
			setRecordedMs(0);
			await captureRecordingFrame();
			recordingInterval.current = window.setInterval(() => void captureRecordingFrame(), 2_000);
			recordingAutoStop.current = window.setTimeout(() => void stopRecording(), started.durationMs);
			toast.info(t("androidEmulator.recordingStarted"));
		} catch (error) {
			clearRecordingState();
			toast.error(errorText(error, t("androidEmulator.recordFailed")));
		} finally {
			setCaptureBusy(false);
		}
	};

	useEffect(
		() => () => {
			if (!recordingRef.current) return;
			clearRecordingState();
			void getTransport()
				.request("android.emulator.record.stop", { workspaceId })
				.then((capture) =>
					getTransport().request("capture.delete", { workspaceId, id: capture.id }),
				)
				.catch(() => undefined);
		},
		[workspaceId],
	);

	const start = () =>
		runAction(async () => {
			setStatus(
				await getTransport().request("android.emulator.start", {
					avdName: selectedAvd,
					performanceMode,
					displayMode,
				}),
			);
		});

	const changePerformanceMode = (nextMode: AndroidPerformanceMode) => {
		setPerformanceMode(nextMode);
		if (!running) return;
		void getTransport()
			.request("android.emulator.performance.set", { mode: nextMode })
			.then((nextStatus) => setStatus(nextStatus))
			.catch(() => {});
	};

	const applyPortForward = () => {
		const port = Number.parseInt(reversePortInput.trim(), 10);
		if (!Number.isInteger(port) || port < 1 || port > 65535 || !running) return;
		void runAction(async () => {
			await getTransport().request("android.emulator.reverse", {
				devicePort: port,
				hostPort: port,
			});
			toast.success(t("androidEmulator.portForwardApplied", { port }));
		});
	};

	const stop = () => {
		clearRecordingState();
		return runAction(async () => {
			setStatus(await getTransport().request("android.emulator.stop", {}));
			setDetails(null);
			setScreen(null);
			setLogs(null);
			setLiveLogLines([]);
		});
	};

	const changeIdleTtl = (delta: number) => {
		const next = Math.max(1, Math.min(120, idleTtlMinutes + delta));
		setIdleTtlMinutes(next);
		if (!supported || !syncSupported) return;
		void getTransport()
			.request("android.emulator.ttl.set", { minutes: next })
			.then((nextStatus) => {
				setStatus(nextStatus);
				setNowMs(Date.now());
			})
			.catch(() => setRequestFailed(true));
	};

	const liveIdleRemainingMs =
		running && status
			? status.lastActivityAt !== undefined
				? Math.max(0, status.lastActivityAt + status.idleTtlMs - nowMs)
				: status.idleRemainingMs
			: undefined;

	const noteActivity = () => {
		const now = Date.now();
		setNowMs(now);
		setStatus((prev) => (prev ? { ...prev, lastActivityAt: now } : prev));
	};

	const tap = (x: number, y: number) =>
		runAction(async () => {
			await getTransport().request("android.emulator.tap", { x, y });
			noteActivity();
			if (!liveStreamActive) {
				setScreen(await getTransport().request("android.emulator.screen", {}));
			}
		});

	const sendKeyevent = (key: AndroidKeyEvent) => {
		if (!running || !streamSupported) return;
		void getTransport()
			.request("android.emulator.keyevent", { key })
			.then(() => noteActivity())
			.catch(() => setRequestFailed(true));
	};

	const flushScreenKeys = () => {
		if (keyFlushTimerRef.current) {
			clearTimeout(keyFlushTimerRef.current);
			keyFlushTimerRef.current = null;
		}
		const text = keyBufferRef.current;
		keyBufferRef.current = "";
		if (!text || !running) return;
		void getTransport()
			.request("android.emulator.type", { text })
			.then(async () => {
				noteActivity();
				if (!liveStreamActive) {
					setScreen(await getTransport().request("android.emulator.screen", {}));
				}
			})
			.catch(() => setRequestFailed(true));
	};

	const handleScreenKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
		if (!running) return;
		if (isImeComposing(event.nativeEvent)) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === "Enter") {
			event.preventDefault();
			event.stopPropagation();
			flushScreenKeys();
			sendKeyevent("enter");
			return;
		}
		if (event.key === "Backspace") {
			event.preventDefault();
			event.stopPropagation();
			flushScreenKeys();
			sendKeyevent("backspace");
			return;
		}
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			flushScreenKeys();
			sendKeyevent("back");
			return;
		}
		if (event.key.length === 1 && event.key !== "%") {
			event.preventDefault();
			event.stopPropagation();
			keyBufferRef.current += event.key;
			if (keyFlushTimerRef.current) clearTimeout(keyFlushTimerRef.current);
			keyFlushTimerRef.current = setTimeout(() => flushScreenKeys(), 45);
		}
	};

	const handleScreenPaste = (event: React.ClipboardEvent<HTMLButtonElement>) => {
		if (!running) return;
		const pasted = event.clipboardData?.getData("text");
		if (!pasted) return;
		event.preventDefault();
		event.stopPropagation();
		flushScreenKeys();
		void getTransport()
			.request("android.emulator.type", { text: pasted })
			.then(async () => {
				noteActivity();
				if (!liveStreamActive) {
					setScreen(await getTransport().request("android.emulator.screen", {}));
				}
			})
			.catch(() => setRequestFailed(true));
	};

	const startAnnotate = async () => {
		if (!running) return;
		setCaptureBusy(true);
		try {
			const shot = screen ?? (await getTransport().request("android.emulator.screen", {}));
			setScreen(shot);
			setAnnotatingFrame({
				mimeType: "image/png",
				data: shot.data,
				width: shot.width,
				height: shot.height,
			});
		} catch (error) {
			toast.error(errorText(error, t("androidEmulator.captureFailed")));
		} finally {
			setCaptureBusy(false);
		}
	};

	const sendAnnotatedScreen = async (annotated: CaptureFrame, regionNotes: string[]) => {
		const sessionId = activeChatSessionId(workspaceId);
		if (!sessionId) {
			toast.error(t("androidEmulator.captureNoChat"));
			return;
		}
		setAnnotatingBusy(true);
		try {
			const capture = await getTransport().request("capture.save", {
				workspaceId,
				kind: "image",
				data: annotated.data,
				mimeType: annotated.mimeType,
				width: annotated.width,
				height: annotated.height,
			});
			const baseNote = t("androidEmulator.captureNote", {
				path: capture.path,
				device: captureDeviceLabel(),
				width: annotated.width,
				height: annotated.height,
			});
			const note = regionNotes.length > 0 ? `${baseNote}\n${regionNotes.join("\n")}` : baseNote;
			announceMediaCapture({
				workspaceId,
				sessionId,
				capture,
				image: annotated,
				device: captureDeviceLabel(),
				url: "android-emulator",
				note,
			});
			setAnnotatingFrame(null);
			toast.success(t("androidEmulator.captureSaved"));
		} catch (error) {
			toast.error(errorText(error, t("androidEmulator.captureFailed")));
		} finally {
			setAnnotatingBusy(false);
		}
	};

	const askAiAboutLogs = () => {
		const sessionId = activeChatSessionId(workspaceId);
		if (!sessionId) {
			toast.error(t("androidEmulator.captureNoChat"));
			return;
		}
		const linesToSend = filteredLogs.split("\n").slice(-80).join("\n");
		announceMediaCapture({
			workspaceId,
			sessionId,
			device: captureDeviceLabel(),
			url: "android-emulator",
			note: t("androidEmulator.logsAskAiNote", {
				device: captureDeviceLabel(),
				logs: linesToSend,
			}),
		});
		toast.success(t("androidEmulator.captureSaved"));
	};

	const submitTap = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (tapX === "" || tapY === "") return;
		void tap(Number(tapX), Number(tapY));
	};

	const submitSwipe = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if ([fromX, fromY, toX, toY].some((value) => value === "")) return;
		void runAction(async () => {
			await getTransport().request("android.emulator.swipe", {
				x1: Number(fromX),
				y1: Number(fromY),
				x2: Number(toX),
				y2: Number(toY),
			});
			setScreen(await getTransport().request("android.emulator.screen", {}));
		});
	};

	const submitInstall = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!apkPath.trim()) return;
		void runAction(async () => {
			await getTransport().request(
				"android.emulator.installApk",
				{
					workspaceId,
					path: apkPath.trim(),
				},
				{ timeoutMs: 180_000 },
			);
		});
	};

	const issueKey = status?.issue ? ISSUE_KEYS[status.issue] : null;
	const detailsRows = [
		[t("androidEmulator.manufacturer"), details?.manufacturer],
		[t("androidEmulator.model"), details?.model],
		[t("androidEmulator.androidVersion"), details?.androidVersion],
		[t("androidEmulator.apiLevel"), details?.apiLevel],
		[t("androidEmulator.resolution"), details?.resolution],
		[t("androidEmulator.density"), details?.densityDpi],
	].filter((row): row is [string, string] => typeof row[1] === "string");
	const swipeFields: Array<{
		label: string;
		value: string;
		onChange: (value: string) => void;
	}> = [
		{ label: t("androidEmulator.fromX"), value: fromX, onChange: setFromX },
		{ label: t("androidEmulator.fromY"), value: fromY, onChange: setFromY },
		{ label: t("androidEmulator.toX"), value: toX, onChange: setToX },
		{ label: t("androidEmulator.toY"), value: toY, onChange: setToY },
	];
	const filteredLogLines = useMemo(() => {
		const source =
			liveLogLines.length > 0
				? liveLogLines
				: (logs?.text ?? "").split("\n").filter((line) => line.length > 0);
		const needle = logsSearch.trim().toLowerCase();
		return source.filter((line) => {
			if (logLevel !== "ALL" && logLineLevel(line) !== logLevel) return false;
			if (needle && !line.toLowerCase().includes(needle)) return false;
			return true;
		});
	}, [liveLogLines, logs?.text, logsSearch, logLevel]);

	const filteredLogs = useMemo(() => filteredLogLines.join("\n"), [filteredLogLines]);

	useEffect(() => {
		if (!autoScrollLogs || !logContainerRef.current) return;
		logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
	}, [autoScrollLogs, filteredLogLines.length]);

	const statusLabel = !supported
		? protocolVersion === null
			? t("androidEmulator.loading")
			: t("androidEmulator.hostTooOld")
		: initialLoading && !status
			? t("androidEmulator.loading")
			: issueKey
				? t(issueKey)
				: status
					? t(STATE_KEYS[status.state])
					: t("androidEmulator.loading");

	return (
		<div
			data-testid="android-emulator-pane"
			className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-container-workspace-bg"
		>
			<header className="flex h-panel-header-row shrink-0 items-center gap-8 border-border-muted border-b bg-container-workspace-bg px-12">
				<div className="flex min-w-0 flex-1 items-center gap-8 overflow-hidden">
					<RiAndroidLine className="size-16 shrink-0 text-text-muted" aria-hidden="true" />
					<h2 className="shrink-0 tr-title-compact text-text-default">
						{t("androidEmulator.title")}
					</h2>
					<span
						data-testid="android-emulator-status"
						role="status"
						title={statusLabel}
						className={cn(
							"inline-flex min-w-0 items-center gap-6 tr-text-metadata",
							status?.available && running ? "text-feedback-success" : "text-text-muted",
						)}
					>
						<span
							className={cn(
								"size-6 shrink-0 rounded-full",
								status?.available && running
									? "bg-feedback-success"
									: state === "starting"
										? "animate-pulse bg-feedback-warning"
										: "bg-text-subtle",
							)}
							aria-hidden="true"
						/>
						<span className="truncate">{statusLabel}</span>
					</span>
					{running && liveIdleRemainingMs !== undefined ? (
						<span
							data-testid="android-emulator-idle-timer"
							className="inline-flex shrink-0 items-center gap-4 tabular-nums text-text-subtle tr-text-metadata"
						>
							<RiTimeLine className="size-12" aria-hidden="true" />
							{t("androidEmulator.idleRemaining", {
								time: formatRecordingTime(liveIdleRemainingMs),
							})}
						</span>
					) : null}
					{running && (status?.cpuPercent !== undefined || status?.memoryBytes !== undefined) ? (
						<span
							data-testid="android-emulator-resources"
							className="hidden shrink-0 items-center text-text-subtle tr-text-metadata sm:inline-flex"
						>
							{t("androidEmulator.resources", {
								cpu: status.cpuPercent === undefined ? "—" : status.cpuPercent.toFixed(1),
								memory: status.memoryBytes === undefined ? "—" : formatMemory(status.memoryBytes),
							})}
						</span>
					) : null}
				</div>
				<div className="flex shrink-0 items-center gap-4">
					<IconButton
						size="s"
						variant={settingsOpen ? "primary" : "ghost"}
						icon={RiSettings3Line}
						label={t("androidEmulator.settingsOpen")}
						tooltip={t("androidEmulator.settingsOpen")}
						disabled={!supported}
						onClick={() => setSettingsOpen((prev) => !prev)}
						data-testid="android-emulator-settings-toggle"
					/>
					<IconButton
						size="s"
						variant="ghost"
						icon={RiRefreshLine}
						label={t("androidEmulator.refresh")}
						tooltip={t("androidEmulator.refresh")}
						disabled={!supported || isBusy}
						onClick={() => void refresh()}
						data-testid="android-emulator-refresh"
					/>
				</div>
			</header>

			<div className="@container min-h-0 min-w-0 flex-1 overflow-auto p-12">
				<div className="mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-12">
					<section className="flex min-w-0 flex-col gap-6" aria-label={t("androidEmulator.title")}>
						<span className="text-text-subtle tr-text-metadata">{t("androidEmulator.avd")}</span>
						<div className="flex min-w-0 flex-col gap-6 @md:flex-row @md:items-center">
							<select
								aria-label={t("androidEmulator.avd")}
								value={selectedAvd}
								onChange={(event) => setSelectedAvd(event.currentTarget.value)}
								disabled={!supported || !status?.available || running || avds.length === 0}
								className={cn(INPUT_CLASS, "w-full min-w-0 cursor-pointer @md:flex-1")}
								data-testid="android-emulator-avd"
							>
								<option value="">{t("androidEmulator.selectAvd")}</option>
								{avds.map((avd) => (
									<option value={avd} key={avd}>
										{avd}
									</option>
								))}
							</select>
							<div className="flex shrink-0 flex-wrap items-center gap-4">
								<Button
									type="button"
									variant="primary"
									size="m"
									iconLeft={RiPlayLine}
									disabled={
										!supported ||
										!status?.available ||
										running ||
										!selectedAvd ||
										isBusy ||
										state === "starting" ||
										state === "stopping"
									}
									onClick={() => void start()}
									data-testid="android-emulator-start"
								>
									{t("androidEmulator.start")}
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="m"
									iconLeft={RiStopLine}
									disabled={!supported || !status || state === "stopped" || isBusy}
									onClick={() => void stop()}
									data-testid="android-emulator-stop"
								>
									{t("androidEmulator.stop")}
								</Button>
							</div>
						</div>

						{supported && issueKey ? (
							<p role="status" className="text-text-muted tr-text-metadata">
								{t(issueKey)}
							</p>
						) : supported &&
							status?.available &&
							!initialLoading &&
							!requestFailed &&
							avds.length === 0 ? (
							<p role="status" className="text-text-muted tr-text-metadata">
								{t("androidEmulator.noAvdsInstalled")}
							</p>
						) : null}
					</section>

					{supported && requestFailed ? (
						<p
							role="alert"
							className="rounded-sm bg-feedback-error-subtle px-12 py-8 text-feedback-error tr-text-metadata"
						>
							{t("androidEmulator.requestFailed")}
						</p>
					) : null}

					<section className="flex min-w-0 flex-col gap-8 border-border-muted border-t pt-12">
						<div className="flex flex-wrap items-center justify-between gap-8">
							<div className="flex min-w-0 items-center gap-8">
								<h3 className="tr-text-eyebrow text-text-muted">{t("androidEmulator.screen")}</h3>
								{running && liveStreamActive ? (
									<span className="inline-flex items-center gap-4 rounded-full bg-feedback-success-subtle px-8 py-2 text-feedback-success tr-text-metadata">
										<span className="size-6 rounded-full bg-feedback-success" aria-hidden="true" />
										{t("androidEmulator.live")}
									</span>
								) : null}
							</div>
							<div className="flex flex-wrap items-center gap-4">
								{captureSupported ? (
									recording ? (
										<>
											<span className="inline-flex items-center gap-4 rounded-full bg-feedback-error-subtle px-8 py-2 text-feedback-error tr-text-metadata">
												<span
													className="size-6 animate-pulse rounded-full bg-feedback-error"
													aria-hidden="true"
												/>
												{t("androidEmulator.recording")} {formatRecordingTime(recordedMs)}
											</span>
											<Button
												type="button"
												variant="primary"
												size="s"
												iconLeft={RiStopCircleLine}
												loading={captureBusy}
												onClick={() => void stopRecording()}
												data-testid="android-emulator-record-stop"
											>
												{t("androidEmulator.recordStop")}
											</Button>
										</>
									) : (
										<>
											<Button
												type="button"
												variant="ghost"
												size="s"
												iconLeft={RiEdit2Line}
												disabled={!running || isBusy || captureBusy || !screen}
												onClick={() => void startAnnotate()}
												data-testid="android-emulator-annotate"
											>
												{t("androidEmulator.annotate")}
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="s"
												iconLeft={RiScreenshotLine}
												disabled={!running || isBusy || captureBusy}
												loading={captureBusy}
												onClick={() => void captureScreen()}
												data-testid="android-emulator-capture"
											>
												{t("androidEmulator.capture")}
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="s"
												iconLeft={RiRecordCircleLine}
												disabled={!running || isBusy || captureBusy}
												onClick={() => void startRecording()}
												data-testid="android-emulator-record"
											>
												{t("androidEmulator.record")}
											</Button>
										</>
									)
								) : null}
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiRefreshLine}
									disabled={!running || isBusy || captureBusy || recording !== null}
									onClick={() => void refreshScreen()}
									data-testid="android-emulator-screen-refresh"
								>
									{t("androidEmulator.screenRefresh")}
								</Button>
							</div>
						</div>

						{running && streamSupported ? (
							<fieldset
								className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0"
								aria-label={t("androidEmulator.hardwareKeys")}
							>
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiArrowGoBackLine}
									onClick={() => sendKeyevent("back")}
									data-testid="android-emulator-key-back"
								>
									{t("androidEmulator.key.back")}
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiHome2Line}
									onClick={() => sendKeyevent("home")}
									data-testid="android-emulator-key-home"
								>
									{t("androidEmulator.key.home")}
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiStackLine}
									onClick={() => sendKeyevent("recents")}
									data-testid="android-emulator-key-recents"
								>
									{t("androidEmulator.key.recents")}
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiVolumeDownLine}
									onClick={() => sendKeyevent("volume_down")}
									data-testid="android-emulator-key-vol-down"
								>
									{t("androidEmulator.key.volumeDown")}
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiVolumeUpLine}
									onClick={() => sendKeyevent("volume_up")}
									data-testid="android-emulator-key-vol-up"
								>
									{t("androidEmulator.key.volumeUp")}
								</Button>
							</fieldset>
						) : null}

						{running && !annotatingFrame ? (
							<p className="text-text-subtle tr-text-metadata">{t("androidEmulator.screenHelp")}</p>
						) : null}
						{annotatingFrame ? (
							<CaptureAnnotator
								frame={annotatingFrame}
								busy={annotatingBusy}
								onCancel={() => setAnnotatingFrame(null)}
								onSend={sendAnnotatedScreen}
								onSaveToStudio={async (annotated, notes) => {
									const projectId =
										Object.values(useAppStore.getState().workspaces)
											.flat()
											.find((w) => w?.id === workspaceId)?.projectId ?? "";
									if (!projectId) return;
									setAnnotatingBusy(true);
									try {
										const saved = await getTransport().request("studio.media.save", {
											projectId,
											workspaceId,
											scope: "project",
											title: t("studio.media.androidCaptureTitle"),
											source: "annotated",
											mimeType: "image/png",
											dataBase64: annotated.data,
											width: annotated.width,
											height: annotated.height,
											tags: ["android"],
											...(notes.length > 0 ? { notes: notes.join("\n") } : {}),
										});
										setAnnotatingFrame(null);
										toast.success(t("studio.media.httpCardSaved", { title: saved.title }));
									} catch (err) {
										toast.error(errorText(err));
									} finally {
										setAnnotatingBusy(false);
									}
								}}
							/>
						) : (
							<div className="flex min-w-0 justify-center overflow-hidden rounded-md bg-container-terminal-bg p-12">
								{screen && running ? (
									<button
										ref={screenButtonRef}
										type="button"
										tabIndex={0}
										aria-label={t("androidEmulator.screenAlt", {
											width: screen.width,
											height: screen.height,
										})}
										onClick={(event) => {
											screenButtonRef.current?.focus({ preventScroll: true });
											if (suppressClick.current) {
												suppressClick.current = false;
												return;
											}
											if (event.detail === 0) {
												void tap(Math.floor(screen.width / 2), Math.floor(screen.height / 2));
												return;
											}
											const point = readScreenPoint(
												event.clientX,
												event.clientY,
												event.currentTarget,
												screen,
											);
											void tap(point.x, point.y);
										}}
										onPointerDown={(event) => {
											event.currentTarget.focus({ preventScroll: true });
											if (!running || isBusy) return;
											suppressClick.current = false;
											pointerStart.current = readScreenPoint(
												event.clientX,
												event.clientY,
												event.currentTarget,
												screen,
											);
											event.currentTarget.setPointerCapture(event.pointerId);
										}}
										onPointerUp={(event) => {
											const startPoint = pointerStart.current;
											pointerStart.current = null;
											if (!startPoint || !running || isBusy) return;
											const endPoint = readScreenPoint(
												event.clientX,
												event.clientY,
												event.currentTarget,
												screen,
											);
											const distance = Math.hypot(
												endPoint.x - startPoint.x,
												endPoint.y - startPoint.y,
											);
											if (distance > 8) {
												suppressClick.current = true;
												void runAction(async () => {
													await getTransport().request("android.emulator.swipe", {
														x1: startPoint.x,
														y1: startPoint.y,
														x2: endPoint.x,
														y2: endPoint.y,
														durationMs: Math.max(50, Math.min(10_000, Date.now() - startPoint.at)),
													});
													setScreen(await getTransport().request("android.emulator.screen", {}));
												});
											}
										}}
										onPointerCancel={() => {
											pointerStart.current = null;
										}}
										onKeyDown={handleScreenKeyDown}
										onPaste={handleScreenPaste}
										className="flex max-h-[58vh] w-fit min-w-0 max-w-full cursor-pointer touch-none items-center justify-center overflow-hidden rounded-md border-0 bg-container-content-bg p-0 shadow-md focus-visible:focus-ring disabled:cursor-default"
										data-testid="android-emulator-screen"
									>
										<img
											src={`data:${screen.mimeType};base64,${screen.data}`}
											alt=""
											aria-hidden="true"
											draggable={false}
											className="h-auto max-h-[58vh] w-auto max-w-full select-none object-contain touch-none"
										/>
									</button>
								) : (
									<div className="flex flex-col items-center gap-8 py-24 text-center">
										<div className="flex size-40 items-center justify-center rounded-full bg-container-elevated-bg text-text-muted">
											<RiAndroidLine className="size-20" aria-hidden="true" />
										</div>
										<div className="flex max-w-md flex-col gap-4">
											<p className="text-text-default tr-text-ui">
												{t("androidEmulator.screenUnavailable")}
											</p>
											<p className="text-text-subtle tr-text-metadata">
												{t("androidEmulator.description")}
											</p>
										</div>
									</div>
								)}
							</div>
						)}
					</section>

					<section className="flex min-w-0 flex-col gap-6 border-border-muted border-t pt-12">
						<form onSubmit={submitInstall} className="flex min-w-0 flex-col gap-6">
							<h3 className="tr-text-eyebrow text-text-muted">
								{t("androidEmulator.installTitle")}
							</h3>
							<div className="flex min-w-0 flex-col gap-6 sm:flex-row sm:items-center">
								<AndroidApkPicker
									workspaceId={workspaceId}
									value={apkPath}
									disabled={!supported || isBusy}
									onSelect={setApkPath}
								/>
								<Button
									type="submit"
									variant={apkPath.trim() && running ? "primary" : "ghost"}
									size="m"
									disabled={!running || isBusy || !apkPath.trim()}
									data-testid="android-emulator-install"
								>
									{t("androidEmulator.install")}
								</Button>
							</div>
							<p className="text-text-subtle tr-text-metadata">{t("androidEmulator.apkHint")}</p>
						</form>
					</section>

					{supported && detailsRows.length > 0 ? (
						<details className="border-border-muted border-t pt-8">
							<summary className="cursor-pointer select-none tr-title-compact text-text-default">
								{t("androidEmulator.details")}
							</summary>
							<dl className="mt-12 grid min-w-0 grid-cols-2 gap-8 sm:grid-cols-3">
								{detailsRows.map(([label, value]) => (
									<div className="flex min-w-0 flex-col gap-2" key={label}>
										<dt className="text-text-subtle tr-text-metadata">{label}</dt>
										<dd className="min-w-0 break-words text-text-default tr-text-ui">{value}</dd>
									</div>
								))}
							</dl>
						</details>
					) : null}

					<details className="border-border-muted border-t pt-8">
						<summary className="cursor-pointer select-none tr-text-metadata text-text-muted hover:text-text-default">
							{t("androidEmulator.advancedCoordinates")}
						</summary>
						<div className="mt-12 flex flex-col gap-12">
							<form
								onSubmit={submitTap}
								className="grid min-w-0 grid-cols-2 items-end gap-8 sm:grid-cols-[1fr_1fr_auto]"
							>
								<label className="flex min-w-0 flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">
										{t("androidEmulator.tapX")}
									</span>
									<input
										type="number"
										min="0"
										max="100000"
										value={tapX}
										onChange={(event) => setTapX(event.currentTarget.value)}
										disabled={!running || isBusy}
										className={INPUT_CLASS}
									/>
								</label>
								<label className="flex min-w-0 flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">
										{t("androidEmulator.tapY")}
									</span>
									<input
										type="number"
										min="0"
										max="100000"
										value={tapY}
										onChange={(event) => setTapY(event.currentTarget.value)}
										disabled={!running || isBusy}
										className={INPUT_CLASS}
									/>
								</label>
								<Button
									type="submit"
									variant="ghost"
									size="m"
									disabled={!running || isBusy || tapX === "" || tapY === ""}
									className="col-span-2 sm:col-span-1"
									data-testid="android-emulator-tap"
								>
									{t("androidEmulator.tap")}
								</Button>
							</form>

							<form
								onSubmit={submitSwipe}
								className="flex min-w-0 flex-col gap-8 border-border-muted border-t pt-12"
							>
								<h3 className="tr-title-compact text-text-default">{t("androidEmulator.swipe")}</h3>
								<div className="grid min-w-0 grid-cols-2 gap-8">
									{swipeFields.map(({ label, value, onChange }) => (
										<label className="flex min-w-0 flex-col gap-4" key={label}>
											<span className="text-text-muted tr-text-metadata">{label}</span>
											<input
												type="number"
												min="0"
												max="100000"
												value={value}
												onChange={(event) => onChange(event.currentTarget.value)}
												disabled={!running || isBusy}
												className={INPUT_CLASS}
											/>
										</label>
									))}
								</div>
								<Button
									type="submit"
									variant="ghost"
									size="m"
									disabled={
										!running || isBusy || [fromX, fromY, toX, toY].some((value) => value === "")
									}
									className="self-start"
									data-testid="android-emulator-swipe"
								>
									{t("androidEmulator.sendSwipe")}
								</Button>
							</form>
						</div>
					</details>
				</div>
			</div>

			<section
				data-testid="android-emulator-logcat-console"
				className={cn(
					"flex shrink-0 min-w-0 flex-col overflow-hidden border-border-muted border-t bg-container-workspace-bg",
					logcatExpanded ? "h-240" : "",
				)}
			>
				<div
					className={cn(
						"flex flex-wrap items-center gap-6 bg-container-workspace-bg px-12 py-4",
						logcatExpanded && "border-border-muted border-b",
					)}
				>
					<button
						type="button"
						onClick={() => setLogcatExpanded((prev) => !prev)}
						aria-expanded={logcatExpanded}
						aria-label={t("androidEmulator.logsToggle")}
						className="flex items-center gap-6 rounded-sm border-0 bg-transparent p-2 text-text-default hover:bg-control-bg focus-visible:focus-ring"
					>
						<RiTerminalBoxLine className="size-14 text-text-muted" aria-hidden="true" />
						<span className="tr-text-metadata text-text-default">{t("androidEmulator.logs")}</span>
						{running ? (
							<span className="size-6 rounded-full bg-feedback-success" aria-hidden="true" />
						) : null}
						{logs?.truncated ? (
							<span className="tr-text-metadata text-text-subtle">
								{t("androidEmulator.logsTruncated")}
							</span>
						) : null}
						{filteredLogLines.length > 0 ? (
							<span className="rounded-full bg-container-content-bg px-6 py-2 tabular-nums text-text-subtle tr-text-metadata">
								{filteredLogLines.length}
							</span>
						) : null}
						{logcatExpanded ? (
							<RiArrowDownSLine className="size-14 text-text-muted" aria-hidden="true" />
						) : (
							<RiArrowUpSLine className="size-14 text-text-muted" aria-hidden="true" />
						)}
					</button>
					{logcatExpanded ? (
						<>
							<div className="flex flex-wrap items-center gap-2">
								{LOGCAT_LEVELS.map((lvl) => (
									<ToggleSegment
										key={lvl}
										testid={`android-emulator-log-level-${lvl.toLowerCase()}`}
										label={lvl === "ALL" ? t("androidEmulator.logsLevelAll") : lvl}
										active={logLevel === lvl}
										onClick={() => setLogLevel(lvl)}
									/>
								))}
							</div>
							<input
								value={logsSearch}
								onChange={(event) => setLogsSearch(event.currentTarget.value)}
								placeholder={t("androidEmulator.logsSearch")}
								aria-label={t("androidEmulator.logsSearch")}
								disabled={!running}
								className="h-24 min-w-[8rem] flex-1 rounded-md border-0 bg-container-elevated-bg px-8 tr-code-text-small text-text-default placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:focus-ring"
							/>
							<div className="flex items-center gap-2">
								<ToggleSegment
									testid="android-emulator-logs-autoscroll"
									label={t("androidEmulator.logsAutoScroll")}
									active={autoScrollLogs}
									onClick={() => setAutoScrollLogs((prev) => !prev)}
								/>
								<IconButton
									size="s"
									variant="ghost"
									selected={logHighlightsOpen || logHighlightPrefs.enabled}
									icon={RiMarkPenLine}
									label={t("debug.highlights.button")}
									tooltip={t("debug.highlights.button")}
									data-testid="android-emulator-highlights-toggle"
									onClick={() => setLogHighlightsOpen(true)}
								/>
								<IconButton
									size="s"
									variant="ghost"
									icon={RiFileCopyLine}
									label={t("androidEmulator.logsCopy")}
									tooltip={t("androidEmulator.logsCopy")}
									disabled={filteredLogs.length === 0}
									onClick={() => void navigator.clipboard.writeText(filteredLogs)}
								/>
								<IconButton
									size="s"
									variant="ghost"
									icon={RiDeleteBinLine}
									label={t("androidEmulator.logsClear")}
									tooltip={t("androidEmulator.logsClear")}
									disabled={!running}
									onClick={() => {
										setLiveLogLines([]);
										setLogs(null);
										void getTransport()
											.request("android.emulator.logcat.clear", {})
											.catch(() => {});
									}}
								/>
								<Button
									type="button"
									variant="ghost"
									size="s"
									iconLeft={RiSparklingLine}
									disabled={!running || filteredLogs.length === 0}
									onClick={askAiAboutLogs}
									data-testid="android-emulator-logs-ask-ai"
								>
									{t("androidEmulator.logsAskAi")}
								</Button>
								<IconButton
									size="s"
									variant="ghost"
									icon={RiRefreshLine}
									label={t("androidEmulator.refresh")}
									tooltip={t("androidEmulator.refresh")}
									disabled={!running || isBusy}
									onClick={() => void runAction(refreshInspection)}
									data-testid="android-emulator-inspect"
								/>
							</div>
						</>
					) : null}
				</div>
				{logcatExpanded ? (
					<div
						ref={logContainerRef}
						className="min-h-0 flex-1 overflow-auto bg-container-terminal-bg p-8"
					>
						{supported && filteredLogLines.length > 0 ? (
							<div className="flex flex-col gap-2">
								{filteredLogLines.map((line, index) => {
									const highlighted = highlightConsoleLine(
										line,
										logHighlightPrefs.rules,
										logHighlightPrefs.enabled,
									);
									return (
										<pre
											key={`${index}-${line.slice(0, 24)}`}
											className={cn(
												"whitespace-pre-wrap break-all rounded-xs px-4 py-2 tr-code-text-small transition-colors hover:bg-control-bg-hovered",
												highlighted.lineRule
													? highlightLineClasses(highlighted.lineRule)
													: logLineClass(line),
											)}
										>
											{highlighted.segments.map((seg, segIdx) => {
												const classes = cn(
													ansiStyleClasses(seg.ansi),
													seg.highlight ? highlightMatchClasses(seg.highlight) : "",
												);
												return classes ? (
													<span key={segIdx} className={classes}>
														{seg.text}
													</span>
												) : (
													seg.text
												);
											})}
										</pre>
									);
								})}
							</div>
						) : (
							<p className="text-text-subtle tr-text-metadata">
								{supported && (logs || running)
									? t("androidEmulator.logsEmpty")
									: t("androidEmulator.screenUnavailable")}
							</p>
						)}
					</div>
				) : null}
			</section>

			<DebugConsoleHighlightsDialog
				open={logHighlightsOpen}
				onOpenChange={setLogHighlightsOpen}
				prefs={logHighlightPrefs}
				onChange={updateLogHighlightPrefs}
				defaultRules={defaultAndroidLogcatHighlightRules}
				testId="android-emulator-highlights-modal"
			/>

			<Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
				<DialogContent className="max-w-[30rem]" data-testid="android-emulator-settings-modal">
					<DialogHeader>
						<DialogTitle>{t("androidEmulator.settingsTitle")}</DialogTitle>
					</DialogHeader>
					<div className="flex min-w-0 flex-col gap-12">
						<div className="flex flex-col gap-6">
							<span className="tr-text-metadata text-text-muted">
								{t("androidEmulator.perfLabel")}
							</span>
							<div className="flex flex-wrap items-center gap-4">
								<ToggleSegment
									testid="android-emulator-perf-eco"
									label={t("androidEmulator.perfEco")}
									active={performanceMode === "eco"}
									onClick={() => changePerformanceMode("eco")}
								/>
								<ToggleSegment
									testid="android-emulator-perf-balanced"
									label={t("androidEmulator.perfBalanced")}
									active={performanceMode === "balanced"}
									onClick={() => changePerformanceMode("balanced")}
								/>
								<ToggleSegment
									testid="android-emulator-perf-performance"
									label={t("androidEmulator.perfPerformance")}
									active={performanceMode === "performance"}
									onClick={() => changePerformanceMode("performance")}
								/>
							</div>
						</div>

						<div className="flex flex-col gap-6">
							<span className="tr-text-metadata text-text-muted">
								{t("androidEmulator.displayMode")}
							</span>
							<div className="flex flex-wrap items-center gap-4">
								<ToggleSegment
									testid="android-emulator-display-embedded"
									label={t("androidEmulator.displayEmbedded")}
									active={displayMode === "embedded"}
									onClick={() => {
										if (!running) setDisplayMode("embedded");
									}}
								/>
								<ToggleSegment
									testid="android-emulator-display-native"
									label={t("androidEmulator.displayNative")}
									active={displayMode === "native"}
									onClick={() => {
										if (!running) setDisplayMode("native");
									}}
								/>
							</div>
						</div>

						<div className="flex flex-col gap-6">
							<span className="tr-text-metadata text-text-muted">
								{t("androidEmulator.idleTtlLabel")}
							</span>
							<div className="inline-flex w-fit items-center gap-4 rounded-full bg-control-bg px-6 py-2">
								<IconButton
									size="s"
									variant="ghost"
									icon={RiSubtractLine}
									label={t("androidEmulator.idleTtlDecrease")}
									disabled={!supported || idleTtlMinutes <= 1}
									onClick={() => changeIdleTtl(-1)}
									data-testid="android-emulator-ttl-decrease"
								/>
								<span
									data-testid="android-emulator-ttl-value"
									className="min-w-48 text-center tabular-nums text-text-default tr-text-ui"
								>
									{t("androidEmulator.idleTtlMinutes", { minutes: idleTtlMinutes })}
								</span>
								<IconButton
									size="s"
									variant="ghost"
									icon={RiAddLine}
									label={t("androidEmulator.idleTtlIncrease")}
									disabled={!supported || idleTtlMinutes >= 120}
									onClick={() => changeIdleTtl(1)}
									data-testid="android-emulator-ttl-increase"
								/>
							</div>
						</div>

						{running ? (
							<div className="flex flex-col gap-6">
								<span className="tr-text-metadata text-text-muted">
									{t("androidEmulator.portForwardLabel")}
								</span>
								<div className="flex flex-wrap items-center gap-8">
									<input
										type="number"
										min={1}
										max={65535}
										value={reversePortInput}
										onChange={(event) => setReversePortInput(event.currentTarget.value)}
										aria-label={t("androidEmulator.portForwardLabel")}
										className="h-28 w-24 rounded-md border-0 bg-control-bg px-8 tr-code-text-small text-text-default transition-colors hover:bg-control-bg-hovered focus-visible:focus-ring"
									/>
									<Button
										type="button"
										variant="ghost"
										size="s"
										iconLeft={RiLinksLine}
										disabled={isBusy}
										onClick={applyPortForward}
										data-testid="android-emulator-reverse-port"
									>
										{t("androidEmulator.portForwardButton")}
									</Button>
								</div>
							</div>
						) : null}
					</div>
					<DialogFooter>
						<Button type="button" variant="primary" size="m" onClick={() => setSettingsOpen(false)}>
							{t("common.close")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
