import { randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
	type AndroidDisplayMode,
	type AndroidEmulatorDetails,
	type AndroidEmulatorLogs,
	type AndroidEmulatorPreferences,
	type AndroidEmulatorRecordingStatus,
	type AndroidEmulatorScreenshot,
	type AndroidEmulatorState,
	type AndroidEmulatorStatus,
	type AndroidFramePush,
	type AndroidKeyEvent,
	type AndroidLogPush,
	type AndroidPerformanceMode,
	CAPTURE_LIMITS,
} from "@thinkrail/contracts";
import { runBounded } from "../subprocess";

export type AndroidFramePublisher = (frame: AndroidFramePush) => void;
export type AndroidLogPublisher = (batch: AndroidLogPush) => void;
export type AndroidStatusPublisher = (status: AndroidEmulatorStatus) => void;

let androidFramePublisher: AndroidFramePublisher | null = null;
let androidLogPublisher: AndroidLogPublisher | null = null;
let androidStatusPublisher: AndroidStatusPublisher | null = null;

export function setAndroidFramePublisher(publisher: AndroidFramePublisher | null): void {
	androidFramePublisher = publisher;
}

export function setAndroidLogPublisher(publisher: AndroidLogPublisher | null): void {
	androidLogPublisher = publisher;
}

export function setAndroidStatusPublisher(publisher: AndroidStatusPublisher | null): void {
	androidStatusPublisher = publisher;
}

const KEYEVENT_CODES: Record<AndroidKeyEvent, number> = {
	home: 3,
	back: 4,
	recents: 187,
	volume_up: 24,
	volume_down: 25,
	enter: 66,
	backspace: 67,
};

function hashBytesFnv1a64(bytes: Uint8Array): string {
	let hash = 0xcbf29ce484222325n;
	const prime = 0x100000001b3n;
	for (let i = 0; i < bytes.length; i += 1) {
		hash ^= BigInt(bytes[i] ?? 0);
		hash = BigInt.asUintN(64, hash * prime);
	}
	return hash.toString(16);
}

function extractHierarchyXml(raw: string): string {
	const start = raw.indexOf("<?xml");
	const hierarchyStart = start >= 0 ? start : raw.indexOf("<hierarchy");
	if (hierarchyStart < 0) return "";
	const endTag = "</hierarchy>";
	const endIdx = raw.indexOf(endTag, hierarchyStart);
	if (endIdx >= 0) {
		return raw.slice(hierarchyStart, endIdx + endTag.length).trim();
	}
	return raw.slice(hierarchyStart).trim();
}

export const ANDROID_EMULATOR_IDLE_TTL_MS = 30 * 60 * 1000;

const AVD_NAME = /^[A-Za-z0-9._-]{1,128}$/;
const EMULATOR_SERIAL = /^emulator-\d{4,5}$/;
const MAX_PORT = 5682;
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
const MAX_LOG_BYTES = 256 * 1024;
const MAX_APK_BYTES = 256 * 1024 * 1024;
const MAX_COORDINATE = 100_000;

export interface AndroidToolchain {
	adb: string[] | null;
	emulator: string[] | null;
	sdkRoot?: string;
}

interface ActiveEmulator {
	avdName: string;
	serial: string;
	process: ReturnType<typeof Bun.spawn>;
	state: AndroidEmulatorState;
	performanceMode: AndroidPerformanceMode;
	displayMode: AndroidDisplayMode;
	lastActivityAt: number;
	exited: boolean;
}

interface PendingStart {
	avdName: string;
	controller: AbortController;
	promise: Promise<AndroidEmulatorStatus>;
}

interface ActiveRecording {
	workspaceId: string;
	serial: string;
	process: ReturnType<typeof Bun.spawn>;
	devicePath: string;
	startedAt: number;
	durationMs: number;
	width: number;
	height: number;
}

export interface AndroidEmulatorRecordingData {
	data: Buffer;
	width: number;
	height: number;
	durationMs: number;
}

function executableAt(root: string, path: string): string[] | null {
	const base = join(root, path);
	const candidates = process.platform === "win32" ? [base, `${base}.exe`] : [base];
	const executable = candidates.find((candidate) => existsSync(candidate));
	return executable ? [executable] : null;
}

function sdkRootFromEnvironment(): string | undefined {
	const suffix =
		process.platform === "darwin"
			? ["Library", "Android", "sdk"]
			: process.platform === "win32"
				? ["AppData", "Local", "Android", "Sdk"]
				: ["Android", "Sdk"];
	const candidates = [
		process.env.ANDROID_SDK_ROOT,
		process.env.ANDROID_HOME,
		join(homedir(), ...suffix),
	].filter((candidate): candidate is string => Boolean(candidate));
	return candidates.find((candidate) => existsSync(candidate));
}

export function resolveAndroidToolchain(): AndroidToolchain {
	const sdkRoot = sdkRootFromEnvironment();
	const adbFromSdk = sdkRoot ? executableAt(sdkRoot, join("platform-tools", "adb")) : null;
	const adbFromPath = Bun.which("adb");
	const adb = adbFromSdk ?? (adbFromPath ? [adbFromPath] : null);
	const emulatorFromSdk = sdkRoot ? executableAt(sdkRoot, join("emulator", "emulator")) : null;
	const emulatorFromPath = Bun.which("emulator");
	const emulator = emulatorFromSdk ?? (emulatorFromPath ? [emulatorFromPath] : null);
	return { adb, emulator, ...(sdkRoot ? { sdkRoot } : {}) };
}

function isWithin(root: string, candidate: string): boolean {
	const path = relative(root, candidate);
	return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

async function createApkSnapshot(
	workspaceRoot: string,
	workspacePath: string,
): Promise<{ path: string; directory: string }> {
	if (
		typeof workspacePath !== "string" ||
		workspacePath.length === 0 ||
		workspacePath.length > 1000 ||
		workspacePath.includes("\0") ||
		isAbsolute(workspacePath)
	) {
		throw new Error("Choose an APK using a relative path inside the active workspace.");
	}
	let source: Awaited<ReturnType<typeof open>> | undefined;
	let directory: string | undefined;
	try {
		const root = await realpath(workspaceRoot);
		const candidate = resolve(root, workspacePath);
		if (!isWithin(root, candidate)) throw new Error("outside");
		const resolved = await realpath(candidate);
		if (!isWithin(root, resolved)) throw new Error("outside");
		source = await open(
			resolved,
			process.platform === "win32"
				? "r"
				: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
		);
		const info = await source.stat();
		const currentPath = await realpath(resolved);
		const currentPathInfo = await stat(resolved);
		if (
			!isWithin(root, currentPath) ||
			currentPathInfo.dev !== info.dev ||
			currentPathInfo.ino !== info.ino ||
			!info.isFile() ||
			extname(resolved).toLowerCase() !== ".apk" ||
			info.size > MAX_APK_BYTES
		) {
			throw new Error("invalid");
		}
		directory = await mkdtemp(join(tmpdir(), "thinkrail-android-apk-"));
		const path = join(directory, "install.apk");
		const snapshot = await open(path, "wx", 0o600);
		try {
			const buffer = Buffer.allocUnsafe(64 * 1024);
			let position = 0;
			while (position < info.size) {
				const { bytesRead } = await source.read(
					buffer,
					0,
					Math.min(buffer.byteLength, info.size - position),
					position,
				);
				if (bytesRead === 0) throw new Error("invalid");
				let written = 0;
				while (written < bytesRead) {
					const result = await snapshot.write(
						buffer,
						written,
						bytesRead - written,
						position + written,
					);
					if (result.bytesWritten === 0) throw new Error("invalid");
					written += result.bytesWritten;
				}
				position += bytesRead;
			}
			if ((await snapshot.stat()).size !== info.size) throw new Error("invalid");
		} finally {
			await snapshot.close();
		}
		await source.close();
		source = undefined;
		return { path, directory };
	} catch {
		await source?.close().catch(() => {});
		if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
		throw new Error("APK must be a regular file up to 256 MiB inside the active workspace.");
	}
}

function parseEmulatorPorts(output: string): Set<number> {
	const ports = new Set<number>();
	for (const line of output.split(/\r?\n/)) {
		const match = line.match(/^emulator-(\d{4,5})\s/);
		if (match) ports.add(Number(match[1]));
	}
	return ports;
}

function checkPng(bytes: Uint8Array): { width: number; height: number } {
	const signature = [137, 80, 78, 71, 13, 10, 26, 10];
	if (bytes.byteLength < 24 || signature.some((byte, index) => bytes[index] !== byte)) {
		throw new Error("The Android emulator did not return a valid screenshot.");
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const width = view.getUint32(16, false);
	const height = view.getUint32(20, false);
	if (width < 1 || height < 1 || width > 8192 || height > 8192) {
		throw new Error("The Android emulator returned an unsupported screen size.");
	}
	return { width, height };
}

function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

function isMp4(bytes: Uint8Array): boolean {
	return (
		bytes.byteLength >= 12 &&
		bytes[4] === 0x66 &&
		bytes[5] === 0x74 &&
		bytes[6] === 0x79 &&
		bytes[7] === 0x70
	);
}

function boundedLines(value: number | undefined): number {
	if (value === undefined) return 200;
	if (!Number.isInteger(value) || value < 1 || value > 1000) {
		throw new Error("Log line count must be between 1 and 1000.");
	}
	return value;
}

function coordinate(value: number): string {
	if (!Number.isInteger(value) || value < 0 || value > MAX_COORDINATE) {
		throw new Error("Screen coordinates must be non-negative whole numbers.");
	}
	return String(value);
}

export class AndroidEmulatorManager {
	private readonly toolchain: AndroidToolchain;
	private readonly customIdleTtlMs: number | undefined;
	private prefsLoaded = false;
	private idleTtlMs: number;
	private lastTouchEmitAt = 0;
	private active: ActiveEmulator | undefined;
	private idleTimer: ReturnType<typeof setTimeout> | undefined;
	private pendingStart: PendingStart | undefined;
	private stopPromise: Promise<AndroidEmulatorStatus> | undefined;
	private apkInstallInProgress = false;
	private recording: ActiveRecording | undefined;
	private streamSubscribers = 0;
	private streamLoopPromise: Promise<void> | undefined;
	private streamWake: (() => void) | undefined;
	private burstUntil = 0;
	private lastFrameHash: string | undefined;
	private performanceMode: AndroidPerformanceMode = "balanced";
	private logcatSubscribers = 0;
	private logcatProcess: ReturnType<typeof Bun.spawn> | undefined;
	private logcatFlushTimer: ReturnType<typeof setTimeout> | undefined;
	private pendingLogLines: string[] = [];

	constructor(options: { toolchain?: AndroidToolchain; idleTtlMs?: number } = {}) {
		this.toolchain = options.toolchain ?? resolveAndroidToolchain();
		this.customIdleTtlMs = options.idleTtlMs;
		this.idleTtlMs = options.idleTtlMs ?? ANDROID_EMULATOR_IDLE_TTL_MS;
	}

	async listAvds(signal?: AbortSignal): Promise<string[]> {
		const emulator = this.requireEmulator();
		const result = await runBounded([...emulator, "-list-avds"], {
			timeoutMs: 10_000,
			maxOutputBytes: 64 * 1024,
			...(signal ? { signal } : {}),
		});
		if (!result.ok || result.truncated) {
			throw new Error("Could not list Android virtual devices. Check the local Android SDK.");
		}
		return [
			...new Set(
				result.out
					.split(/\r?\n/)
					.map((name) => name.trim())
					.filter((name) => AVD_NAME.test(name)),
			),
		];
	}

	private buildStatusSnapshot(
		resources?: Pick<AndroidEmulatorStatus, "cpuPercent" | "memoryBytes">,
	): AndroidEmulatorStatus {
		const issue = this.toolchainIssue();
		const current = this.active;
		return {
			available: issue === undefined,
			...(issue ? { issue } : {}),
			state: current && !current.exited ? current.state : "stopped",
			...(current && !current.exited
				? {
						avdName: current.avdName,
						serial: current.serial,
						performanceMode: current.performanceMode,
						displayMode: current.displayMode,
						lastActivityAt: current.lastActivityAt,
						idleRemainingMs: Math.max(0, this.idleTtlMs - (Date.now() - current.lastActivityAt)),
					}
				: { performanceMode: this.performanceMode }),
			...(resources ?? {}),
			...(this.recording
				? {
						recording: {
							startedAt: this.recording.startedAt,
							durationMs: this.recording.durationMs,
						} satisfies AndroidEmulatorRecordingStatus,
					}
				: {}),
			idleTtlMs: this.idleTtlMs,
		};
	}

	private emitStatus(): void {
		androidStatusPublisher?.(this.buildStatusSnapshot());
	}

	private prefsPath(): string {
		const baseDir = process.env.THINKRAIL_DATA_DIR || join(homedir(), ".thinkrail");
		return join(baseDir, "android-prefs.json");
	}

	private sanitizePreferences(raw: unknown): AndroidEmulatorPreferences {
		if (!raw || typeof raw !== "object") return {};
		const rec = raw as Record<string, unknown>;
		return {
			...(typeof rec.avdName === "string" && AVD_NAME.test(rec.avdName)
				? { avdName: rec.avdName }
				: {}),
			...(rec.performanceMode === "eco" ||
			rec.performanceMode === "balanced" ||
			rec.performanceMode === "performance"
				? { performanceMode: rec.performanceMode }
				: {}),
			...(rec.displayMode === "embedded" || rec.displayMode === "native"
				? { displayMode: rec.displayMode }
				: {}),
			...(typeof rec.reversePort === "string" && /^\d{1,5}$/.test(rec.reversePort.trim())
				? { reversePort: rec.reversePort.trim() }
				: {}),
			...(typeof rec.idleTtlMinutes === "number" &&
			Number.isFinite(rec.idleTtlMinutes) &&
			rec.idleTtlMinutes >= 1 &&
			rec.idleTtlMinutes <= 120
				? { idleTtlMinutes: Math.round(rec.idleTtlMinutes) }
				: {}),
		};
	}

	async getPreferences(): Promise<AndroidEmulatorPreferences> {
		this.prefsLoaded = true;
		try {
			const raw = await readFile(this.prefsPath(), "utf8");
			const prefs = this.sanitizePreferences(JSON.parse(raw));
			if (prefs.performanceMode) this.performanceMode = prefs.performanceMode;
			if (prefs.idleTtlMinutes !== undefined && this.customIdleTtlMs === undefined) {
				this.idleTtlMs = prefs.idleTtlMinutes * 60_000;
			}
			return prefs;
		} catch {
			return {};
		}
	}

	async setPreferences(next: AndroidEmulatorPreferences): Promise<AndroidEmulatorPreferences> {
		const current = await this.getPreferences();
		const sanitized = this.sanitizePreferences({ ...current, ...next });
		if (sanitized.performanceMode) this.performanceMode = sanitized.performanceMode;
		if (sanitized.idleTtlMinutes !== undefined && this.customIdleTtlMs === undefined) {
			this.idleTtlMs = sanitized.idleTtlMinutes * 60_000;
		}
		try {
			const file = this.prefsPath();
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, JSON.stringify(sanitized, null, 2), "utf8");
		} catch {}
		return sanitized;
	}

	async setIdleTtlMinutes(minutes: number): Promise<AndroidEmulatorStatus> {
		const clamped = Math.max(1, Math.min(120, Math.round(minutes)));
		await this.setPreferences({ idleTtlMinutes: clamped });
		this.idleTtlMs = clamped * 60_000;
		if (this.active && !this.active.exited) {
			this.touch(this.active);
		}
		const next = await this.status();
		androidStatusPublisher?.(next);
		return next;
	}

	async status(): Promise<AndroidEmulatorStatus> {
		if (!this.prefsLoaded && this.customIdleTtlMs === undefined) {
			await this.getPreferences();
		}
		const active = this.active;
		let transitionedToRunning = false;
		if (active && !active.exited && active.state === "starting") {
			const deviceState = await this.adbText(active.serial, ["get-state"], 3000, 4096);
			if (deviceState === "device") {
				const bootComplete = await this.adbText(
					active.serial,
					["shell", "getprop", "sys.boot_completed"],
					3000,
					4096,
				);
				if (bootComplete === "1") {
					active.state = "running";
					this.touch(active);
					transitionedToRunning = true;
				}
			}
		}
		const current = this.active;
		const resources =
			current && !current.exited ? await this.processResources(current.process.pid) : undefined;
		const snapshot = this.buildStatusSnapshot(resources);
		if (transitionedToRunning) androidStatusPublisher?.(snapshot);
		return snapshot;
	}

	private async processResources(
		pid: number,
	): Promise<Pick<AndroidEmulatorStatus, "cpuPercent" | "memoryBytes">> {
		if (process.platform === "win32" || !Number.isInteger(pid) || pid <= 0) return {};
		const ps = Bun.which("ps") ?? "/bin/ps";
		const result = await runBounded([ps, "-p", String(pid), "-o", "%cpu=,rss="], {
			timeoutMs: 3000,
			maxOutputBytes: 4096,
		});
		if (!result.ok || result.truncated) return {};
		const [cpu, rss] = result.out.trim().split(/\s+/);
		const cpuPercent = Number(cpu);
		const memoryKb = Number(rss);
		if (!Number.isFinite(cpuPercent) || !Number.isFinite(memoryKb)) return {};
		return {
			cpuPercent: Math.max(0, Math.round(cpuPercent * 10) / 10),
			memoryBytes: Math.max(0, Math.round(memoryKb * 1024)),
		};
	}

	start(
		avdName?: string,
		options: { performanceMode?: AndroidPerformanceMode; displayMode?: AndroidDisplayMode } = {},
	): Promise<AndroidEmulatorStatus> {
		if (options.performanceMode) {
			this.performanceMode = options.performanceMode;
		}
		const requestedAvd = avdName?.trim() ?? "";
		if (this.stopPromise) return this.stopPromise.then(() => this.start(avdName, options));
		const pending = this.pendingStart;
		if (pending) {
			return pending.avdName === requestedAvd
				? pending.promise
				: Promise.reject(new Error("Stop the current ThinkRail emulator before starting another."));
		}
		const controller = new AbortController();
		const promise = this.startInternal(
			requestedAvd,
			options.performanceMode,
			options.displayMode,
			controller.signal,
		).finally(() => {
			if (this.pendingStart?.promise === promise) this.pendingStart = undefined;
		});
		this.pendingStart = { avdName: requestedAvd, controller, promise };
		return promise;
	}

	private async startInternal(
		requestedAvd: string,
		requestedPerformanceMode: AndroidPerformanceMode | undefined,
		requestedDisplayMode: AndroidDisplayMode | undefined,
		signal: AbortSignal,
	): Promise<AndroidEmulatorStatus> {
		const adb = this.requireAdb();
		const emulator = this.requireEmulator();
		const availableAvds = await this.listAvds(signal);
		if (signal.aborted) return this.status();
		const saved = await this.getPreferences();
		if (signal.aborted) return this.status();
		const avdName =
			requestedAvd ||
			(saved.avdName && availableAvds.includes(saved.avdName)
				? saved.avdName
				: (availableAvds[0] ?? ""));
		if (!avdName || !AVD_NAME.test(avdName) || !availableAvds.includes(avdName)) {
			throw new Error("Choose an Android virtual device from the available AVD list.");
		}
		const performanceMode =
			requestedPerformanceMode ?? saved.performanceMode ?? this.performanceMode;
		const displayMode: AndroidDisplayMode = requestedDisplayMode ?? saved.displayMode ?? "embedded";
		this.performanceMode = performanceMode;
		if (signal.aborted) return this.status();
		if (this.active && !this.active.exited) {
			if (this.active.avdName === avdName) return this.status();
			throw new Error("Stop the current ThinkRail emulator before starting another.");
		}
		const devices = await runBounded([...adb, "devices", "-l"], {
			timeoutMs: 5000,
			maxOutputBytes: 64 * 1024,
			signal,
		});
		if (!devices.ok || devices.truncated) {
			throw new Error("Could not safely inspect Android emulator ports.");
		}
		if (signal.aborted) return this.status();
		const occupied = parseEmulatorPorts(devices.out);
		let port: number | undefined;
		for (let candidate = 5554; candidate <= MAX_PORT; candidate += 2) {
			if (!occupied.has(candidate)) {
				port = candidate;
				break;
			}
		}
		if (port === undefined) throw new Error("No Android emulator port is available.");
		const gpuFlag =
			performanceMode === "performance"
				? ["-gpu", "host"]
				: performanceMode === "balanced"
					? ["-gpu", "auto"]
					: [];
		const windowFlags = displayMode === "native" ? [] : ["-no-window", "-no-audio"];
		const args = [
			...emulator,
			`@${avdName}`,
			"-port",
			String(port),
			...windowFlags,
			...gpuFlag,
			"-no-boot-anim",
			"-no-snapshot-save",
		];
		let child: ReturnType<typeof Bun.spawn>;
		try {
			child = Bun.spawn(args, {
				stdin: "ignore",
				stdout: "ignore",
				stderr: "ignore",
				windowsHide: true,
			});
		} catch {
			throw new Error("Could not start the Android emulator. Check the local SDK installation.");
		}
		const active: ActiveEmulator = {
			avdName,
			serial: `emulator-${port}`,
			process: child,
			state: "starting",
			performanceMode,
			displayMode,
			lastActivityAt: Date.now(),
			exited: false,
		};
		this.active = active;
		void this.setPreferences({ avdName, performanceMode, displayMode });
		this.emitStatus();
		void child.exited.then(() => {
			active.exited = true;
			this.clearIdleTimer();
			void this.cancelRecording();
			if (this.active === active) {
				this.active = undefined;
				this.emitStatus();
			}
		});
		this.scheduleIdleStop(active);
		return this.status();
	}

	stop(): Promise<AndroidEmulatorStatus> {
		if (this.stopPromise) return this.stopPromise;
		const pending = this.pendingStart;
		pending?.controller.abort();
		let stopping: Promise<AndroidEmulatorStatus>;
		stopping = (async () => {
			if (pending) await pending.promise.catch(() => {});
			return this.stopActive();
		})().finally(() => {
			if (this.stopPromise === stopping) this.stopPromise = undefined;
		});
		this.stopPromise = stopping;
		return stopping;
	}

	private async stopActive(): Promise<AndroidEmulatorStatus> {
		this.stopStreamLoop();
		this.stopLogcatProcess();
		this.lastFrameHash = undefined;
		await this.cancelRecording();
		const active = this.active;
		if (!active || active.exited) {
			this.active = undefined;
			return this.status();
		}
		this.clearIdleTimer();
		active.state = "stopping";
		this.emitStatus();
		if (this.toolchain.adb && EMULATOR_SERIAL.test(active.serial)) {
			try {
				await runBounded([...this.toolchain.adb, "-s", active.serial, "emu", "kill"], {
					timeoutMs: 5000,
					maxOutputBytes: 4096,
				});
			} catch {}
		}
		try {
			active.process.kill("SIGTERM");
		} catch {}
		const exited = await this.waitForExit(active.process, 3000);
		if (!exited) {
			try {
				active.process.kill("SIGKILL");
			} catch {}
			await this.waitForExit(active.process, 1500);
		}
		if (this.active === active) this.active = undefined;
		const finalStatus = await this.status();
		androidStatusPublisher?.(finalStatus);
		return finalStatus;
	}

	async dispose(): Promise<void> {
		await this.stop();
	}

	async details(): Promise<AndroidEmulatorDetails> {
		const active = await this.requireRunning();
		this.touch(active);
		const [manufacturer, model, androidVersion, apiLevel, size, density] = await Promise.all([
			this.adbText(active.serial, ["shell", "getprop", "ro.product.manufacturer"]),
			this.adbText(active.serial, ["shell", "getprop", "ro.product.model"]),
			this.adbText(active.serial, ["shell", "getprop", "ro.build.version.release"]),
			this.adbText(active.serial, ["shell", "getprop", "ro.build.version.sdk"]),
			this.adbText(active.serial, ["shell", "wm", "size"]),
			this.adbText(active.serial, ["shell", "wm", "density"]),
		]);
		const resolution = size?.match(/(?:Physical|Override) size:\s*(\d+x\d+)/)?.[1];
		const densityDpi = density?.match(/(?:Physical|Override) density:\s*(\d+)/)?.[1];
		return {
			...(manufacturer ? { manufacturer } : {}),
			...(model ? { model } : {}),
			...(androidVersion ? { androidVersion } : {}),
			...(apiLevel ? { apiLevel } : {}),
			...(resolution ? { resolution } : {}),
			...(densityDpi ? { densityDpi } : {}),
		};
	}

	async screenshot(): Promise<AndroidEmulatorScreenshot> {
		const active = await this.requireRunning();
		this.touch(active);
		const result = await runBounded(
			[...this.requireAdb(), "-s", active.serial, "exec-out", "screencap", "-p"],
			{
				timeoutMs: 15_000,
				stdout: "bytes",
				maxOutputBytes: MAX_SCREENSHOT_BYTES,
			},
		);
		if (!result.ok || result.truncated) {
			throw new Error("Could not capture a complete Android emulator screenshot.");
		}
		const { width, height } = checkPng(result.out);
		return {
			mimeType: "image/png",
			data: Buffer.from(result.out).toString("base64"),
			width,
			height,
		};
	}

	async recordStart(
		workspaceId: string,
		durationMs = 30_000,
	): Promise<AndroidEmulatorRecordingStatus> {
		const active = await this.requireRunning();
		if (this.recording) throw new Error("An Android recording is already in progress.");
		if (!workspaceId || workspaceId.includes("\0")) {
			throw new Error("Android recording workspace is invalid.");
		}
		if (
			!Number.isInteger(durationMs) ||
			durationMs < 1_000 ||
			durationMs > CAPTURE_LIMITS.maxDurationMs
		) {
			throw new Error("Android recording duration must be between 1 and 60 seconds.");
		}
		const { width, height } = await this.screenSize(active.serial);
		const devicePath = `/sdcard/thinkrail-${randomUUID()}.mp4`;
		let process: ReturnType<typeof Bun.spawn>;
		try {
			process = Bun.spawn(
				[
					...this.requireAdb(),
					"-s",
					active.serial,
					"shell",
					"screenrecord",
					"--time-limit",
					String(Math.ceil(durationMs / 1000)),
					"--bit-rate",
					"4000000",
					devicePath,
				],
				{
					stdin: "ignore",
					stdout: "ignore",
					stderr: "ignore",
					windowsHide: true,
				},
			);
		} catch {
			throw new Error("Could not start the Android screen recording.");
		}
		this.recording = {
			workspaceId,
			serial: active.serial,
			process,
			devicePath,
			startedAt: Date.now(),
			durationMs,
			width,
			height,
		};
		this.touch(active);
		return { startedAt: this.recording.startedAt, durationMs };
	}

	async recordStop(workspaceId: string): Promise<AndroidEmulatorRecordingData> {
		const recording = this.recording;
		if (!recording || recording.workspaceId !== workspaceId) {
			throw new Error("No Android recording is active for this workspace.");
		}
		this.recording = undefined;
		const adb = this.requireAdb();
		try {
			await runBounded([...adb, "-s", recording.serial, "shell", "pkill", "-INT", "screenrecord"], {
				timeoutMs: 5_000,
				maxOutputBytes: 4096,
			});
		} catch {}
		if (!(await this.waitForExit(recording.process, 2_500))) {
			try {
				recording.process.kill("SIGKILL");
			} catch {}
			await this.waitForExit(recording.process, 1_500);
		}
		const directory = await mkdtemp(join(tmpdir(), "thinkrail-android-recording-"));
		const localPath = join(directory, "recording.mp4");
		try {
			const pulled = await runBounded(
				[...adb, "-s", recording.serial, "pull", recording.devicePath, localPath],
				{ timeoutMs: 30_000, maxOutputBytes: 64 * 1024 },
			);
			if (!pulled.ok || pulled.truncated) {
				throw new Error("Could not retrieve the Android screen recording.");
			}
			const bytes = await readFile(localPath);
			if (bytes.byteLength < 12 || bytes.byteLength > CAPTURE_LIMITS.videoBytes || !isMp4(bytes)) {
				throw new Error("The Android screen recording is not a valid MP4 file.");
			}
			return {
				data: bytes,
				width: recording.width,
				height: recording.height,
				durationMs: Math.max(1, Math.min(recording.durationMs, Date.now() - recording.startedAt)),
			};
		} finally {
			await rm(directory, { recursive: true, force: true }).catch(() => {});
			try {
				await runBounded(
					[...adb, "-s", recording.serial, "shell", "rm", "-f", recording.devicePath],
					{ timeoutMs: 5_000, maxOutputBytes: 4096 },
				);
			} catch {}
		}
	}

	private async cancelRecording(): Promise<void> {
		const recording = this.recording;
		if (!recording) return;
		this.recording = undefined;
		const adb = this.toolchain.adb;
		if (adb) {
			try {
				await runBounded(
					[...adb, "-s", recording.serial, "shell", "pkill", "-INT", "screenrecord"],
					{ timeoutMs: 5_000, maxOutputBytes: 4096 },
				);
			} catch {}
		}
		try {
			recording.process.kill("SIGTERM");
		} catch {}
		if (adb) {
			try {
				await runBounded(
					[...adb, "-s", recording.serial, "shell", "rm", "-f", recording.devicePath],
					{ timeoutMs: 5_000, maxOutputBytes: 4096 },
				);
			} catch {}
		}
	}

	private async screenSize(serial: string): Promise<{ width: number; height: number }> {
		const size = await this.adbText(serial, ["shell", "wm", "size"]);
		const match = size?.match(/(?:Physical|Override) size:\s*(\d+)x(\d+)/);
		if (!match) throw new Error("Could not read the Android emulator screen size.");
		const width = Number(match[1]);
		const height = Number(match[2]);
		if (
			!Number.isInteger(width) ||
			!Number.isInteger(height) ||
			width < 1 ||
			height < 1 ||
			width > 8192 ||
			height > 8192
		) {
			throw new Error("The Android emulator returned an unsupported screen size.");
		}
		return { width, height };
	}

	async tap(x: number, y: number): Promise<void> {
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, [
			"shell",
			"input",
			"tap",
			coordinate(x),
			coordinate(y),
		]);
		this.triggerStreamBurst();
	}

	async typeText(text: string): Promise<void> {
		if (
			typeof text !== "string" ||
			text.length < 1 ||
			text.length > 2000 ||
			text.includes("%") ||
			[...text].some((character) => {
				const codePoint = character.codePointAt(0) ?? 0;
				return codePoint <= 0x1f || codePoint === 0x7f;
			})
		) {
			throw new Error(
				"Text must be 1–2000 characters without control characters or percent signs.",
			);
		}
		const active = await this.requireRunning();
		this.touch(active);
		const encoded = text.replaceAll(" ", "%s");
		await this.runDeviceAction(active.serial, ["shell", "input", "text", shellQuote(encoded)]);
		this.triggerStreamBurst();
	}

	async swipe(x1: number, y1: number, x2: number, y2: number, durationMs = 300): Promise<void> {
		if (!Number.isInteger(durationMs) || durationMs < 50 || durationMs > 10_000) {
			throw new Error("Swipe duration must be between 50 and 10000 milliseconds.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, [
			"shell",
			"input",
			"swipe",
			coordinate(x1),
			coordinate(y1),
			coordinate(x2),
			coordinate(y2),
			String(durationMs),
		]);
		this.triggerStreamBurst();
	}

	async keyevent(key: AndroidKeyEvent): Promise<void> {
		if (!Object.hasOwn(KEYEVENT_CODES, key)) {
			throw new Error(`Unsupported Android key event: ${String(key)}`);
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, [
			"shell",
			"input",
			"keyevent",
			String(KEYEVENT_CODES[key]),
		]);
		this.triggerStreamBurst();
	}

	async setPerformanceMode(mode: AndroidPerformanceMode): Promise<AndroidEmulatorStatus> {
		this.performanceMode = mode;
		if (this.active && !this.active.exited) {
			this.active.performanceMode = mode;
		}
		await this.setPreferences({ performanceMode: mode });
		this.lastFrameHash = undefined;
		this.triggerStreamBurst(4_000);
		const next = await this.status();
		androidStatusPublisher?.(next);
		return next;
	}

	startStream(mode?: AndroidPerformanceMode): void {
		if (mode) {
			this.performanceMode = mode;
			if (this.active && !this.active.exited) {
				this.active.performanceMode = mode;
			}
		}
		this.streamSubscribers += 1;
		this.lastFrameHash = undefined;
		this.triggerStreamBurst(3_000);
		this.ensureStreamLoop();
	}

	stopStream(): void {
		this.streamSubscribers = Math.max(0, this.streamSubscribers - 1);
		if (this.streamSubscribers === 0) {
			this.stopStreamLoop();
		}
	}

	private triggerStreamBurst(durationMs = 3_000): void {
		if (this.streamSubscribers <= 0) return;
		this.burstUntil = Math.max(this.burstUntil, Date.now() + durationMs);
		const wake = this.streamWake;
		this.streamWake = undefined;
		wake?.();
	}

	private stopStreamLoop(): void {
		this.burstUntil = 0;
		const wake = this.streamWake;
		this.streamWake = undefined;
		wake?.();
	}

	private ensureStreamLoop(): void {
		if (this.streamLoopPromise || this.streamSubscribers <= 0) return;
		const loop = (async () => {
			while (this.streamSubscribers > 0) {
				const active = this.active;
				if (!active || active.exited || active.state !== "running" || !this.toolchain.adb) {
					await this.sleepOrWake(500);
					continue;
				}
				try {
					const result = await runBounded(
						[...this.toolchain.adb, "-s", active.serial, "exec-out", "screencap", "-p"],
						{
							timeoutMs: 8_000,
							stdout: "bytes",
							maxOutputBytes: MAX_SCREENSHOT_BYTES,
						},
					);
					if (result.ok && !result.truncated && result.out.length > 24 && androidFramePublisher) {
						const hash = hashBytesFnv1a64(result.out);
						if (hash !== this.lastFrameHash) {
							this.lastFrameHash = hash;
							const { width, height } = checkPng(result.out);
							androidFramePublisher({
								data: Buffer.from(result.out).toString("base64"),
								mimeType: "image/png",
								width,
								height,
							});
						}
					}
				} catch {
					// Transient capture failures are ignored while the emulator boots or settles.
				}
				if (this.streamSubscribers <= 0) break;
				const mode = active.performanceMode ?? this.performanceMode;
				const burst = Date.now() < this.burstUntil;
				const delayMs =
					mode === "performance"
						? burst
							? 16
							: 90
						: mode === "balanced"
							? burst
								? 65
								: 220
							: burst
								? 180
								: 600;
				await this.sleepOrWake(delayMs);
			}
		})().finally(() => {
			if (this.streamLoopPromise === loop) {
				this.streamLoopPromise = undefined;
			}
		});
		this.streamLoopPromise = loop;
	}

	private sleepOrWake(ms: number): Promise<void> {
		return new Promise((resolveSleep) => {
			const timer = setTimeout(() => {
				if (this.streamWake === wake) this.streamWake = undefined;
				resolveSleep();
			}, ms);
			timer.unref();
			const wake = () => {
				clearTimeout(timer);
				if (this.streamWake === wake) this.streamWake = undefined;
				resolveSleep();
			};
			this.streamWake = wake;
		});
	}

	async installApk(workspaceRoot: string, workspacePath: string): Promise<void> {
		if (this.apkInstallInProgress) {
			throw new Error("An APK installation is already in progress.");
		}
		this.apkInstallInProgress = true;
		try {
			const active = await this.requireRunning();
			const snapshot = await createApkSnapshot(workspaceRoot, workspacePath);
			try {
				this.touch(active);
				const result = await runBounded(
					[...this.requireAdb(), "-s", active.serial, "install", "-r", snapshot.path],
					{ timeoutMs: 120_000, maxOutputBytes: 16 * 1024 },
				);
				if (!result.ok || result.truncated) {
					throw new Error(
						"Android rejected the APK. Check its compatibility and installation state.",
					);
				}
				this.triggerStreamBurst();
			} finally {
				await rm(snapshot.directory, { recursive: true, force: true });
			}
		} finally {
			this.apkInstallInProgress = false;
		}
	}

	async logs(lines?: number): Promise<AndroidEmulatorLogs> {
		const active = await this.requireRunning();
		this.touch(active);
		const result = await runBounded(
			[
				...this.requireAdb(),
				"-s",
				active.serial,
				"logcat",
				"-d",
				"-t",
				String(boundedLines(lines)),
			],
			{ timeoutMs: 10_000, maxOutputBytes: MAX_LOG_BYTES },
		);
		if (!result.ok && !result.truncated) {
			throw new Error("Could not read Android emulator logs.");
		}
		return { text: result.out, truncated: result.truncated === true };
	}

	async startLogcatStream(): Promise<void> {
		this.logcatSubscribers += 1;
		await this.ensureLogcatProcess();
	}

	stopLogcatStream(): void {
		this.logcatSubscribers = Math.max(0, this.logcatSubscribers - 1);
		if (this.logcatSubscribers === 0) {
			this.stopLogcatProcess();
		}
	}

	async clearLogcat(): Promise<void> {
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, ["logcat", "-c"]);
		this.pendingLogLines = [];
		androidLogPublisher?.({ lines: [], reset: true });
	}

	async reversePort(devicePort: number, hostPort: number): Promise<void> {
		if (
			!Number.isInteger(devicePort) ||
			devicePort < 1 ||
			devicePort > 65535 ||
			!Number.isInteger(hostPort) ||
			hostPort < 1 ||
			hostPort > 65535
		) {
			throw new Error("Ports must be whole numbers between 1 and 65535.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, ["reverse", `tcp:${devicePort}`, `tcp:${hostPort}`]);
	}

	async uiHierarchy(): Promise<{ xml: string; truncated: boolean }> {
		const active = await this.requireRunning();
		this.touch(active);
		const adb = this.requireAdb();
		let result = await runBounded(
			[...adb, "-s", active.serial, "exec-out", "uiautomator", "dump", "/dev/tty"],
			{ timeoutMs: 12_000, maxOutputBytes: 256 * 1024 },
		);
		let xml = extractHierarchyXml(result.out);
		if (!xml) {
			result = await runBounded(
				[
					...adb,
					"-s",
					active.serial,
					"shell",
					"uiautomator dump /data/local/tmp/thinkrail_ui.xml >/dev/null 2>&1 && cat /data/local/tmp/thinkrail_ui.xml; rm -f /data/local/tmp/thinkrail_ui.xml",
				],
				{ timeoutMs: 12_000, maxOutputBytes: 256 * 1024 },
			);
			xml = extractHierarchyXml(result.out);
		}
		if (!xml && !result.ok) {
			throw new Error("Could not capture the Android UI hierarchy.");
		}
		return {
			xml: xml || result.out.trim(),
			truncated: result.truncated === true,
		};
	}

	async currentActivity(): Promise<{
		packageName: string | null;
		activity: string | null;
		raw: string;
	}> {
		const active = await this.requireRunning();
		this.touch(active);
		const adb = this.requireAdb();
		const result = await runBounded(
			[...adb, "-s", active.serial, "shell", "dumpsys", "activity", "activities"],
			{ timeoutMs: 8000, maxOutputBytes: 128 * 1024 },
		);
		const focusLine =
			result.out
				.split(/\r?\n/)
				.find((line) => /mResumedActivity|topResumedActivity|mCurrentFocus/.test(line))
				?.trim() ?? "";
		const match = focusLine.match(/([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)\/([a-zA-Z0-9_.$]+)/);
		return {
			packageName: match?.[1] ?? null,
			activity: match?.[2] ?? null,
			raw: focusLine,
		};
	}

	async launchApp(packageName: string, activity?: string): Promise<{ launched: string }> {
		const trimmedPkg = packageName.trim();
		if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(trimmedPkg)) {
			throw new Error("Invalid Android package name.");
		}
		const trimmedActivity = activity?.trim();
		if (trimmedActivity && !/^[a-zA-Z0-9_.$]+$/.test(trimmedActivity)) {
			throw new Error("Invalid Android activity name.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		if (trimmedActivity) {
			const component = `${trimmedPkg}/${trimmedActivity}`;
			await this.runDeviceAction(active.serial, ["shell", "am", "start", "-n", component]);
			return { launched: component };
		}
		await this.runDeviceAction(active.serial, [
			"shell",
			"monkey",
			"-p",
			trimmedPkg,
			"-c",
			"android.intent.category.LAUNCHER",
			"1",
		]);
		return { launched: trimmedPkg };
	}

	async stopApp(packageName: string): Promise<{ stopped: string }> {
		const trimmedPkg = packageName.trim();
		if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(trimmedPkg)) {
			throw new Error("Invalid Android package name.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, ["shell", "am", "force-stop", trimmedPkg]);
		return { stopped: trimmedPkg };
	}

	async clearAppData(packageName: string): Promise<{ cleared: string }> {
		const trimmedPkg = packageName.trim();
		if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(trimmedPkg)) {
			throw new Error("Invalid Android package name.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, ["shell", "pm", "clear", trimmedPkg]);
		return { cleared: trimmedPkg };
	}

	async uninstallApp(packageName: string): Promise<{ uninstalled: string }> {
		const trimmedPkg = packageName.trim();
		if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(trimmedPkg)) {
			throw new Error("Invalid Android package name.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, ["uninstall", trimmedPkg]);
		return { uninstalled: trimmedPkg };
	}

	async openUrl(url: string): Promise<{ opened: string }> {
		const trimmed = url.trim();
		if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
			throw new Error("Invalid URL or deep link scheme.");
		}
		const active = await this.requireRunning();
		this.touch(active);
		await this.runDeviceAction(active.serial, [
			"shell",
			"am",
			"start",
			"-a",
			"android.intent.action.VIEW",
			"-d",
			trimmed,
		]);
		return { opened: trimmed };
	}

	async listPackages(thirdPartyOnly = true): Promise<{ packages: string[]; truncated: boolean }> {
		const active = await this.requireRunning();
		this.touch(active);
		const args = ["shell", "pm", "list", "packages", ...(thirdPartyOnly ? ["-3"] : [])];
		const result = await runBounded([...this.requireAdb(), "-s", active.serial, ...args], {
			timeoutMs: 8000,
			maxOutputBytes: 64 * 1024,
		});
		if (!result.ok && !result.truncated) {
			throw new Error("Could not list installed Android packages.");
		}
		const all = result.out
			.split(/\r?\n/)
			.map((line) => line.replace(/^package:/, "").trim())
			.filter(Boolean)
			.sort();
		const MAX_PACKAGES = 200;
		return {
			packages: all.slice(0, MAX_PACKAGES),
			truncated: result.truncated === true || all.length > MAX_PACKAGES,
		};
	}

	private stopLogcatProcess(): void {
		if (this.logcatFlushTimer) {
			clearTimeout(this.logcatFlushTimer);
			this.logcatFlushTimer = undefined;
		}
		this.pendingLogLines = [];
		const proc = this.logcatProcess;
		this.logcatProcess = undefined;
		if (proc) {
			try {
				proc.kill("SIGTERM");
			} catch {}
		}
	}

	private flushPendingLogs(): void {
		if (this.logcatFlushTimer) {
			clearTimeout(this.logcatFlushTimer);
			this.logcatFlushTimer = undefined;
		}
		if (this.pendingLogLines.length === 0) return;
		const lines = this.pendingLogLines.splice(0, 200);
		androidLogPublisher?.({ lines });
	}

	private async ensureLogcatProcess(): Promise<void> {
		if (this.logcatSubscribers <= 0 || this.logcatProcess) return;
		const active = this.active;
		if (!active || active.exited || active.state !== "running" || !this.toolchain.adb) {
			return;
		}
		const proc = Bun.spawn(
			[...this.toolchain.adb, "-s", active.serial, "logcat", "-v", "time", "-T", "150"],
			{
				stdin: "ignore",
				stdout: "pipe",
				stderr: "ignore",
				windowsHide: true,
			},
		);
		this.logcatProcess = proc;
		if (proc.stdout && typeof proc.stdout !== "number") {
			const reader = proc.stdout.getReader();
			const decoder = new TextDecoder();
			let remainder = "";
			void (async () => {
				try {
					while (this.logcatProcess === proc && this.logcatSubscribers > 0) {
						const { done, value } = await reader.read();
						if (done) break;
						const chunk = remainder + decoder.decode(value, { stream: true });
						const lines = chunk.split(/\r?\n/);
						remainder = lines.pop() ?? "";
						for (const line of lines) {
							if (line.trim().length > 0) {
								this.pendingLogLines.push(line);
							}
						}
						if (this.pendingLogLines.length >= 60) {
							this.flushPendingLogs();
						} else if (this.pendingLogLines.length > 0 && !this.logcatFlushTimer) {
							this.logcatFlushTimer = setTimeout(() => this.flushPendingLogs(), 60);
							this.logcatFlushTimer.unref();
						}
					}
				} catch {
					// Stream closed on logcat stop or emulator exit.
				} finally {
					reader.releaseLock();
					this.flushPendingLogs();
				}
			})();
		}
		void proc.exited.then(() => {
			if (this.logcatProcess === proc) {
				this.logcatProcess = undefined;
			}
		});
	}

	private toolchainIssue(): AndroidEmulatorStatus["issue"] {
		if (!this.toolchain.adb && !this.toolchain.emulator && !this.toolchain.sdkRoot) {
			return "sdk-not-found";
		}
		if (!this.toolchain.adb) return "adb-not-found";
		if (!this.toolchain.emulator) return "emulator-not-found";
		return undefined;
	}

	private requireAvailable(): void {
		if (this.toolchainIssue()) {
			throw new Error(
				"Android SDK tools are unavailable. Install/configure the local Android SDK.",
			);
		}
	}

	private requireAdb(): string[] {
		const adb = this.toolchain.adb;
		if (!adb) throw new Error("Android ADB is unavailable.");
		return adb;
	}

	private requireEmulator(): string[] {
		const emulator = this.toolchain.emulator;
		if (!emulator) throw new Error("The Android emulator executable is unavailable.");
		return emulator;
	}

	private async requireRunning(): Promise<ActiveEmulator> {
		this.requireAvailable();
		const active = this.active;
		if (!active || active.exited || active.state === "stopping") {
			throw new Error("Start an Android emulator in ThinkRail before using device controls.");
		}
		const status = await this.status();
		if (status.state !== "running") {
			throw new Error("The Android emulator is still starting. Try again when it is ready.");
		}
		return active;
	}

	private async runDeviceAction(serial: string, args: string[]): Promise<void> {
		const result = await runBounded([...this.requireAdb(), "-s", serial, ...args], {
			timeoutMs: 10_000,
			maxOutputBytes: 16 * 1024,
		});
		if (!result.ok || result.truncated) {
			throw new Error("The Android emulator did not accept that device action.");
		}
	}

	private async adbText(
		serial: string,
		args: string[],
		timeoutMs = 5000,
		maxOutputBytes = 16 * 1024,
	): Promise<string | null> {
		if (!this.toolchain.adb || !EMULATOR_SERIAL.test(serial)) return null;
		const result = await runBounded([...this.toolchain.adb, "-s", serial, ...args], {
			timeoutMs,
			maxOutputBytes,
		});
		return result.ok && !result.truncated ? result.out.trim() : null;
	}

	private touch(active: ActiveEmulator): void {
		const now = Date.now();
		active.lastActivityAt = now;
		this.scheduleIdleStop(active);
		if (now - this.lastTouchEmitAt >= 2000) {
			this.lastTouchEmitAt = now;
			this.emitStatus();
		}
	}

	private scheduleIdleStop(active: ActiveEmulator): void {
		this.clearIdleTimer();
		this.idleTimer = setTimeout(() => {
			if (this.active === active && !active.exited) void this.stop().catch(() => {});
		}, this.idleTtlMs);
		this.idleTimer.unref();
	}

	private clearIdleTimer(): void {
		if (this.idleTimer) clearTimeout(this.idleTimer);
		this.idleTimer = undefined;
	}

	private async waitForExit(
		child: ReturnType<typeof Bun.spawn>,
		timeoutMs: number,
	): Promise<boolean> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([
				child.exited.then(() => true),
				new Promise<boolean>((resolvePromise) => {
					timer = setTimeout(() => resolvePromise(false), timeoutMs);
					timer.unref();
				}),
			]);
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
}

let sharedManager: AndroidEmulatorManager | undefined;

export function getAndroidEmulatorManager(): AndroidEmulatorManager {
	sharedManager ??= new AndroidEmulatorManager();
	return sharedManager;
}

export async function stopAndroidEmulatorManager(): Promise<void> {
	const manager = sharedManager;
	sharedManager = undefined;
	if (manager) await manager.dispose();
}
