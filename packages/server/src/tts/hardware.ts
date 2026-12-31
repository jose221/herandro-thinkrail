import { arch, freemem, platform, totalmem } from "node:os";
import type { TtsModelSpec } from "./catalog";

export interface HostHardwareInfo {
	platform: NodeJS.Platform;
	arch: string;
	totalRamGb: number;
	freeRamGb: number;
	appleSilicon: boolean;
	hasNvidiaGpu: boolean;
	summary: string;
}

export type TtsCompatibility = "optimal" | "ok" | "warning";

export interface TtsCompatibilityReport {
	level: TtsCompatibility;
	reason: string;
}

function detectNvidiaGpu(): boolean {
	if (platform() === "darwin") return false;
	try {
		const res = Bun.spawnSync(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], {
			stdout: "pipe",
			stderr: "ignore",
			timeout: 1500,
		});
		return res.exitCode === 0 && res.stdout.toString().trim().length > 0;
	} catch {
		return false;
	}
}

let cachedHardware: HostHardwareInfo | null = null;

export function detectTtsHardware(): HostHardwareInfo {
	if (cachedHardware) return cachedHardware;
	const os = platform();
	const cpuArch = arch();
	const totalRamGb = Math.round((totalmem() / 1024 ** 3) * 10) / 10;
	const freeRamGb = Math.round((freemem() / 1024 ** 3) * 10) / 10;
	const appleSilicon = os === "darwin" && cpuArch === "arm64";
	const hasNvidiaGpu = detectNvidiaGpu();
	const accel = appleSilicon ? "Apple Silicon" : hasNvidiaGpu ? "NVIDIA GPU" : "CPU only";
	cachedHardware = {
		platform: os,
		arch: cpuArch,
		totalRamGb,
		freeRamGb,
		appleSilicon,
		hasNvidiaGpu,
		summary: `${os} ${cpuArch} · ${accel} · ${totalRamGb} GB RAM`,
	};
	return cachedHardware;
}

export function evaluateTtsCompatibility(
	model: TtsModelSpec,
	hw: HostHardwareInfo,
): TtsCompatibilityReport {
	if (hw.totalRamGb < model.minRamGb) {
		return {
			level: "warning",
			reason: `Low RAM: needs ${model.minRamGb} GB+ (${hw.totalRamGb} GB detected)`,
		};
	}
	if (model.prefersGpu && !hw.appleSilicon && !hw.hasNvidiaGpu) {
		return {
			level: "warning",
			reason: `CPU-only host: slow for ${model.name} (GPU or Apple Silicon recommended)`,
		};
	}
	if (
		hw.totalRamGb >= model.recommendedRamGb &&
		(!model.prefersGpu || hw.appleSilicon || hw.hasNvidiaGpu)
	) {
		return {
			level: "optimal",
			reason: hw.appleSilicon ? "Optimal on Apple Silicon" : "Good fit for this hardware",
		};
	}
	return {
		level: "ok",
		reason: `Meets minimum (${model.minRamGb} GB min · ${model.recommendedRamGb} GB rec)`,
	};
}
