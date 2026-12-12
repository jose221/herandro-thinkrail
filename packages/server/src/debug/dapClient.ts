import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type {
	DebugBreakpoint,
	DebugConfiguration,
	DebugScope,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";
import { workspaceRelativePath } from "../fs";
import { findDotnetProjectFiles, resolveWorkspacePython } from "./configs";
import type {
	DebugDriver,
	DebugDriverCallbacks,
	DebugEvaluateResult,
	DebugProcess,
	DebugSandboxContext,
} from "./types";

interface DapMessage {
	seq: number;
	type: "request" | "response" | "event";
	command?: string;
	event?: string;
	request_seq?: number;
	success?: boolean;
	message?: string;
	arguments?: Record<string, unknown>;
	body?: Record<string, unknown>;
}

interface PendingRequest {
	resolve: (body: Record<string, unknown>) => void;
	reject: (error: Error) => void;
}

export function encodeDapMessage(payload: Record<string, unknown>): Buffer {
	const json = Buffer.from(JSON.stringify(payload), "utf8");
	const header = Buffer.from(`Content-Length: ${json.byteLength}\r\n\r\n`, "utf8");
	return Buffer.concat([header, json]);
}

export class DapMessageParser {
	private buffer: Buffer = Buffer.alloc(0);

	feed(chunk: Uint8Array): DapMessage[] {
		this.buffer = Buffer.concat([this.buffer, Buffer.from(chunk)]);
		const messages: DapMessage[] = [];
		while (true) {
			const headerEnd = this.buffer.indexOf("\r\n\r\n");
			if (headerEnd < 0) break;
			const headerText = this.buffer.subarray(0, headerEnd).toString("utf8");
			const match = /Content-Length:\s*(\d+)/i.exec(headerText);
			if (!match) {
				this.buffer = this.buffer.subarray(headerEnd + 4);
				continue;
			}
			const contentLength = Number.parseInt(match[1] ?? "0", 10);
			const totalLength = headerEnd + 4 + contentLength;
			if (this.buffer.byteLength < totalLength) break;
			const bodyText = this.buffer.subarray(headerEnd + 4, totalLength).toString("utf8");
			this.buffer = this.buffer.subarray(totalLength);
			try {
				messages.push(JSON.parse(bodyText) as DapMessage);
			} catch {
				// Skip malformed DAP frame.
			}
		}
		return messages;
	}
}

function binaryFor(sandbox: DebugSandboxContext | undefined, name: string): string | null {
	if (sandbox) return name;
	return Bun.which(name, { PATH: process.env.PATH ?? "" });
}

async function runBuildStep(
	cmd: string[],
	cwd: string,
	callbacks: DebugDriverCallbacks,
	sandbox: DebugSandboxContext | undefined,
): Promise<void> {
	callbacks.onOutput("system", `$ ${cmd.join(" ")}\n`);
	let stdoutText: string;
	let stderrText: string;
	let exitCode: number;
	if (sandbox) {
		const buildProc = await sandbox.spawn(cmd, { cwd, env: process.env });
		[stdoutText, stderrText, exitCode] = await Promise.all([
			new Response(buildProc.stdout).text(),
			new Response(buildProc.stderr).text(),
			buildProc.exited,
		]);
	} else {
		const buildProc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
		[stdoutText, stderrText, exitCode] = await Promise.all([
			buildProc.stdout && typeof buildProc.stdout !== "number"
				? new Response(buildProc.stdout).text()
				: Promise.resolve(""),
			buildProc.stderr && typeof buildProc.stderr !== "number"
				? new Response(buildProc.stderr).text()
				: Promise.resolve(""),
			buildProc.exited,
		]);
	}
	if (stdoutText) callbacks.onOutput("stdout", stdoutText);
	if (stderrText) callbacks.onOutput("stderr", stderrText);
	if (exitCode !== 0) {
		throw new Error(`Build failed (exit code ${exitCode}): ${cmd.join(" ")}`);
	}
}

function findNearestDotnetProject(startPath: string, worktreeRoot: string): string | null {
	let current = extname(startPath) ? dirname(startPath) : startPath;
	const rootResolved = resolve(worktreeRoot);
	while (current.startsWith(rootResolved)) {
		try {
			const match = readdirSync(current).find((entry) => {
				const ext = extname(entry).toLowerCase();
				return ext === ".csproj" || ext === ".fsproj";
			});
			if (match) return join(current, match);
		} catch {
			break;
		}
		const parent = dirname(current);
		if (parent === current) break;
		current = parent;
	}
	const fallback = findDotnetProjectFiles(worktreeRoot)[0];
	return fallback ? resolve(worktreeRoot, fallback) : null;
}

function resolveBuiltDotnetDll(projectPath: string): string | null {
	const projectDir = dirname(projectPath);
	let assemblyName = basename(projectPath, extname(projectPath));
	try {
		const xml = readFileSync(projectPath, "utf8");
		const match = /<AssemblyName>\s*([^<\s]+)\s*<\/AssemblyName>/i.exec(xml);
		if (match?.[1]) assemblyName = match[1];
	} catch {}
	const debugDir = join(projectDir, "bin", "Debug");
	if (!existsSync(debugDir)) return null;
	try {
		const tfms = readdirSync(debugDir, { withFileTypes: true })
			.filter((d) => d.isDirectory())
			.map((d) => d.name)
			.sort()
			.reverse();
		for (const tfm of tfms) {
			const candidate = join(debugDir, tfm, `${assemblyName}.dll`);
			if (existsSync(candidate)) return candidate;
		}
	} catch {}
	return null;
}

async function prepareDotnetProgram(
	program: string | undefined,
	cwd: string,
	worktreeRoot: string,
	callbacks: DebugDriverCallbacks,
	sandbox: DebugSandboxContext | undefined,
): Promise<{ dllPath: string; cwd: string }> {
	if (program && extname(program).toLowerCase() === ".dll") {
		return { dllPath: program, cwd };
	}
	const projPath =
		program &&
		(extname(program).toLowerCase() === ".csproj" || extname(program).toLowerCase() === ".fsproj")
			? program
			: findNearestDotnetProject(program ?? cwd, worktreeRoot);
	if (!projPath) {
		throw new Error("Could not find a .csproj / .fsproj file or compiled .dll for .NET debugging.");
	}
	const dotnet = binaryFor(sandbox, "dotnet");
	if (!dotnet) {
		throw new Error("dotnet SDK not found on PATH. Install from https://dot.net");
	}
	const projDir = dirname(projPath);
	await runBuildStep(
		[dotnet, "build", projPath, "-c", "Debug", "--nologo"],
		projDir,
		callbacks,
		sandbox,
	);
	const dllPath = resolveBuiltDotnetDll(projPath);
	if (!dllPath) {
		throw new Error(`Built ${projPath} but could not locate bin/Debug/*/*.dll.`);
	}
	return { dllPath, cwd: projDir };
}

async function prepareRustProgram(
	program: string | undefined,
	cwd: string,
	worktreeRoot: string,
	callbacks: DebugDriverCallbacks,
	sandbox: DebugSandboxContext | undefined,
): Promise<string | undefined> {
	if (program && extname(program).toLowerCase() !== ".rs" && existsSync(program)) {
		return program;
	}
	const cargoToml = join(cwd, "Cargo.toml");
	const rootCargo = existsSync(cargoToml) ? cargoToml : join(worktreeRoot, "Cargo.toml");
	if (!existsSync(rootCargo)) return program;
	const cargoDir = dirname(rootCargo);
	const cargoText = readFileSync(rootCargo, "utf8");
	const crateName =
		/\[package\][\s\S]*?name\s*=\s*"([^"]+)"/.exec(cargoText)?.[1] ?? basename(cargoDir);
	const binName = process.platform === "win32" ? `${crateName}.exe` : crateName;
	const candidate = join(cargoDir, "target", "debug", binName);
	if (!existsSync(candidate)) {
		const cargo = binaryFor(sandbox, "cargo");
		if (cargo) {
			await runBuildStep([cargo, "build"], cargoDir, callbacks, sandbox);
		}
	}
	return existsSync(candidate) ? candidate : program;
}

async function adapterSpawnSpec(
	config: DebugConfiguration,
	worktreeRoot: string,
	callbacks: DebugDriverCallbacks,
	sandbox: DebugSandboxContext | undefined,
): Promise<{ cmd: string[]; tcpPort?: number; launchArgs: Record<string, unknown> }> {
	const cwd = config.cwd
		? isAbsolute(config.cwd)
			? config.cwd
			: resolve(worktreeRoot, config.cwd)
		: worktreeRoot;
	const program = config.program
		? isAbsolute(config.program)
			? config.program
			: resolve(cwd, config.program)
		: undefined;
	const commonArgs: Record<string, unknown> = {
		cwd,
		...(program ? { program } : {}),
		...(config.args ? { args: config.args } : {}),
		...(config.env ? { env: config.env } : {}),
		...(config.stopOnEntry ? { stopOnEntry: true } : {}),
	};

	if (config.adapterCommand) {
		return {
			cmd: [config.adapterCommand, ...(config.adapterArgs ?? [])],
			launchArgs: commonArgs,
		};
	}

	switch (config.type) {
		case "dotnet": {
			const netcoredbg = binaryFor(sandbox, "netcoredbg");
			if (!netcoredbg) {
				throw new Error(
					"netcoredbg not found on PATH. Install Samsung netcoredbg (https://github.com/Samsung/netcoredbg/releases) for .NET Core breakpoints & stepping, or use Run mode.",
				);
			}
			const prepared = await prepareDotnetProgram(program, cwd, worktreeRoot, callbacks, sandbox);
			return {
				cmd: [netcoredbg, "--interpreter=vscode"],
				launchArgs: {
					...commonArgs,
					cwd: prepared.cwd,
					program: prepared.dllPath,
					stopAtEntry: Boolean(config.stopOnEntry),
				},
			};
		}
		case "go": {
			const dlv = binaryFor(sandbox, "dlv");
			if (!dlv)
				throw new Error(
					"Delve (dlv) not found on PATH. Install with: go install github.com/go-delve/delve/cmd/dlv@latest",
				);
			const dlvMode =
				config.request === "attach" ? "local" : config.autoReason === "test" ? "test" : "debug";
			return {
				cmd: [dlv, "dap"],
				launchArgs: {
					...commonArgs,
					mode: dlvMode,
					program: program ?? cwd,
				},
			};
		}
		case "python": {
			const hostPy = resolveWorkspacePython(worktreeRoot);
			const py = sandbox && hostPy && !hostPy.startsWith(worktreeRoot) ? "python3" : hostPy;
			if (!py) throw new Error("python3 not found in workspace virtualenv or PATH.");
			if (config.autoReason === "test" && program) {
				const { program: _omit, ...restArgs } = commonArgs;
				return {
					cmd: [py, "-m", "debugpy.adapter"],
					launchArgs: {
						...restArgs,
						module: "pytest",
						args: [program, ...(config.args ?? [])],
						console: "internalConsole",
						justMyCode: true,
					},
				};
			}
			return {
				cmd: [py, "-m", "debugpy.adapter"],
				launchArgs: {
					...commonArgs,
					console: "internalConsole",
					justMyCode: true,
				},
			};
		}
		case "rust": {
			const lldb =
				binaryFor(sandbox, "lldb-dap") ??
				binaryFor(sandbox, "lldb-vscode") ??
				binaryFor(sandbox, "codelldb");
			if (!lldb) {
				throw new Error(
					"lldb-dap / codelldb not found on PATH. Install Xcode Command Line Tools or CodeLLDB.",
				);
			}
			const builtProgram = await prepareRustProgram(program, cwd, worktreeRoot, callbacks, sandbox);
			return {
				cmd: [lldb],
				launchArgs: {
					...commonArgs,
					...(builtProgram ? { program: builtProgram } : {}),
				},
			};
		}
		case "ruby": {
			const rdbg = binaryFor(sandbox, "rdbg");
			if (!rdbg) {
				throw new Error(
					"rdbg not found on PATH. Install with: gem install debug (or use Run mode).",
				);
			}
			return {
				cmd: [
					rdbg,
					"--open=vscode",
					"--command",
					"--",
					...(program ? [program] : []),
					...(config.args ?? []),
				],
				launchArgs: {
					...commonArgs,
					script: program,
				},
			};
		}
		case "java": {
			throw new Error(
				"Java stepping debug requires a DAP adapterCommand (e.g. java-debug-adapter) in .thinkrail/debug.json. Run mode works directly via JDK/Gradle/Maven.",
			);
		}
		case "lldb": {
			const lldb =
				binaryFor(sandbox, "lldb-dap") ??
				binaryFor(sandbox, "lldb-vscode") ??
				binaryFor(sandbox, "codelldb");
			if (!lldb) {
				throw new Error(
					"lldb-dap / codelldb not found on PATH. Install Xcode Command Line Tools or CodeLLDB.",
				);
			}
			return {
				cmd: [lldb],
				launchArgs: commonArgs,
			};
		}
		default:
			throw new Error(
				`No DAP adapter configured for "${config.type}". Specify adapterCommand in .thinkrail/debug.json.`,
			);
	}
}

export class DapDebugDriver implements DebugDriver {
	private readonly parser = new DapMessageParser();
	private readonly pending = new Map<number, PendingRequest>();
	private seq = 1;
	private proc: DebugProcess | null = null;
	private socket: Socket | null = null;
	private tcpBridge: { host: string; port: number; close: () => Promise<void> } | null = null;
	private activeThreadId = 1;
	private stopped = false;
	private breakpointsByFile = new Map<string, DebugBreakpoint[]>();

	private readonly worktreeRoot: string;
	private readonly config: DebugConfiguration;
	private readonly callbacks: DebugDriverCallbacks;
	private readonly sandbox: DebugSandboxContext | undefined;
	private readonly customSpawn?:
		| (() => {
				cmd: string[];
				launchArgs: Record<string, unknown>;
				tcpPort?: number;
		  })
		| undefined;

	constructor(
		worktreeRoot: string,
		config: DebugConfiguration,
		callbacks: DebugDriverCallbacks,
		customSpawn?: () => {
			cmd: string[];
			launchArgs: Record<string, unknown>;
			tcpPort?: number;
		},
		sandbox?: DebugSandboxContext,
	) {
		this.worktreeRoot = worktreeRoot;
		this.config = config;
		this.callbacks = callbacks;
		this.customSpawn = customSpawn;
		this.sandbox = sandbox;
	}

	private writeRaw(payload: Record<string, unknown>): void {
		const encoded = encodeDapMessage(payload);
		if (this.socket) {
			this.socket.write(encoded);
			return;
		}
		this.proc?.write(encoded);
	}

	private sendRequest(
		command: string,
		args: Record<string, unknown> = {},
	): Promise<Record<string, unknown>> {
		const seq = this.seq++;
		return new Promise((resolveReq, rejectReq) => {
			this.pending.set(seq, { resolve: resolveReq, reject: rejectReq });
			this.writeRaw({ seq, type: "request", command, arguments: args });
		});
	}

	private handleMessage(msg: DapMessage): void {
		if (msg.type === "response" && msg.request_seq !== undefined) {
			const entry = this.pending.get(msg.request_seq);
			if (!entry) return;
			this.pending.delete(msg.request_seq);
			if (msg.success) entry.resolve(msg.body ?? {});
			else entry.reject(new Error(msg.message ?? `DAP request ${msg.command ?? ""} failed`));
			return;
		}

		if (msg.type === "event") {
			const body = msg.body ?? {};
			switch (msg.event) {
				case "stopped": {
					if (typeof body.threadId === "number") this.activeThreadId = body.threadId;
					const reason = typeof body.reason === "string" ? body.reason : "breakpoint";
					void this.stackTrace()
						.then((frames) => this.callbacks.onPaused(frames[0], reason))
						.catch(() => this.callbacks.onPaused(undefined, reason));
					break;
				}
				case "continued":
					this.callbacks.onRunning();
					break;
				case "output": {
					const text = typeof body.output === "string" ? body.output : "";
					if (!text) break;
					const rawCat = typeof body.category === "string" ? body.category : "console";
					const category =
						rawCat === "stdout" || rawCat === "stderr" || rawCat === "console" ? rawCat : "console";
					this.callbacks.onOutput(category, text);
					break;
				}
				case "terminated":
				case "exited":
					if (!this.stopped) {
						this.stopped = true;
						this.callbacks.onTerminated();
					}
					break;
			}
		}
	}

	async start(breakpoints: readonly DebugBreakpoint[]): Promise<void> {
		const spec = this.customSpawn
			? this.customSpawn()
			: await adapterSpawnSpec(this.config, this.worktreeRoot, this.callbacks, this.sandbox);
		let tcp = spec.tcpPort ? { host: "127.0.0.1", port: spec.tcpPort } : null;
		if (this.sandbox && spec.tcpPort) {
			if (!this.sandbox.tcpBridge) {
				throw new Error("TCP debug adapters are not supported inside the sandbox yet.");
			}
			this.tcpBridge = await this.sandbox.tcpBridge(spec.tcpPort);
			tcp = { host: this.tcpBridge.host, port: this.tcpBridge.port };
		}
		if (this.sandbox) {
			this.proc = await this.sandbox.spawn(spec.cmd, {
				cwd: this.worktreeRoot,
				env: { ...process.env, ...(this.config.env ?? {}) },
			});
		} else {
			const proc = Bun.spawn(spec.cmd, {
				cwd: this.worktreeRoot,
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				env: { ...process.env, ...(this.config.env ?? {}) },
			});
			this.proc = {
				write: (data) => proc.stdin.write(data),
				end: () => proc.stdin.end(),
				stdout: proc.stdout as ReadableStream<Uint8Array>,
				stderr: proc.stderr as ReadableStream<Uint8Array>,
				exited: proc.exited,
				kill: () => proc.kill(),
			};
		}

		void this.readStream(this.proc.stderr, (chunk) => {
			const text = new TextDecoder().decode(chunk);
			if (text) this.callbacks.onOutput("stderr", text);
		});

		if (tcp) {
			await new Promise<void>((resolveConn, rejectConn) => {
				const sock = createConnection({ host: tcp.host, port: tcp.port }, () => {
					this.socket = sock;
					resolveConn();
				});
				sock.on("data", (chunk: Buffer) => {
					for (const msg of this.parser.feed(chunk)) this.handleMessage(msg);
				});
				sock.on("error", rejectConn);
			});
		} else {
			void this.readStream(this.proc.stdout, (chunk) => {
				for (const msg of this.parser.feed(chunk)) this.handleMessage(msg);
			});
		}

		void this.proc.exited.then((code) => {
			for (const [, pending] of this.pending) {
				pending.reject(new Error(`Debug adapter exited (code ${code})`));
			}
			this.pending.clear();
			if (!this.stopped) {
				this.stopped = true;
				this.callbacks.onTerminated(code === 0 ? undefined : `Adapter exited with code ${code}`);
			}
		});

		await this.sendRequest("initialize", {
			clientID: "thinkrail",
			clientName: "ThinkRail",
			adapterID: this.config.type,
			pathFormat: "path",
			linesStartAt1: true,
			columnsStartAt1: true,
			supportsVariableType: true,
		});

		const launchCmd = this.config.request === "attach" ? "attach" : "launch";
		const launchPromise = this.sendRequest(launchCmd, spec.launchArgs);
		await this.setBreakpoints(breakpoints);
		try {
			await this.sendRequest("configurationDone");
		} catch {
			// Some minimal adapters omit configurationDone.
		}
		await launchPromise;
		this.callbacks.onRunning();
	}

	private async readStream(
		stream: ReadableStream<Uint8Array>,
		onChunk: (chunk: Uint8Array) => void,
	): Promise<void> {
		const reader = stream.getReader();
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) onChunk(value);
			}
		} catch {
			// Stream closed on process exit.
		} finally {
			reader.releaseLock();
		}
	}

	async setBreakpoints(breakpoints: readonly DebugBreakpoint[]): Promise<DebugBreakpoint[]> {
		const grouped = new Map<string, DebugBreakpoint[]>();
		for (const file of this.breakpointsByFile.keys()) {
			grouped.set(file, []);
		}
		for (const bp of breakpoints) {
			const list = grouped.get(bp.path) ?? [];
			list.push(bp);
			grouped.set(bp.path, list);
		}
		const verifiedAll: DebugBreakpoint[] = [];
		for (const [relPath, list] of grouped) {
			const enabledList = list.filter((bp) => bp.enabled);
			const absPath = isAbsolute(relPath) ? relPath : resolve(this.worktreeRoot, relPath);
			try {
				const body = await this.sendRequest("setBreakpoints", {
					source: { path: absPath },
					breakpoints: enabledList.map((bp) => ({
						line: bp.line,
						...(bp.condition ? { condition: bp.condition } : {}),
						...(bp.logMessage ? { logMessage: bp.logMessage } : {}),
					})),
				});
				const returned = Array.isArray(body.breakpoints)
					? (body.breakpoints as Array<{ verified?: boolean; line?: number; message?: string }>)
					: [];
				let enabledIndex = 0;
				for (const bp of list) {
					if (!bp.enabled) {
						verifiedAll.push({ ...bp, verified: false });
						continue;
					}
					const info = returned[enabledIndex++];
					verifiedAll.push({
						...bp,
						verified: info?.verified ?? true,
						...(typeof info?.line === "number" && info.line > 0 ? { line: info.line } : {}),
						...(typeof info?.message === "string" ? { message: info.message } : {}),
					});
				}
			} catch {
				for (const bp of list) verifiedAll.push({ ...bp, verified: false });
			}
		}
		this.breakpointsByFile = new Map();
		for (const bp of verifiedAll) {
			const list = this.breakpointsByFile.get(bp.path) ?? [];
			list.push(bp);
			this.breakpointsByFile.set(bp.path, list);
		}
		this.callbacks.onBreakpointsUpdated(verifiedAll);
		return verifiedAll;
	}

	async continue(): Promise<void> {
		await this.sendRequest("continue", { threadId: this.activeThreadId });
		this.callbacks.onRunning();
	}

	async pause(): Promise<void> {
		await this.sendRequest("pause", { threadId: this.activeThreadId });
	}

	async stepOver(): Promise<void> {
		await this.sendRequest("next", { threadId: this.activeThreadId });
	}

	async stepInto(): Promise<void> {
		await this.sendRequest("stepIn", { threadId: this.activeThreadId });
	}

	async stepOut(): Promise<void> {
		await this.sendRequest("stepOut", { threadId: this.activeThreadId });
	}

	async stackTrace(): Promise<DebugStackFrame[]> {
		const body = await this.sendRequest("stackTrace", {
			threadId: this.activeThreadId,
			startFrame: 0,
			levels: 40,
		});
		const rawFrames = Array.isArray(body.stackFrames) ? body.stackFrames : [];
		return rawFrames.map((item, idx) => {
			const f = item as Record<string, unknown>;
			const source = f.source as { path?: string } | undefined;
			const rawPath = typeof source?.path === "string" ? source.path : undefined;
			const relPath = rawPath
				? (workspaceRelativePath(this.worktreeRoot, rawPath) ?? rawPath)
				: undefined;
			return {
				id: typeof f.id === "number" ? f.id : idx,
				name: typeof f.name === "string" ? f.name : "<anonymous>",
				...(relPath ? { path: relPath } : {}),
				line: typeof f.line === "number" ? f.line : 1,
				column: typeof f.column === "number" ? f.column : 1,
			};
		});
	}

	async scopes(frameId: number): Promise<DebugScope[]> {
		const body = await this.sendRequest("scopes", { frameId });
		const rawScopes = Array.isArray(body.scopes) ? body.scopes : [];
		return rawScopes.map((item) => {
			const s = item as Record<string, unknown>;
			return {
				name: typeof s.name === "string" ? s.name : "Scope",
				variablesReference: typeof s.variablesReference === "number" ? s.variablesReference : 0,
				...(typeof s.expensive === "boolean" ? { expensive: s.expensive } : {}),
			};
		});
	}

	async variables(variablesReference: number): Promise<DebugVariable[]> {
		const body = await this.sendRequest("variables", { variablesReference });
		const rawVars = Array.isArray(body.variables) ? body.variables : [];
		return rawVars.map((item) => {
			const v = item as Record<string, unknown>;
			return {
				name: typeof v.name === "string" ? v.name : "",
				value: typeof v.value === "string" ? v.value : String(v.value ?? ""),
				...(typeof v.type === "string" ? { type: v.type } : {}),
				variablesReference: typeof v.variablesReference === "number" ? v.variablesReference : 0,
			};
		});
	}

	async evaluate(
		expression: string,
		frameId?: number,
		context: "watch" | "repl" | "hover" = "repl",
	): Promise<DebugEvaluateResult> {
		const body = await this.sendRequest("evaluate", {
			expression,
			...(frameId !== undefined ? { frameId } : {}),
			context,
		});
		return {
			result: typeof body.result === "string" ? body.result : String(body.result ?? ""),
			...(typeof body.type === "string" ? { type: body.type } : {}),
			variablesReference: typeof body.variablesReference === "number" ? body.variablesReference : 0,
		};
	}

	async stop(): Promise<void> {
		this.stopped = true;
		try {
			await Promise.race([
				this.sendRequest("disconnect", { terminateDebuggee: true }),
				new Promise((r) => setTimeout(r, 800)),
			]);
		} catch {
			// Ignore disconnect errors on shutdown.
		}
		try {
			this.socket?.destroy();
		} catch {}
		this.socket = null;
		try {
			this.proc?.kill();
		} catch {}
		this.proc = null;
		await this.tcpBridge?.close().catch(() => {});
		this.tcpBridge = null;
	}
}
