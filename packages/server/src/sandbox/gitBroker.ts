import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface GitBrokerEndpoint {
	url: string;
	token: string;
	scriptPath: string;
	wrapperPath: string;
	authorName: string;
	authorEmail: string;
	credentialsPath?: string;
	sshAuthSock?: string;
	sshGroupAdd?: boolean;
	sshWrapperPath?: string;
	sshProxyPath?: string;
}

export interface SandboxGitBroker {
	ensure(environmentId: string, root: string): Promise<GitBrokerEndpoint>;
	stop(environmentId: string): Promise<void>;
}

const BUILDER = `#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

const UID = process.getuid?.() ?? 1000;
const GID = process.getgid?.() ?? 1000;
writeFileSync("/tmp/passwd", "sandbox:x:" + UID + ":" + GID + ":Sandbox:/home/sandbox:/bin/sh\\n");
writeFileSync("/tmp/group", "sandbox:x:" + GID + ":\\n");

const ROOT = process.env.THINKRAIL_GIT_ROOT ?? "/";
const TOKEN = process.env.THINKRAIL_GIT_TOKEN ?? "";
const AUTHOR_NAME = process.env.THINKRAIL_GIT_AUTHOR_NAME || "ThinkRail Sandbox";
const AUTHOR_EMAIL = process.env.THINKRAIL_GIT_AUTHOR_EMAIL || "sandbox@thinkrail.local";
const ALLOWED = new Set(["add","blame","branch","checkout","commit","describe","diff","fetch","grep","log","ls-files","ls-remote","merge","pull","push","rebase","reflog","remote","reset","restore","rev-parse","show","stash","status","switch","tag"]);
const FORBIDDEN = ["-c","--config-env","--exec-path","--git-dir","--work-tree","--namespace","--super-prefix","--attr-source","--upload-pack","--receive-pack","--template","--separate-git-dir","--no-index","--output","--output-directory","--file","-F","--pathspec-from-file","--exec","-x"];
const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_EDITOR: "/bin/false", GIT_SEQUENCE_EDITOR: "/bin/false", GIT_PAGER: "cat", PAGER: "cat" };
for (const key of Object.keys(ENV)) {
  if (key === "GIT_DIR" || key === "GIT_WORK_TREE" || key === "GIT_INDEX_FILE" || key === "GIT_OBJECT_DIRECTORY" || key === "GIT_ALTERNATE_OBJECT_DIRECTORIES" || key === "GIT_CONFIG_COUNT" || key.startsWith("GIT_CONFIG_KEY_") || key.startsWith("GIT_CONFIG_VALUE_")) delete ENV[key];
}
ENV.GIT_CONFIG_NOSYSTEM = "1";
ENV.GIT_TERMINAL_PROMPT = "0";
ENV.GCM_INTERACTIVE = "never";
ENV.GIT_EDITOR = "/bin/false";
ENV.GIT_SEQUENCE_EDITOR = "/bin/false";
ENV.GIT_PAGER = "cat";
ENV.PAGER = "cat";

const CREDENTIALS = (() => {
  try {
    return JSON.parse(readFileSync("/tmp/git-credentials.json", "utf8"));
  } catch {
    return {};
  }
})();

function resolveTarget(args, cwd) {
  let effectiveCwd = resolve(cwd);
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-C") {
      const next = args[++i];
      if (!next) return { effectiveCwd, rest, error: "git -C requires a directory" };
      effectiveCwd = resolve(effectiveCwd, next);
      continue;
    }
    if (arg.startsWith("-C") && arg.length > 2) {
      effectiveCwd = resolve(effectiveCwd, arg.slice(2));
      continue;
    }
    rest.push(arg);
  }
  return { effectiveCwd, rest, error: null };
}

function credentialEnv(cwd, args) {
  if (!["push", "fetch", "pull"].includes(args[0])) return {};
  const candidates = args.slice(1).filter((arg) => !arg.startsWith("-"));
  const remotes = [...candidates, "origin"];
  for (const remote of remotes) {
    const found = spawnSync("git", ["-C", cwd, "-c", "safe.directory=*", "remote", "get-url", remote], { env: ENV, encoding: "utf8", timeout: 10000 });
    if (found.status !== 0) continue;
    let host = "";
    try { host = new URL((found.stdout ?? "").trim()).host; } catch { continue; }
    const entry = CREDENTIALS[host];
    if (!entry) continue;
    const basic = Buffer.from(entry.username + ":" + entry.password, "utf8").toString("base64");
    return {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.extraHeader",
      GIT_CONFIG_VALUE_0: "Authorization: Basic " + basic,
    };
  }
  return {};
}

function inside(root, path) {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(".." + sep) && !rel.startsWith(sep));
}

function refusal(args, cwd) {
  if (!inside(ROOT, cwd)) return "Git path escapes the workspace";
  const target = resolveTarget(args, cwd);
  if (target.error) return target.error;
  if (!inside(ROOT, target.effectiveCwd)) return "Git path escapes the workspace";
  const rest = target.rest;
  if (rest.length === 0) return null;
  const subcommand = rest[0];
  if (!ALLOWED.has(subcommand)) return "git " + subcommand + " is not allowed in the sandbox";
  for (const arg of rest) {
    for (const flag of FORBIDDEN) {
      if (arg === flag || arg.startsWith(flag + "=")) return "git " + subcommand + " passes a host-only option";
    }
  }
  if (subcommand === "remote" && rest.length > 1 && rest[1] !== "-v" && rest[1] !== "--verbose") return "Only git remote -v is allowed in the sandbox";
  return null;
}

function run(args, cwd) {
  const denied = refusal(args, cwd);
  if (denied) return { stdout: "", stderr: denied, exitCode: 1 };
  const target = resolveTarget(args, cwd);
  const result = spawnSync("git", ["-C", target.effectiveCwd, "-c", "safe.directory=*", "-c", "user.name=" + AUTHOR_NAME, "-c", "user.email=" + AUTHOR_EMAIL, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...target.rest], { env: { ...ENV, ...credentialEnv(target.effectiveCwd, target.rest) }, encoding: "utf8", timeout: 120000 });
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "", exitCode: result.status ?? 1 };
}

Bun.serve({
  hostname: "0.0.0.0",
  port: 8080,
  fetch: async (request) => {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/git") return new Response("not found", { status: 404 });
    const header = request.headers.get("authorization") ?? "";
    if (TOKEN.length === 0 || header !== "Bearer " + TOKEN) return new Response("unauthorized", { status: 401 });
    try {
      const body = await request.json();
      if (typeof body.cwd !== "string" || !Array.isArray(body.args) || body.args.some((arg) => typeof arg !== "string")) return Response.json({ stdout: "", stderr: "invalid request", exitCode: 1 }, { status: 400 });
      return Response.json(run(body.args, body.cwd));
    } catch (error) {
      return Response.json({ stdout: "", stderr: String(error), exitCode: 1 }, { status: 400 });
    }
  },
});
`;

const SSH_PROXY = `#!/usr/bin/env bun
import net from "node:net";

const proxy = new URL(process.env.THINKRAIL_EGRESS_PROXY ?? "http://localhost:8080");
const host = process.argv[2];
const port = Number(process.argv[3] ?? 22);
if (!host || !Number.isInteger(port)) {
	console.error("ssh proxy: host and port are required");
	process.exit(1);
}

const socket = net.connect(Number(proxy.port || 80), proxy.hostname);
let connected = false;
let head = "";
socket.on("connect", () => {
	socket.write("CONNECT " + host + ":" + port + " HTTP/1.1\\r\\nHost: " + host + ":" + port + "\\r\\n\\r\\n");
});
socket.on("data", (chunk) => {
	if (connected) return;
	head += chunk.toString("latin1");
	const end = head.indexOf("\\r\\n\\r\\n");
	if (end < 0) return;
	if (!/^HTTP\\/1\\.[01] 200/.test(head)) {
		console.error("ssh proxy refused: " + head.slice(0, end));
		process.exit(1);
	}
	connected = true;
	const rest = Buffer.from(head.slice(end + 4), "latin1");
	if (rest.length > 0) process.stdout.write(rest);
	socket.removeAllListeners("data");
	socket.on("data", (next) => process.stdout.write(next));
	process.stdin.pipe(socket);
});
socket.on("error", (error) => {
	console.error("ssh proxy: " + error.message);
	process.exit(1);
});
`;

const SSH_WRAPPER = `#!/bin/sh
exec ssh -o "ProxyCommand=bun /tmp/git-bin/ssh-proxy.ts %h %p" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/tmp/ssh-known_hosts "$@"
`;

const WRAPPER = `#!/usr/bin/env bun
const broker = process.env.THINKRAIL_GIT_BROKER;
const token = process.env.THINKRAIL_GIT_TOKEN;
if (!broker || !token) {
	console.error("thinkrail git broker: THINKRAIL_GIT_BROKER/THINKRAIL_GIT_TOKEN is not set");
	process.exit(1);
}
const response = await fetch(broker, {
	method: "POST",
	headers: { "content-type": "application/json", authorization: "Bearer " + token },
	body: JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }),
});
if (!response.ok) {
	console.error("thinkrail git broker: " + (await response.text()));
	process.exit(1);
}
const result = await response.json();
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(typeof result.exitCode === "number" ? result.exitCode : 1);
`;

function readOrCreate(path: string, create: () => string): string {
	try {
		const value = readFileSync(path, "utf8").trim();
		if (value) return value;
	} catch {}
	const value = create();
	writeFileSync(path, value, { mode: 0o600 });
	chmodSync(path, 0o600);
	return value;
}

function globalGit(key: string): string {
	const result = Bun.spawnSync(["git", "config", "--global", key], {
		stdout: "pipe",
		stderr: "ignore",
	});
	return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

function fillCredential(url: string): { host: string; username: string; password: string } | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== "https:") return null;
	const input = `protocol=https\nhost=${parsed.host}\npath=${parsed.pathname.replace(/^\//, "")}\n\n`;
	const result = Bun.spawnSync(["git", "credential", "fill"], {
		stdin: Buffer.from(input),
		stdout: "pipe",
		stderr: "ignore",
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
		timeout: 15_000,
	});
	if (result.exitCode !== 0) return null;
	const values = new Map<string, string>();
	for (const line of result.stdout.toString().split("\n")) {
		const index = line.indexOf("=");
		if (index > 0) values.set(line.slice(0, index), line.slice(index + 1));
	}
	const username = values.get("username");
	const password = values.get("password");
	return username && password ? { host: parsed.host, username, password } : null;
}

/** Credentials the host already holds for this project's HTTPS remotes, keyed by host. */
function hostCredentials(root: string): Record<string, { username: string; password: string }> {
	const remotes = Bun.spawnSync(["git", "-C", root, "remote", "-v"], {
		stdout: "pipe",
		stderr: "ignore",
	});
	if (remotes.exitCode !== 0) return {};
	const credentials: Record<string, { username: string; password: string }> = {};
	for (const line of remotes.stdout.toString().split("\n")) {
		const match = /^\S+\s+(https:\/\/\S+)\s+\(fetch\)$/.exec(line.trim());
		if (!match?.[1]) continue;
		const filled = fillCredential(match[1]);
		if (filled) {
			credentials[filled.host] = { username: filled.username, password: filled.password };
		}
	}
	return credentials;
}

function sshAgent(): { sshAuthSock: string; sshGroupAdd?: boolean } | null {
	if (!process.env.SSH_AUTH_SOCK) return null;
	if (process.platform === "darwin" || process.platform === "win32") {
		return { sshAuthSock: "/run/host-services/ssh-auth.sock", sshGroupAdd: true };
	}
	return existsSync(process.env.SSH_AUTH_SOCK) ? { sshAuthSock: process.env.SSH_AUTH_SOCK } : null;
}

/** One broker sidecar per environment, reached by the app container on its internal network. */
export class SidecarGitBroker implements SandboxGitBroker {
	private readonly wrapperPath: string;
	private readonly scriptPath: string;
	private readonly sshWrapperPath: string;
	private readonly sshProxyPath: string;
	private readonly credentialsDir: string;
	private readonly secret: string;

	constructor(dataDir: string) {
		const dir = join(dataDir, "sandbox-git");
		const binDir = join(dir, "bin");
		this.credentialsDir = join(dir, "credentials");
		mkdirSync(this.credentialsDir, { recursive: true, mode: 0o700 });
		this.wrapperPath = join(binDir, "git");
		this.scriptPath = join(dir, "git-broker.js");
		this.sshWrapperPath = join(binDir, "ssh-wrapper.sh");
		this.sshProxyPath = join(binDir, "ssh-proxy.ts");
		mkdirSync(binDir, { recursive: true });
		writeFileSync(this.wrapperPath, WRAPPER, { mode: 0o755 });
		chmodSync(this.wrapperPath, 0o755);
		writeFileSync(this.sshWrapperPath, SSH_WRAPPER, { mode: 0o755 });
		chmodSync(this.sshWrapperPath, 0o755);
		writeFileSync(this.sshProxyPath, SSH_PROXY, { mode: 0o644 });
		writeFileSync(this.scriptPath, BUILDER, { mode: 0o644 });
		this.secret = readOrCreate(join(dir, "secret"), () => randomBytes(32).toString("hex"));
	}

	async ensure(environmentId: string, root: string): Promise<GitBrokerEndpoint> {
		const credentials = hostCredentials(root);
		const credentialsPath = join(this.credentialsDir, `${environmentId}.json`);
		if (Object.keys(credentials).length > 0) {
			writeFileSync(credentialsPath, JSON.stringify(credentials), { mode: 0o600 });
			chmodSync(credentialsPath, 0o600);
		} else if (existsSync(credentialsPath)) {
			// Keep existing mount source on disk so stopped broker containers remain startable.
			writeFileSync(credentialsPath, "{}", { mode: 0o600 });
			chmodSync(credentialsPath, 0o600);
		}
		return {
			url: "http://git-broker:8080/git",
			token: createHmac("sha256", this.secret).update(environmentId).digest("hex"),
			scriptPath: this.scriptPath,
			wrapperPath: this.wrapperPath,
			authorName: globalGit("user.name") || "ThinkRail Sandbox",
			authorEmail: globalGit("user.email") || "sandbox@thinkrail.local",
			...(Object.keys(credentials).length > 0 ? { credentialsPath } : {}),
			sshWrapperPath: this.sshWrapperPath,
			sshProxyPath: this.sshProxyPath,
			...(sshAgent() ?? {}),
		};
	}

	async stop(environmentId: string): Promise<void> {
		rmSync(join(this.credentialsDir, `${environmentId}.json`), { force: true });
	}
}
