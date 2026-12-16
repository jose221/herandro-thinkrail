import type {
	DebugBreakpoint,
	DebugEnvironmentInfo,
	DebugOutputEntry,
	DebugScope,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";

export type { DebugEnvironmentInfo };

export interface DebugEvaluateResult {
	result: string;
	type?: string;
	variablesReference: number;
}

export interface DebugProcess {
	write(data: Uint8Array | string): void;
	end(): void;
	stdout: ReadableStream<Uint8Array>;
	stderr: ReadableStream<Uint8Array>;
	exited: Promise<number>;
	kill(): void;
}

export type DebugProcessSpawn = (
	cmd: string[],
	options: { cwd: string; env: NodeJS.ProcessEnv },
) => Promise<DebugProcess>;

/** A running sandbox environment the debug adapter or inspector can execute in. */
export interface DebugSandboxContext {
	container: string;
	ingressPort: number;
	spawn: DebugProcessSpawn;
	/** Map a container inspector URL to the host ingress URL. */
	inspectorUrl: (url: string) => string;
	/** Expose a container TCP port on host loopback for DAP adapters that listen on TCP. */
	tcpBridge?: (port: number) => Promise<{ host: string; port: number; close: () => Promise<void> }>;
}

export interface DebugDriverCallbacks {
	onRunning(): void;
	onPaused(frame: DebugStackFrame | undefined, reason: string): void;
	onOutput(category: DebugOutputEntry["category"], text: string): void;
	onBreakpointsUpdated(breakpoints: DebugBreakpoint[]): void;
	onTerminated(error?: string): void;
}

export interface DebugDriver {
	start(breakpoints: readonly DebugBreakpoint[]): Promise<void>;
	setBreakpoints(breakpoints: readonly DebugBreakpoint[]): Promise<DebugBreakpoint[]>;
	continue(): Promise<void>;
	pause(): Promise<void>;
	stepOver(): Promise<void>;
	stepInto(): Promise<void>;
	stepOut(): Promise<void>;
	stackTrace(): Promise<DebugStackFrame[]>;
	scopes(frameId: number): Promise<DebugScope[]>;
	variables(variablesReference: number): Promise<DebugVariable[]>;
	evaluate(
		expression: string,
		frameId?: number,
		context?: "watch" | "repl" | "hover",
	): Promise<DebugEvaluateResult>;
	stop(): Promise<void>;
}
