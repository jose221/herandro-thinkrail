import type {
	DebugBreakpoint,
	DebugOutputEntry,
	DebugScope,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";

export interface DebugEvaluateResult {
	result: string;
	type?: string;
	variablesReference: number;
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
