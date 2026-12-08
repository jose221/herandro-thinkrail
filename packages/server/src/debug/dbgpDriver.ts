import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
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
import type { DebugDriver, DebugDriverCallbacks, DebugEvaluateResult } from "./types";

interface PendingDbgpRequest {
	resolve: (xml: string) => void;
	reject: (error: Error) => void;
}

interface VariableRefTarget {
	depth: number;
	contextId: number;
	fullname?: string;
}

export class DbgpMessageParser {
	private buffer: Buffer = Buffer.alloc(0);

	feed(chunk: Uint8Array): string[] {
		this.buffer = Buffer.concat([this.buffer, Buffer.from(chunk)]);
		const messages: string[] = [];
		while (true) {
			const nullIdx = this.buffer.indexOf(0);
			if (nullIdx < 0) break;
			const lengthStr = this.buffer.subarray(0, nullIdx).toString("ascii").trim();
			const payloadLen = Number.parseInt(lengthStr, 10);
			if (!Number.isFinite(payloadLen) || payloadLen < 0) {
				this.buffer = this.buffer.subarray(nullIdx + 1);
				continue;
			}
			const start = nullIdx + 1;
			const end = start + payloadLen;
			// DBGp frames terminate the XML payload with a trailing NUL byte.
			if (this.buffer.byteLength < end + 1) break;
			const xml = this.buffer.subarray(start, end).toString("utf8");
			this.buffer = this.buffer.subarray(end + 1);
			messages.push(xml);
		}
		return messages;
	}
}

export function decodeXmlEntities(text: string): string {
	return text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&amp;", "&");
}

export function parseXmlAttributes(attrText: string): Record<string, string> {
	const attrs: Record<string, string> = {};
	const regex = /([a-zA-Z0-9_:-]+)="([^"]*)"/g;
	for (const match of attrText.matchAll(regex)) {
		const key = match[1];
		const value = match[2];
		if (key !== undefined && value !== undefined) {
			attrs[key] = decodeXmlEntities(value);
		}
	}
	return attrs;
}

function stripFileScheme(uri: string): string {
	if (uri.startsWith("file://")) {
		try {
			return decodeURIComponent(new URL(uri).pathname);
		} catch {
			return uri.slice("file://".length);
		}
	}
	return uri;
}

function decodeDbgpBody(rawBody: string, encoding: string | undefined): string {
	const trimmed = rawBody.trim();
	const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
	const inner = cdata ? (cdata[1] ?? "") : decodeXmlEntities(trimmed);
	if (encoding === "base64") {
		try {
			return Buffer.from(inner.replace(/\s+/g, ""), "base64").toString("utf8");
		} catch {
			return inner;
		}
	}
	return inner;
}

export function parseDbgpStackFrames(xml: string, worktreeRoot: string): DebugStackFrame[] {
	const frames: DebugStackFrame[] = [];
	const regex = /<stack\s+([^>]+?)\/?>(?:<\/stack>)?/g;
	for (const match of xml.matchAll(regex)) {
		const attrs = parseXmlAttributes(match[1] ?? "");
		const level = Number.parseInt(attrs.level ?? String(frames.length), 10);
		const line = Number.parseInt(attrs.lineno ?? "1", 10);
		const rawPath = attrs.filename ? stripFileScheme(attrs.filename) : undefined;
		const relPath = rawPath ? (workspaceRelativePath(worktreeRoot, rawPath) ?? rawPath) : undefined;
		frames.push({
			id: Number.isFinite(level) ? level : frames.length,
			name: attrs.where || attrs.type || "<main>",
			...(relPath ? { path: relPath } : {}),
			line: Number.isFinite(line) && line > 0 ? line : 1,
			column: 1,
		});
	}
	return frames;
}

export function parseDbgpProperties(
	xml: string,
	registerRef: (fullname: string) => number,
): DebugVariable[] {
	const vars: DebugVariable[] = [];
	const propRegex = /<property\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/property>)/g;
	for (const match of xml.matchAll(propRegex)) {
		const attrs = parseXmlAttributes(match[1] ?? "");
		const body = match[2] ?? "";
		const name = attrs.name ?? attrs.fullname ?? "";
		if (!name) continue;
		const type = attrs.type ?? "mixed";
		const hasChildren = attrs.children === "1";
		const fullname = attrs.fullname ?? name;
		let value = "";
		if (type === "null") {
			value = "null";
		} else if (type === "uninitialized") {
			value = "<uninitialized>";
		} else if (hasChildren) {
			const count = attrs.numchildren ?? "";
			const cls = attrs.classname ?? type;
			value = count ? `${cls} (${count})` : cls;
		} else {
			const decoded = decodeDbgpBody(body, attrs.encoding);
			value = type === "string" ? JSON.stringify(decoded) : decoded || type;
		}
		vars.push({
			name,
			value,
			type,
			variablesReference: hasChildren ? registerRef(fullname) : 0,
		});
	}
	return vars;
}

export class DbgpDebugDriver implements DebugDriver {
	private server: Server | null = null;
	private socket: Socket | null = null;
	private proc: ReturnType<typeof Bun.spawn> | null = null;
	private readonly parser = new DbgpMessageParser();
	private readonly pending = new Map<number, PendingDbgpRequest>();
	private readonly activeBreakpointIds = new Map<string, string>();
	private readonly variableRefs = new Map<number, VariableRefTarget>();
	private nextTxId = 1;
	private nextVarRef = 1;
	private stopped = false;
	private currentBreakpoints: DebugBreakpoint[] = [];
	private initResolve: (() => void) | null = null;

	private readonly worktreeRoot: string;
	private readonly config: DebugConfiguration;
	private readonly callbacks: DebugDriverCallbacks;

	constructor(worktreeRoot: string, config: DebugConfiguration, callbacks: DebugDriverCallbacks) {
		this.worktreeRoot = worktreeRoot;
		this.config = config;
		this.callbacks = callbacks;
	}

	private registerVariableRef(target: VariableRefTarget): number {
		const id = this.nextVarRef++;
		this.variableRefs.set(id, target);
		return id;
	}

	private sendCommand(command: string, args = "", data?: string): Promise<string> {
		const sock = this.socket;
		if (!sock || sock.destroyed) {
			return Promise.reject(new Error("PHP Xdebug session is not connected."));
		}
		const txId = this.nextTxId++;
		const parts = [command, `-i ${txId}`];
		if (args.trim()) parts.push(args.trim());
		if (data !== undefined) {
			parts.push(`-- ${Buffer.from(data, "utf8").toString("base64")}`);
		}
		const wire = `${parts.join(" ")}\0`;
		return new Promise((resolveReq, rejectReq) => {
			this.pending.set(txId, { resolve: resolveReq, reject: rejectReq });
			sock.write(wire);
		});
	}

	private handleXmlMessage(xml: string): void {
		if (xml.includes("<init ")) {
			this.initResolve?.();
			this.initResolve = null;
			void this.onSessionInitialized();
			return;
		}
		const respMatch = /<response\s+([^>]+)>/.exec(xml);
		if (!respMatch) return;
		const attrs = parseXmlAttributes(respMatch[1] ?? "");
		const txId = Number.parseInt(attrs.transaction_id ?? "", 10);
		if (Number.isFinite(txId)) {
			const entry = this.pending.get(txId);
			if (entry) {
				this.pending.delete(txId);
				const errorMatch = /<error\s+[^>]*>[\s\S]*?<message>([\s\S]*?)<\/message>/.exec(xml);
				if (errorMatch) {
					entry.reject(new Error(decodeXmlEntities(errorMatch[1] ?? "Xdebug DBGp error")));
				} else {
					entry.resolve(xml);
				}
			}
		}

		const command = attrs.command;
		const status = attrs.status;
		if (
			command === "run" ||
			command === "step_over" ||
			command === "step_into" ||
			command === "step_out"
		) {
			if (status === "break") {
				this.variableRefs.clear();
				this.nextVarRef = 1;
				const reason = attrs.reason === "ok" ? "breakpoint" : (attrs.reason ?? "breakpoint");
				void this.stackTrace()
					.then((frames) => this.callbacks.onPaused(frames[0], reason))
					.catch(() => this.callbacks.onPaused(undefined, reason));
			} else if (status === "stopping" || status === "stopped") {
				if (this.config.request === "attach") {
					this.callbacks.onOutput(
						"system",
						"Xdebug request completed. Waiting for next request...\n",
					);
					this.callbacks.onRunning();
				} else if (!this.stopped) {
					this.stopped = true;
					this.callbacks.onTerminated();
				}
			}
		}
	}

	private async onSessionInitialized(): Promise<void> {
		try {
			await this.setBreakpoints(this.currentBreakpoints);
			if (this.config.stopOnEntry) {
				const frames = await this.stackTrace();
				this.callbacks.onPaused(frames[0], "entry");
				return;
			}
			this.callbacks.onRunning();
			void this.sendCommand("run").catch(() => {});
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			this.callbacks.onOutput("stderr", `Xdebug initialization failed: ${msg}\n`);
		}
	}

	private attachSocket(sock: Socket): void {
		if (this.socket && !this.socket.destroyed) {
			this.socket.destroy();
		}
		this.socket = sock;
		this.activeBreakpointIds.clear();
		sock.on("data", (chunk: Buffer) => {
			for (const xml of this.parser.feed(chunk)) {
				this.handleXmlMessage(xml);
			}
		});
		sock.on("close", () => {
			for (const [, p] of this.pending) {
				p.reject(new Error("Xdebug connection closed"));
			}
			this.pending.clear();
			if (this.socket === sock) this.socket = null;
		});
	}

	async start(breakpoints: readonly DebugBreakpoint[]): Promise<void> {
		this.currentBreakpoints = [...breakpoints];
		const host = this.config.host ?? "127.0.0.1";
		const requestedPort = this.config.port ?? (this.config.request === "attach" ? 9003 : 0);

		const actualPort = await new Promise<number>((resolvePort, rejectPort) => {
			const srv = createServer((sock) => this.attachSocket(sock));
			this.server = srv;
			srv.once("error", rejectPort);
			srv.listen(requestedPort, host, () => {
				const addr = srv.address() as AddressInfo | null;
				resolvePort(addr?.port ?? requestedPort);
			});
		});

		if (this.config.request === "attach") {
			this.callbacks.onOutput(
				"system",
				`Listening for PHP Xdebug (DBGp) connections on ${host}:${actualPort}...\n`,
			);
			this.callbacks.onRunning();
			return;
		}

		const phpBin = Bun.which("php", { PATH: process.env.PATH ?? "" });
		if (!phpBin) {
			throw new Error("php not found on PATH. Install PHP with the Xdebug extension.");
		}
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
			throw new Error(
				"PHP debug configuration requires a 'program' file path (or use attach mode).",
			);
		}

		const initPromise = new Promise<void>((resolveInit, rejectInit) => {
			const timer = setTimeout(() => {
				this.initResolve = null;
				rejectInit(
					new Error(
						"Timed out waiting for PHP Xdebug connection. Ensure Xdebug 3 is installed (pecl install xdebug) or use Run mode.",
					),
				);
			}, 10_000);
			this.initResolve = () => {
				clearTimeout(timer);
				resolveInit();
			};
		});

		const cmd = [
			phpBin,
			"-dxdebug.mode=debug",
			"-dxdebug.start_with_request=yes",
			`-dxdebug.client_host=${host}`,
			`-dxdebug.client_port=${actualPort}`,
			program,
			...(this.config.args ?? []),
		];
		const proc = Bun.spawn(cmd, {
			cwd,
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, ...(this.config.env ?? {}) },
		});
		this.proc = proc;

		if (proc.stdout && typeof proc.stdout !== "number") void this.pumpStream(proc.stdout, "stdout");
		if (proc.stderr && typeof proc.stderr !== "number") void this.pumpStream(proc.stderr, "stderr");

		void proc.exited.then((code) => {
			if (!this.stopped) {
				this.stopped = true;
				this.callbacks.onTerminated(code === 0 ? undefined : `PHP exited with code ${code}`);
			}
		});

		await initPromise;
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
			// Stream closed on process exit.
		} finally {
			reader.releaseLock();
		}
	}

	async setBreakpoints(breakpoints: readonly DebugBreakpoint[]): Promise<DebugBreakpoint[]> {
		this.currentBreakpoints = [...breakpoints];
		if (!this.socket || this.socket.destroyed) {
			return [...breakpoints];
		}

		for (const [, dbgpId] of this.activeBreakpointIds) {
			await this.sendCommand("breakpoint_remove", `-d ${dbgpId}`).catch(() => {});
		}
		this.activeBreakpointIds.clear();

		const updated: DebugBreakpoint[] = [];
		for (const bp of breakpoints) {
			if (!bp.enabled) {
				updated.push({ ...bp, verified: false });
				continue;
			}
			const absPath = isAbsolute(bp.path) ? bp.path : resolve(this.worktreeRoot, bp.path);
			const fileUri = pathToFileURL(absPath).href;
			try {
				const xml = await this.sendCommand(
					"breakpoint_set",
					bp.condition
						? `-t conditional -f ${fileUri} -n ${bp.line}`
						: `-t line -f ${fileUri} -n ${bp.line}`,
					bp.condition,
				);
				const match = /<response\s+([^>]+)>/.exec(xml);
				const attrs = parseXmlAttributes(match?.[1] ?? "");
				if (attrs.id) this.activeBreakpointIds.set(bp.id, attrs.id);
				updated.push({ ...bp, verified: Boolean(attrs.id) });
			} catch {
				updated.push({ ...bp, verified: false });
			}
		}
		this.callbacks.onBreakpointsUpdated(updated);
		return updated;
	}

	async continue(): Promise<void> {
		this.callbacks.onRunning();
		void this.sendCommand("run").catch(() => {});
	}

	async pause(): Promise<void> {
		await this.sendCommand("break");
	}

	async stepOver(): Promise<void> {
		this.callbacks.onRunning();
		void this.sendCommand("step_over").catch(() => {});
	}

	async stepInto(): Promise<void> {
		this.callbacks.onRunning();
		void this.sendCommand("step_into").catch(() => {});
	}

	async stepOut(): Promise<void> {
		this.callbacks.onRunning();
		void this.sendCommand("step_out").catch(() => {});
	}

	async stackTrace(): Promise<DebugStackFrame[]> {
		const xml = await this.sendCommand("stack_get");
		return parseDbgpStackFrames(xml, this.worktreeRoot);
	}

	async scopes(frameId: number): Promise<DebugScope[]> {
		const xml = await this.sendCommand("context_names", `-d ${frameId}`);
		const scopes: DebugScope[] = [];
		const regex = /<context\s+([^>]+?)\/?>(?:<\/context>)?/g;
		for (const match of xml.matchAll(regex)) {
			const attrs = parseXmlAttributes(match[1] ?? "");
			const contextId = Number.parseInt(attrs.id ?? "0", 10);
			const name = attrs.name ?? `Context ${contextId}`;
			scopes.push({
				name,
				variablesReference: this.registerVariableRef({
					depth: frameId,
					contextId: Number.isFinite(contextId) ? contextId : 0,
				}),
				expensive: contextId > 0,
			});
		}
		return scopes;
	}

	async variables(variablesReference: number): Promise<DebugVariable[]> {
		const target = this.variableRefs.get(variablesReference);
		if (!target) return [];
		const xml = target.fullname
			? await this.sendCommand(
					"property_get",
					`-d ${target.depth} -c ${target.contextId} -n ${target.fullname}`,
				)
			: await this.sendCommand("context_get", `-d ${target.depth} -c ${target.contextId}`);
		return parseDbgpProperties(xml, (fullname) =>
			this.registerVariableRef({
				depth: target.depth,
				contextId: target.contextId,
				fullname,
			}),
		);
	}

	async evaluate(expression: string, frameId = 0): Promise<DebugEvaluateResult> {
		const xml = await this.sendCommand("eval", `-d ${frameId}`, expression);
		const vars = parseDbgpProperties(xml, (fullname) =>
			this.registerVariableRef({ depth: frameId, contextId: 0, fullname }),
		);
		const first = vars[0];
		if (first) {
			return {
				result: first.value,
				...(first.type ? { type: first.type } : {}),
				variablesReference: first.variablesReference,
			};
		}
		const match = /<property\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/property>)/.exec(xml);
		if (match) {
			const attrs = parseXmlAttributes(match[1] ?? "");
			const decoded = decodeDbgpBody(match[2] ?? "", attrs.encoding);
			return {
				result: decoded || (attrs.type ?? "null"),
				...(attrs.type ? { type: attrs.type } : {}),
				variablesReference: 0,
			};
		}
		return { result: "null", type: "null", variablesReference: 0 };
	}

	async stop(): Promise<void> {
		this.stopped = true;
		if (this.socket && !this.socket.destroyed) {
			try {
				await Promise.race([
					this.sendCommand(this.config.request === "attach" ? "detach" : "stop"),
					new Promise((r) => setTimeout(r, 500)),
				]);
			} catch {
				// Ignore shutdown error.
			}
			try {
				this.socket.destroy();
			} catch {}
			this.socket = null;
		}
		if (this.server) {
			try {
				this.server.close();
			} catch {}
			this.server = null;
		}
		if (this.proc) {
			try {
				this.proc.kill();
			} catch {}
			this.proc = null;
		}
	}
}
