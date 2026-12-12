import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
	DebugBreakpoint,
	DebugConfiguration,
	DebugScope,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";
import { workspaceRelativePath } from "../fs";
import type {
	DebugDriver,
	DebugDriverCallbacks,
	DebugEvaluateResult,
	DebugProcess,
	DebugSandboxContext,
} from "./types";

interface CdpMessage {
	id?: number;
	method?: string;
	params?: Record<string, unknown>;
	result?: Record<string, unknown>;
	error?: { message?: string };
}

interface CdpCallFrame {
	callFrameId: string;
	functionName?: string;
	location?: { scriptId?: string; lineNumber?: number; columnNumber?: number };
	url?: string;
	scopeChain?: Array<{
		type?: string;
		name?: string;
		object?: { objectId?: string; className?: string; description?: string };
	}>;
}

interface CdpRemoteObject {
	type?: string;
	subtype?: string;
	className?: string;
	value?: unknown;
	unserializableValue?: string;
	description?: string;
	objectId?: string;
}

function formatRemoteObject(obj: CdpRemoteObject | undefined): { value: string; type?: string } {
	if (!obj) return { value: "undefined", type: "undefined" };
	if (obj.unserializableValue !== undefined) {
		return { value: obj.unserializableValue, ...(obj.type ? { type: obj.type } : {}) };
	}
	if (obj.type === "undefined") return { value: "undefined", type: "undefined" };
	if (obj.subtype === "null") return { value: "null", type: "null" };
	if (obj.type === "string") return { value: JSON.stringify(obj.value ?? ""), type: "string" };
	if (obj.type === "number" || obj.type === "boolean") {
		return { value: String(obj.value), type: obj.type };
	}
	const label = obj.description ?? obj.className ?? obj.type ?? "object";
	return { value: label, type: obj.className ?? obj.type ?? "object" };
}

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripFileScheme(url: string): string {
	if (url.startsWith("file://")) {
		try {
			return decodeURIComponent(new URL(url).pathname);
		} catch {
			return url.slice("file://".length);
		}
	}
	return url;
}

export class InspectorDebugDriver implements DebugDriver {
	private proc: DebugProcess | null = null;
	private ws: WebSocket | null = null;
	private nextId = 1;
	private readonly pending = new Map<
		number,
		{ resolve: (result: Record<string, unknown>) => void; reject: (err: Error) => void }
	>();
	private readonly scripts = new Map<string, string>();
	private readonly activeBreakpointIds = new Map<string, string>();
	private pausedFrames: CdpCallFrame[] = [];
	private readonly objectRefById = new Map<number, string>();
	private nextObjectRef = 1;
	private stopped = false;
	private initialBreakHandled = false;

	private readonly worktreeRoot: string;
	private readonly config: DebugConfiguration;
	private readonly callbacks: DebugDriverCallbacks;
	private readonly sandbox: DebugSandboxContext | undefined;

	constructor(
		worktreeRoot: string,
		config: DebugConfiguration,
		callbacks: DebugDriverCallbacks,
		sandbox?: DebugSandboxContext,
	) {
		this.worktreeRoot = worktreeRoot;
		this.config = config;
		this.callbacks = callbacks;
		this.sandbox = sandbox;
	}

	private send(
		method: string,
		params: Record<string, unknown> = {},
	): Promise<Record<string, unknown>> {
		const ws = this.ws;
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			return Promise.reject(new Error("Debugger inspector is not connected"));
		}
		const id = this.nextId++;
		return new Promise((resolveReq, rejectReq) => {
			this.pending.set(id, { resolve: resolveReq, reject: rejectReq });
			ws.send(JSON.stringify({ id, method, params }));
		});
	}

	private registerObjectRef(objectId: string | undefined): number {
		if (!objectId) return 0;
		const ref = this.nextObjectRef++;
		this.objectRefById.set(ref, objectId);
		return ref;
	}

	private toStackFrame(frame: CdpCallFrame, index: number): DebugStackFrame {
		const scriptUrl =
			(frame.location?.scriptId ? this.scripts.get(frame.location.scriptId) : undefined) ??
			frame.url ??
			"";
		const rawPath = scriptUrl ? stripFileScheme(scriptUrl) : undefined;
		const relPath = rawPath
			? (workspaceRelativePath(this.worktreeRoot, rawPath) ?? rawPath)
			: undefined;
		return {
			id: index,
			name: frame.functionName || "<anonymous>",
			...(relPath ? { path: relPath } : {}),
			line: (frame.location?.lineNumber ?? 0) + 1,
			column: (frame.location?.columnNumber ?? 0) + 1,
		};
	}

	private handleCdpMessage(msg: CdpMessage): void {
		if (typeof msg.id === "number") {
			const entry = this.pending.get(msg.id);
			if (!entry) return;
			this.pending.delete(msg.id);
			if (msg.error) entry.reject(new Error(msg.error.message ?? "Inspector error"));
			else entry.resolve(msg.result ?? {});
			return;
		}
		const params = msg.params ?? {};
		switch (msg.method) {
			case "Debugger.scriptParsed": {
				const scriptId = typeof params.scriptId === "string" ? params.scriptId : "";
				const url = typeof params.url === "string" ? params.url : "";
				if (scriptId && url) this.scripts.set(scriptId, url);
				break;
			}
			case "Debugger.paused": {
				const rawFrames = Array.isArray(params.callFrames)
					? (params.callFrames as CdpCallFrame[])
					: [];
				const reason = typeof params.reason === "string" ? params.reason : "breakpoint";
				const hitBps = Array.isArray(params.hitBreakpoints) ? params.hitBreakpoints : [];
				if (!this.initialBreakHandled && !this.config.stopOnEntry && hitBps.length === 0) {
					this.initialBreakHandled = true;
					void this.send("Debugger.resume").catch(() => {});
					return;
				}
				this.initialBreakHandled = true;
				this.pausedFrames = rawFrames;
				this.objectRefById.clear();
				this.nextObjectRef = 1;
				const topFrame = rawFrames[0] ? this.toStackFrame(rawFrames[0], 0) : undefined;
				this.callbacks.onPaused(topFrame, reason);
				break;
			}
			case "Debugger.resumed":
				this.pausedFrames = [];
				this.callbacks.onRunning();
				break;
			case "Runtime.consoleAPICalled": {
				const args = Array.isArray(params.args) ? (params.args as CdpRemoteObject[]) : [];
				const text = `${args.map((arg) => formatRemoteObject(arg).value).join(" ")}\n`;
				const type = typeof params.type === "string" ? params.type : "log";
				this.callbacks.onOutput(type === "error" ? "stderr" : "console", text);
				break;
			}
		}
	}

	private buildSpawnCommand(): { cmd: string[]; cwd: string; isBun: boolean } {
		const cwd = this.config.cwd
			? isAbsolute(this.config.cwd)
				? this.config.cwd
				: resolve(this.worktreeRoot, this.config.cwd)
			: this.worktreeRoot;
		const program = this.config.program
			? isAbsolute(this.config.program)
				? this.config.program
				: resolve(cwd, this.config.program)
			: undefined;
		if (!program) {
			throw new Error("Debug configuration requires a 'program' file path.");
		}
		const preferBun = this.config.type === "bun" || this.config.type === "typescript";
		const bunBin = this.sandbox ? "bun" : Bun.which("bun", { PATH: process.env.PATH ?? "" });
		const nodeBin = this.sandbox ? "node" : Bun.which("node", { PATH: process.env.PATH ?? "" });
		const inspect = this.sandbox ? "--inspect-brk=0.0.0.0:9229" : "--inspect-brk=127.0.0.1:0";
		const args = this.config.args ?? [];
		if (preferBun && bunBin) {
			return {
				cmd:
					this.config.autoReason === "test"
						? [bunBin, inspect, "test", program, ...args]
						: [bunBin, inspect, program, ...args],
				cwd,
				isBun: true,
			};
		}
		if (!nodeBin) {
			throw new Error("Neither node nor bun was found on PATH.");
		}
		return {
			cmd: [nodeBin, inspect, program, ...args],
			cwd,
			isBun: false,
		};
	}

	async start(breakpoints: readonly DebugBreakpoint[]): Promise<void> {
		const attachUrl = `ws://${this.config.host ?? "127.0.0.1"}:${this.config.port ?? 9229}`;
		const wsUrl =
			this.config.request === "attach"
				? (this.sandbox?.inspectorUrl(attachUrl) ?? attachUrl)
				: await this.spawnAndDiscoverWsUrl();

		await new Promise<void>((resolveWs, rejectWs) => {
			const socket = new WebSocket(wsUrl);
			this.ws = socket;
			const timer = setTimeout(() => {
				rejectWs(new Error("Timed out connecting to debugger inspector"));
			}, 10_000);
			socket.addEventListener("open", () => {
				clearTimeout(timer);
				resolveWs();
			});
			socket.addEventListener("error", () => {
				clearTimeout(timer);
				rejectWs(new Error("Failed to connect to debugger inspector WebSocket"));
			});
			socket.addEventListener("message", (event) => {
				try {
					const text = typeof event.data === "string" ? event.data : String(event.data);
					this.handleCdpMessage(JSON.parse(text) as CdpMessage);
				} catch {
					// Ignore malformed inspector message.
				}
			});
			socket.addEventListener("close", () => {
				for (const [, p] of this.pending) p.reject(new Error("Debugger inspector disconnected"));
				this.pending.clear();
				if (!this.stopped) {
					this.stopped = true;
					this.callbacks.onTerminated();
				}
			});
		});

		await this.send("Debugger.enable").catch(() => {});
		await this.send("Runtime.enable").catch(() => {});
		await this.setBreakpoints(breakpoints);
		try {
			await this.send("Inspector.initialized");
		} catch {
			// Node V8 Inspector does not implement Inspector.initialized.
		}
		try {
			await this.send("Runtime.runIfWaitingForDebugger");
		} catch {
			// Bun inspector resumes via Debugger.resume when ready.
		}
		if (!this.config.stopOnEntry && this.pausedFrames.length === 0) {
			this.callbacks.onRunning();
		}
	}

	private async spawnAndDiscoverWsUrl(): Promise<string> {
		const { cmd, cwd } = this.buildSpawnCommand();
		let proc: DebugProcess;
		if (this.sandbox) {
			proc = await this.sandbox.spawn(cmd, {
				cwd,
				env: { ...process.env, ...(this.config.env ?? {}) },
			});
		} else {
			const local = Bun.spawn(cmd, {
				cwd,
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				env: { ...process.env, ...(this.config.env ?? {}) },
			});
			proc = {
				write: (data) => local.stdin.write(data),
				end: () => local.stdin.end(),
				stdout: local.stdout as ReadableStream<Uint8Array>,
				stderr: local.stderr as ReadableStream<Uint8Array>,
				exited: local.exited,
				kill: () => local.kill(),
			};
		}
		this.proc = proc;

		void this.pumpStream(proc.stdout, "stdout");

		const wsUrl = await new Promise<string>((resolveUrl, rejectUrl) => {
			let settled = false;
			let stderrAcc = "";
			const timer = setTimeout(() => {
				if (!settled) {
					settled = true;
					rejectUrl(new Error(`Timed out waiting for inspector URL.\n${stderrAcc.trim()}`));
				}
			}, 10_000);

			{
				const reader = proc.stderr.getReader();
				const decoder = new TextDecoder();
				void (async () => {
					try {
						while (true) {
							const { done, value } = await reader.read();
							if (done) break;
							const text = decoder.decode(value, { stream: true });
							if (text) {
								stderrAcc += text;
								if (!settled) {
									const match = /ws:\/\/(?:127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+\/[^\s\r\n]+/.exec(
										stderrAcc,
									);
									if (match?.[0]) {
										settled = true;
										clearTimeout(timer);
										resolveUrl(this.sandbox?.inspectorUrl(match[0]) ?? match[0]);
										continue;
									}
								}
								if (!text.includes("Debugger listening on") && !text.includes("For help, see:")) {
									this.callbacks.onOutput("stderr", text);
								}
							}
						}
					} catch {
						// Stream closed.
					} finally {
						reader.releaseLock();
					}
				})();
			}

			void proc.exited.then((code) => {
				if (!settled) {
					settled = true;
					clearTimeout(timer);
					rejectUrl(new Error(`Process exited early (code ${code}).\n${stderrAcc.trim()}`));
				}
				if (!this.stopped) {
					this.stopped = true;
					this.callbacks.onTerminated(code === 0 ? undefined : `Process exited with code ${code}`);
				}
			});
		});

		return wsUrl;
	}

	private async pumpStream(
		stream: ReadableStream<Uint8Array>,
		category: "stdout" | "stderr",
	): Promise<void> {
		const reader = stream.getReader();
		const decoder = new TextDecoder();
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				const text = decoder.decode(value, { stream: true });
				if (text) this.callbacks.onOutput(category, text);
			}
		} catch {
			// Stream closed.
		} finally {
			reader.releaseLock();
		}
	}

	async setBreakpoints(breakpoints: readonly DebugBreakpoint[]): Promise<DebugBreakpoint[]> {
		for (const [, bpId] of this.activeBreakpointIds) {
			await this.send("Debugger.removeBreakpoint", { breakpointId: bpId }).catch(() => {});
		}
		this.activeBreakpointIds.clear();

		const updated: DebugBreakpoint[] = [];
		for (const bp of breakpoints) {
			if (!bp.enabled) {
				updated.push({ ...bp, verified: false });
				continue;
			}
			const absPath = isAbsolute(bp.path) ? bp.path : resolve(this.worktreeRoot, bp.path);
			const fileUrl = pathToFileURL(absPath).href;
			const urlRegex = `(${escapeRegex(absPath)}|${escapeRegex(fileUrl)})$`;
			try {
				const res = await this.send("Debugger.setBreakpointByUrl", {
					lineNumber: Math.max(0, bp.line - 1),
					urlRegex,
					...(bp.condition ? { condition: bp.condition } : {}),
				});
				const bpId = typeof res.breakpointId === "string" ? res.breakpointId : "";
				if (bpId) this.activeBreakpointIds.set(bp.id, bpId);
				const locations = Array.isArray(res.locations)
					? (res.locations as Array<{ lineNumber?: number }>)
					: [];
				const resolvedLine =
					typeof locations[0]?.lineNumber === "number" ? locations[0].lineNumber + 1 : bp.line;
				updated.push({ ...bp, line: resolvedLine, verified: true });
			} catch {
				updated.push({ ...bp, verified: false });
			}
		}
		this.callbacks.onBreakpointsUpdated(updated);
		return updated;
	}

	async continue(): Promise<void> {
		await this.send("Debugger.resume");
	}

	async pause(): Promise<void> {
		await this.send("Debugger.pause");
	}

	async stepOver(): Promise<void> {
		await this.send("Debugger.stepOver");
	}

	async stepInto(): Promise<void> {
		await this.send("Debugger.stepInto");
	}

	async stepOut(): Promise<void> {
		await this.send("Debugger.stepOut");
	}

	async stackTrace(): Promise<DebugStackFrame[]> {
		return this.pausedFrames.map((frame, index) => this.toStackFrame(frame, index));
	}

	async scopes(frameId: number): Promise<DebugScope[]> {
		const frame = this.pausedFrames[frameId];
		if (!frame?.scopeChain) return [];
		return frame.scopeChain.map((scope) => {
			const type = scope.type ?? "scope";
			const label = scope.name ? `${type} (${scope.name})` : type;
			return {
				name: label.charAt(0).toUpperCase() + label.slice(1),
				variablesReference: this.registerObjectRef(scope.object?.objectId),
				expensive: type === "global",
			};
		});
	}

	async variables(variablesReference: number): Promise<DebugVariable[]> {
		const objectId = this.objectRefById.get(variablesReference);
		if (!objectId) return [];
		const res = await this.send("Runtime.getProperties", {
			objectId,
			ownProperties: true,
			generatePreview: true,
		});
		const items = Array.isArray(res.result)
			? (res.result as Array<{ name?: string; value?: CdpRemoteObject }>)
			: [];
		return items
			.filter((item) => typeof item.name === "string" && item.name !== "__proto__")
			.slice(0, 120)
			.map((item) => {
				const formatted = formatRemoteObject(item.value);
				const childRef =
					item.value?.type === "object" && item.value.subtype !== "null"
						? this.registerObjectRef(item.value.objectId)
						: 0;
				return {
					name: item.name ?? "",
					value: formatted.value,
					...(formatted.type ? { type: formatted.type } : {}),
					variablesReference: childRef,
				};
			});
	}

	async evaluate(expression: string, frameId?: number): Promise<DebugEvaluateResult> {
		const frame = frameId !== undefined ? this.pausedFrames[frameId] : this.pausedFrames[0];
		const res = frame
			? await this.send("Debugger.evaluateOnCallFrame", {
					callFrameId: frame.callFrameId,
					expression,
					generatePreview: true,
					returnByValue: false,
				})
			: await this.send("Runtime.evaluate", {
					expression,
					generatePreview: true,
					returnByValue: false,
				});
		const exception = res.exceptionDetails as
			| { text?: string; exception?: CdpRemoteObject }
			| undefined;
		if (exception) {
			const errText = exception.exception?.description ?? exception.text ?? "Evaluation error";
			return { result: errText, type: "error", variablesReference: 0 };
		}
		const remote = res.result as CdpRemoteObject | undefined;
		const formatted = formatRemoteObject(remote);
		const ref =
			remote?.type === "object" && remote.subtype !== "null"
				? this.registerObjectRef(remote.objectId)
				: 0;
		return {
			result: formatted.value,
			...(formatted.type ? { type: formatted.type } : {}),
			variablesReference: ref,
		};
	}

	async stop(): Promise<void> {
		this.stopped = true;
		try {
			this.ws?.close();
		} catch {}
		this.ws = null;
		try {
			this.proc?.kill();
		} catch {}
		this.proc = null;
	}
}
