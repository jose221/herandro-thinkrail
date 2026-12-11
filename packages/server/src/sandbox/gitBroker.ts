import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface GitBrokerEndpoint {
	url: string;
	token: string;
	scriptPath: string;
	wrapperPath: string;
	authorName: string;
	authorEmail: string;
}

export interface SandboxGitBroker {
	ensure(environmentId: string, root: string): Promise<GitBrokerEndpoint>;
	stop(environmentId: string): Promise<void>;
}

const BUILDER = `#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { relative, resolve, sep } from "node:path";

const ROOT = process.env.THINKRAIL_GIT_ROOT ?? "/";
const TOKEN = process.env.THINKRAIL_GIT_TOKEN ?? "";
const AUTHOR_NAME = process.env.THINKRAIL_GIT_AUTHOR_NAME || "ThinkRail Sandbox";
const AUTHOR_EMAIL = process.env.THINKRAIL_GIT_AUTHOR_EMAIL || "sandbox@thinkrail.local";
const ALLOWED = new Set(["add","blame","branch","checkout","commit","describe","diff","fetch","grep","log","ls-files","merge","pull","push","rebase","reflog","remote","reset","restore","rev-parse","show","stash","status","switch","tag"]);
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

function inside(root, path) {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(".." + sep) && !rel.startsWith(sep));
}

function refusal(args, cwd) {
  if (!inside(ROOT, cwd)) return "Git path escapes the workspace";
  if (args.length === 0) return null;
  const subcommand = args[0];
  if (!ALLOWED.has(subcommand)) return "git " + subcommand + " is not allowed in the sandbox";
  for (const arg of args) {
    for (const flag of FORBIDDEN) {
      if (arg === flag || arg.startsWith(flag + "=")) return "git " + subcommand + " passes a host-only option";
    }
  }
  if (subcommand === "remote" && args.length > 1 && args[1] !== "-v" && args[1] !== "--verbose") return "Only git remote -v is allowed in the sandbox";
  return null;
}

function run(args, cwd) {
  const denied = refusal(args, cwd);
  if (denied) return { stdout: "", stderr: denied, exitCode: 1 };
  const result = spawnSync("git", ["-C", cwd, "-c", "user.name=" + AUTHOR_NAME, "-c", "user.email=" + AUTHOR_EMAIL, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { env: ENV, encoding: "utf8", timeout: 120000 });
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

/** One broker sidecar per environment, reached by the app container on its internal network. */
export class SidecarGitBroker implements SandboxGitBroker {
	private readonly wrapperPath: string;
	private readonly scriptPath: string;
	private readonly secret: string;

	constructor(dataDir: string) {
		const dir = join(dataDir, "sandbox-git");
		const binDir = join(dir, "bin");
		this.wrapperPath = join(binDir, "git");
		this.scriptPath = join(dir, "git-broker.js");
		mkdirSync(binDir, { recursive: true });
		writeFileSync(this.wrapperPath, WRAPPER, { mode: 0o755 });
		chmodSync(this.wrapperPath, 0o755);
		writeFileSync(this.scriptPath, BUILDER, { mode: 0o644 });
		this.secret = readOrCreate(join(dir, "secret"), () => randomBytes(32).toString("hex"));
	}

	async ensure(environmentId: string, _root: string): Promise<GitBrokerEndpoint> {
		return {
			url: "http://git-broker:8080/git",
			token: createHmac("sha256", this.secret).update(environmentId).digest("hex"),
			scriptPath: this.scriptPath,
			wrapperPath: this.wrapperPath,
			authorName: globalGit("user.name") || "ThinkRail Sandbox",
			authorEmail: globalGit("user.email") || "sandbox@thinkrail.local",
		};
	}

	async stop(_environmentId: string): Promise<void> {}
}
