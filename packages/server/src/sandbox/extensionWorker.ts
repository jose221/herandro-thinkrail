import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TYPEBOX_STUB = `
const schema = (type, extra = {}) => ({ type, ...extra });
const Type = {
	Any: () => ({}),
	Unknown: () => ({}),
	Null: () => ({ type: "null" }),
	String: (options = {}) => schema("string", options),
	Number: (options = {}) => schema("number", options),
	Integer: (options = {}) => schema("integer", options),
	Boolean: (options = {}) => schema("boolean", options),
	Literal: (value) => ({ const: value }),
	Array: (items, options = {}) => schema("array", { items, ...options }),
	Tuple: (items) => schema("array", { items, minItems: items.length, maxItems: items.length }),
	Object: (properties = {}, options = {}) => schema("object", { properties, required: Object.keys(properties).filter((key) => !properties[key]?.optional), ...options }),
	Record: (additionalProperties) => schema("object", { additionalProperties }),
	Union: (anyOf) => ({ anyOf }),
	Intersect: (allOf) => ({ allOf }),
	Optional: (value) => ({ ...value, optional: true }),
	Partial: (value) => ({ ...value, required: [] }),
	Required: (value) => ({ ...value }),
	Pick: (value, keys) => ({ ...value, properties: Object.fromEntries(Object.entries(value.properties ?? {}).filter(([key]) => keys.includes(key))) }),
	Omit: (value, keys) => ({ ...value, properties: Object.fromEntries(Object.entries(value.properties ?? {}).filter(([key]) => !keys.includes(key))) }),
	Unsafe: (value) => value,
	Ref: (ref) => ({ $ref: ref }),
};
export { Type };
export const Static = undefined;
`;

const PI_STUB = `
export const isToolCallEventType = () => false;
export const isBashToolResult = () => false;
export const isEditToolResult = () => false;
export const isReadToolResult = () => false;
export const isWriteToolResult = () => false;
export const isGrepToolResult = () => false;
export const isFindToolResult = () => false;
export const isLsToolResult = () => false;
export const isPowerShellToolResult = () => false;
export const createSyntheticSourceInfo = () => ({});
export const defineTool = (tool) => tool;
export const Type = undefined;
`;

const EXTENSION_API_STUB = `
export const defineServerExtension = (extension) => extension;
`;

const WORKER_SOURCE = `
const noop = () => {};
const isSessionWorker = process.env.THINKRAIL_EXTENSION_SESSION === "1";
let source = isSessionWorker ? "session" : "global";
const tools = new Map();
const commands = new Map();
const events = new Map();
const settings = descriptor.settings ?? {};
const sessionSettings = (() => { try { return JSON.parse(process.env.THINKRAIL_EXTENSION_SETTINGS ?? "{}"); } catch { return {}; } })();
let nextHostId = 0;
const hostPending = new Map();
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
function hostRequest(method, params) {
	return new Promise((resolve, reject) => {
		const id = ++nextHostId;
		hostPending.set(id, { resolve, reject });
		write({ id, method, params });
	});
}
function uiProxy(callId) {
	return new Proxy({}, {
		get(_target, key) {
			return (...args) => hostRequest("ctx", { callId, name: "ui." + String(key), args });
		},
	});
}
function sessionManagerProxy(callId) {
	return new Proxy({}, {
		get(_target, key) {
			return (...args) => hostRequest("ctx", { callId, name: "sessionManager." + String(key), args });
		},
	});
}
function callContext(callId, cwd) {
	const base = {
		cwd: cwd ?? process.env.THINKRAIL_EXTENSION_CWD ?? "/",
		hasUI: true,
		ui: uiProxy(callId),
		signal: undefined,
		sessionManager: sessionManagerProxy(callId),
	};
	return new Proxy(base, {
		get(target, key) {
			if (key in target) return target[key];
			return (...args) => hostRequest("ctx", { callId, name: String(key), args });
		},
	});
}
function sessionServices() {
	return {
		setting: (key) => sessionSettings[key] ?? Boolean(settings[key]?.default),
		expectToolResponse: (id) => hostRequest("session", { name: "expectToolResponse", args: [id] }),
		awaitToolResponse: (id, signal) => hostRequest("session", { name: "awaitToolResponse", args: [id] }),
		workspaceFiles: {
			check: (path, cwd) => hostRequest("session", { name: "workspaceFiles.check", args: [path, cwd] }),
			checkArtifacts: (paths, cwd) => hostRequest("session", { name: "workspaceFiles.checkArtifacts", args: [paths, cwd] }),
			ensureArtifactsDir: (cwd) => hostRequest("session", { name: "workspaceFiles.ensureArtifactsDir", args: [cwd] }),
			scratchDir: process.env.THINKRAIL_EXTENSION_SCRATCH ?? "/tmp",
			artifactsDir: process.env.THINKRAIL_EXTENSION_ARTIFACTS ?? "/tmp",
		},
	};
}
const api = new Proxy({}, {
	get(target, key) {
		if (key === "registerTool") return (definition) => tools.set(definition.name, { ...definition, source });
		if (key === "on") return (event, handler) => {
			const list = events.get(event) ?? [];
			list.push(handler);
			events.set(event, list);
			return noop;
		};
		if (key === "registerCommand") return (name, options) => commands.set(name, options);
		if (key === "getAllTools") return () => [...tools.values()].map(({ execute, ...tool }) => tool);
		if (key === "getActiveTools") return () => [...tools.keys()];
		if (key === "getSettings") return () => Object.fromEntries(Object.entries(settings).map(([name, value]) => [name, value?.default]));
		if (key === "getCommands") return () => [...commands.keys()];
		if (key === "getFlag") return () => undefined;
		if (key === "getThinkingLevel") return () => "medium";
		if (key === "setThinkingLevel") return noop;
		if (key === "setActiveTools") return noop;
		if (key === "setSessionName") return noop;
		if (key === "setLabel") return noop;
		if (key === "sendMessage") return noop;
		if (key === "sendUserMessage") return noop;
		if (key === "appendEntry") return noop;
		if (key === "registerShortcut") return noop;
		if (key === "registerFlag") return noop;
		if (key === "registerMessageRenderer") return noop;
		if (key === "registerMarkdownTransformer") return noop;
		if (key === "registerEntryRenderer") return noop;
		if (key === "registerToolRenderer") return noop;
		if (key === "registerMcpServer") return noop;
		if (key === "registerProvider") return noop;
		if (key === "exec") return (...args) => hostRequest("api", { name: "exec", args });
		return (...args) => hostRequest("api", { name: String(key), args });
	},
});
if (!isSessionWorker) {
	for (const factory of descriptor.extensions ?? []) factory(api);
	const probeSession = {
		setting: () => true,
		expectToolResponse: noop,
		awaitToolResponse: async () => ({ kind: "abandoned" }),
		workspaceFiles: {
			check: async () => undefined,
			checkArtifacts: async () => [],
			ensureArtifactsDir: async () => undefined,
			scratchDir: "",
			artifactsDir: "",
		},
	};
	source = "session";
	for (const factory of descriptor.sessionExtensions?.(probeSession) ?? []) factory(api);
	source = "global";
}

function toolSummary() {
	return [...tools.values()].map((tool) => ({
		name: tool.name,
		label: tool.label ?? tool.name,
		description: tool.description ?? "",
		parameters: tool.parameters ?? { type: "object" },
		...(tool.promptSnippet ? { promptSnippet: tool.promptSnippet } : {}),
		source: tool.source,
	}));
}
function commandSummary() {
	return [...commands.entries()].map(([name, command]) => ({
		name,
		...(command.description ? { description: command.description } : {}),
		...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
	}));
}
function eventSummary() {
	return [...events.keys()];
}
function metadata() {
	return {
		name: descriptor.name,
		title: descriptor.title,
		description: descriptor.description,
		settings: descriptor.settings,
		skillPackages: descriptor.skillPackages,
		tools: toolSummary(),
		commands: commandSummary(),
		events: eventSummary(),
		interactiveTools: Object.keys(descriptor.interactiveTools ?? {}),
		artifactTools: Object.keys(descriptor.artifactTools ?? {}),
	};
}
async function call(request) {
	const tool = tools.get(request.name);
	if (!tool) throw new Error("Unknown extension tool: " + request.name);
	const result = await tool.execute("", request.params ?? {}, undefined, noop, callContext(request.callId, request.cwd));
	return result ?? { content: [] };
}
async function command(request) {
	const entry = commands.get(request.name);
	if (!entry) throw new Error("Unknown extension command: " + request.name);
	await entry.handler(request.args ?? "", callContext(request.callId, request.cwd));
	return { ok: true };
}
async function event(request) {
	let result;
	for (const handler of events.get(request.name) ?? []) {
		result = await handler(request.payload, callContext(request.callId, request.cwd));
	}
	return result;
}
async function session() {
	const factories = descriptor.sessionExtensions?.(sessionServices()) ?? [];
	for (const factory of factories) factory(api);
	return metadata();
}
async function interactive(request) {
	const fn = descriptor.interactiveTools?.[request.tool]?.[request.kind];
	return fn ? fn(request.args, request.response) : undefined;
}
async function artifact(request) {
	const fn = descriptor.artifactTools?.[request.tool]?.[request.kind];
	return fn ? fn(request.args, request.details) : undefined;
}
let chain = Promise.resolve();
function handle(line) {
	let request;
	try { request = JSON.parse(line); } catch { return; }
	if (request.method === undefined) {
		const waiter = hostPending.get(request.id);
		if (!waiter) return;
		hostPending.delete(request.id);
		if (request.ok) waiter.resolve(request.result);
		else waiter.reject(new Error(request.error ?? "Extension host request failed"));
		return;
	}
	chain = chain.then(async () => {
		try {
			let result;
			if (request.method === "describe") result = metadata();
			else if (request.method === "session") result = await session();
			else if (request.method === "call") result = await call(request.params ?? {});
			else if (request.method === "command") result = await command(request.params ?? {});
			else if (request.method === "event") result = await event(request.params ?? {});
			else if (request.method === "interactive") result = await interactive(request.params ?? {});
			else if (request.method === "artifact") result = await artifact(request.params ?? {});
			else throw new Error("Unknown worker method: " + request.method);
			write({ id: request.id, ok: true, result });
		} catch (error) {
			write({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
		}
	});
}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	let index = buffer.indexOf("\\n");
	while (index >= 0) {
		handle(buffer.slice(0, index));
		buffer = buffer.slice(index + 1);
		index = buffer.indexOf("\\n");
	}
});
`;

export interface BuiltExtensionWorker {
	bundlePath: string;
}

/** Bundle an installed extension's server entry with self-contained stubs. */
export async function buildExtensionWorker(
	entry: string,
	outDir: string,
): Promise<BuiltExtensionWorker> {
	mkdirSync(outDir, { recursive: true });
	const sourcePath = join(outDir, "entry.ts");
	writeFileSync(sourcePath, `import descriptor from ${JSON.stringify(entry)};\n${WORKER_SOURCE}\n`);
	const result = await Bun.build({
		entrypoints: [sourcePath],
		outdir: outDir,
		target: "bun",
		format: "esm",
		minify: false,
		sourcemap: "none",
		plugins: [
			{
				name: "thinkrail-extension-stubs",
				setup(build) {
					const stubs = new Map<string, string>([
						["@earendil-works/pi-coding-agent", PI_STUB],
						["typebox", TYPEBOX_STUB],
						["@thinkrail/extension-api/server", EXTENSION_API_STUB],
						["@thinkrail/extension-sdk/server", EXTENSION_API_STUB],
					]);
					build.onResolve({ filter: /.*/ }, (args) =>
						stubs.has(args.path) ? { path: args.path, namespace: "extension-stub" } : undefined,
					);
					build.onLoad({ filter: /.*/, namespace: "extension-stub" }, (args) => ({
						contents: stubs.get(args.path) ?? "",
						loader: "js",
					}));
				},
			},
		],
	});
	if (!result.success) {
		throw new Error(result.logs.map((log) => log.message).join("\n") || "Extension bundle failed");
	}
	const output = result.outputs.find((file) => /\.(mjs|js)$/.test(file.path));
	if (!output) throw new Error("Extension bundle produced no JavaScript output");
	return { bundlePath: output.path };
}
