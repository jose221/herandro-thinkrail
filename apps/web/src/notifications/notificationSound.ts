export type NotificationSoundKind = "needs-input" | "completed" | "failed" | "test";

interface ToneStep {
	frequency: number;
	offset: number;
	duration: number;
	gain: number;
}

const SOUND_PATTERNS: Record<NotificationSoundKind, readonly ToneStep[]> = {
	"needs-input": [
		{ frequency: 659.25, offset: 0, duration: 0.14, gain: 0.08 },
		{ frequency: 783.99, offset: 0.11, duration: 0.22, gain: 0.08 },
	],
	completed: [
		{ frequency: 523.25, offset: 0, duration: 0.13, gain: 0.07 },
		{ frequency: 659.25, offset: 0.09, duration: 0.13, gain: 0.07 },
		{ frequency: 783.99, offset: 0.18, duration: 0.24, gain: 0.06 },
	],
	failed: [
		{ frequency: 440, offset: 0, duration: 0.16, gain: 0.08 },
		{ frequency: 349.23, offset: 0.14, duration: 0.26, gain: 0.08 },
	],
	test: [
		{ frequency: 659.25, offset: 0, duration: 0.12, gain: 0.08 },
		{ frequency: 880, offset: 0.1, duration: 0.2, gain: 0.08 },
	],
};

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
	if (typeof window === "undefined") return null;
	const candidate =
		window.AudioContext ??
		(window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
	return typeof candidate === "function" ? candidate : null;
}

let sharedContext: AudioContext | null = null;

function ensureAudioContext(): AudioContext | null {
	const Ctor = getAudioContextCtor();
	if (!Ctor) return null;
	try {
		if (!sharedContext || sharedContext.state === "closed") {
			sharedContext = new Ctor();
		}
		if (sharedContext.state === "suspended") {
			void sharedContext.resume().catch(() => undefined);
		}
		return sharedContext;
	} catch {
		return null;
	}
}

export function playNotificationSound(kind: NotificationSoundKind): void {
	const context = ensureAudioContext();
	if (!context) return;
	const steps = SOUND_PATTERNS[kind];
	const now = context.currentTime;
	try {
		for (const step of steps) {
			const oscillator = context.createOscillator();
			const gain = context.createGain();
			oscillator.type = "sine";
			oscillator.frequency.setValueAtTime(step.frequency, now + step.offset);
			gain.gain.setValueAtTime(0.0001, now + step.offset);
			gain.gain.exponentialRampToValueAtTime(step.gain, now + step.offset + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + step.offset + step.duration);
			oscillator.connect(gain);
			gain.connect(context.destination);
			oscillator.start(now + step.offset);
			oscillator.stop(now + step.offset + step.duration + 0.02);
		}
	} catch {
		// Blocked autoplay or unavailable audio output — ignore cleanly.
	}
}
