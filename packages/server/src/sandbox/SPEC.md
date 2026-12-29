---
id: submodule-server-sandbox
type: submodule-design
parent: module-server
status: draft
title: sandbox — optional per-project execution environments
depends-on: [module-contracts]
---

## Responsibility

An optional execution boundary for a project's worktrees. One environment is a hardened container (Docker
first; Podman behind the same engine interface) that hosts every worktree of a project by default. The
environment is an execution unit, not a workspace; it exists only when the user enables it and is started
lazily on first use.

## Boundary

- **Owns:** environment records and their desired state, the engine adapter, lifecycle
  (create/start/stop/remove), resource limits, the container mount policy, and usage readings.
- **Public surface (barrel):** `SandboxManager`, `DockerSandboxEngine`, `SandboxStore`,
  `defaultSandboxStore`, `sandboxContainerName`, `normalizeSandboxHost`, `hostMatchesAllowlist`,
  `extractDeniedHosts`, `normalizeSandboxLinkAlias`, `normalizeSandboxPrivateCidr`,
  `SANDBOX_LINK_DOMAIN`, `sandboxServiceLinkBridgeName`, `sandboxServiceLinkHost`,
  `SandboxTarget`, `SandboxWorkspaceKind`, `SandboxEngine`,
  `SandboxContainerSpec`, `sandboxMcpTransport`, `parseGitCommand`, `gitBrokerRefusal`, `runGitBroker`,
  `resolveDockerBinary`, `dockerSpawnEnv`, `augmentedDockerPath`, `inspectDockerMetadata`,
  `resolveDockerHost`, `resolveLiveDockerSocketHost`.
- **Allowed deps:** `persistence` (`dataDir`), `contracts`, Node `fs`/`path`/`crypto`, `Bun.spawn`,
  the pi `BashOperations` and `McpTransportFactory` types, and the pi MCP transport runtime for the
  stdio bridge.
- **Forbidden:** `host`, `agent`, `workspaces`, `terminal`, `debug`; the caller supplies a
  `SandboxTarget` (project/worktree paths and kind), and the manager never resolves project state.

## Decisions

- **Optional and lazy.** `settings.enabled` false means no engine call, no container, no VM. `ensureEnvironment`
  returns `null` for `off`. Starting is idempotent and single-flight per workspace.
- **Project scope by default.** `mode: "project"` keeps one container per project and mounts the managed
  worktree root (plus `projectPath` via `extraMountPaths` when they differ, or `projectPath` for the
  Default workspace) so Default and sibling worktrees stay visible. If an existing container's mounts do
  not cover a newly attached worktree, or if `docker start` fails because the environment network or
  container disappeared, `startEnvironment` recreates the environment and preserves attached
  `workspaceIds`. `mode: "workspace"` mounts only that worktree. `stack` records its members but the
  first version does not create a multi-project network.
- **Mounts are explicit.** The worktree/root is RW at the same absolute host path; the project `.git` is RO
  at the same path; a named volume backs `/home/sandbox`. The real home, `~/.thinkrail`, the Docker socket
  and the host `/var/run` are never mounted.
- **Hardening is not optional.** New containers run as the host uid/gid (`1000:1000` when the host is
  root or has no uid), and a root init container chowns the home volume before the app mounts it, so
  bind-mounted worktrees stay writable on Linux. Existing containers keep the user they were created
  with and `docker exec`/terminal/MCP inspect it rather than assuming 1000. `--cap-drop=ALL`, `no-new-privileges`, read-only root,
  `tmpfs` `/tmp` and PID/memory/CPU limits. In `allowlist` mode the app joins a per-environment Docker
  network and reaches the internet only through `thinkrail-sandbox-proxy`; the proxy validates HTTP
  hosts and HTTPS CONNECT targets against the environment allowlist and resolves destinations before
  connecting, refusing private/link-local addresses. `none` keeps the old isolated network. `full` is a
  direct bridge and is not recommended.
- **Ingress is a separate proxy.** Each environment gets a `thinkrail-sandbox-ingress` container with one random loopback host port. The browser names the service by container port in the Host header (`p5173.localhost:<port>` or `5173.sandbox.localhost:<port>`), or by the `/p/<port>/` path fallback; the proxy forwards HTTP and WebSocket upgrades to the app container on the environment network. The app itself is only on the internal network, so it cannot bypass ingress or egress.
- **Run targets use the same sandbox.** `RunProcessSpawn` is injected into the debug module; `mode: "run"` targets execute through `docker exec`, and debug mode fails closed when a sandbox is active because DAP/Inspector needs bidirectional stdio that the engine does not expose yet.
- **Terminal uses a PTY around docker exec.** The terminal module's host seam returns a sandbox spawner;
  a workspace terminal is a local `bun-pty` around `docker exec -it ... bash -l`, so I/O and resize
  follow the local PTY and Docker forwards the size to the container TTY. The terminal's cwd-link and
  busy-close checks inspect the docker CLI process, not container children.
- **The allowlist defaults to registries and common providers, and supports live approval.**
  `DEFAULT_SANDBOX_ALLOW` covers npm, Yarn, GitHub, PyPI, Go modules (`proxy.golang.org`,
  `sum.golang.org`), crates.io and Google OAuth. **Settings › Sandbox › Network** edits the list and
  syncs running `allowlist` proxies live via read-only `/config/allowlist.json` and
  `/config/private-cidrs.json` bind mounts on `thinkrail-sandbox-proxy:3` (no app container restart
  needed; legacy `:1`/`:2` proxies are replaced in place). Optional `privateCidrs` permits explicit
  RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), CGNAT/Tailscale (`100.64.0.0/10`), and
  IPv6 ULA (`fc00::/7`) VPN destinations while permanently blocking loopback, unspecified, and
  link-local/metadata addresses (including IPv4-mapped IPv6 forms); hostnames must still match
  `allow`. When `SandboxBashOperations.exec` fails after new proxy `DENY` log lines, it surfaces the
  blocked host(s) so the agent can call `sandbox_request_network` (`selectForToolCall`) to ask the
  user for **temporary** (cleared on `stop()`), **project** (`ProjectSandboxPolicy`), or **global**
  approval. User-space binaries and toolchains install into persistent `/home/sandbox` (since `/` is
  read-only and `/tmp` is `noexec`), with `/etc/profile.d/thinkrail-sandbox.sh` and container env
  keeping `/home/sandbox/{bin,.local/bin,go/bin,.cargo/bin,.bun/bin,.npm-global/bin}` on `PATH`.
  Package installs work through the proxy; `Keycloak` services in the same environment should be
  reached directly and excluded from `HTTP_PROXY`/`http_proxy` (the current `NO_PROXY` is
  `localhost,127.0.0.1`); curl only honors the lowercase form, so both are set.
- **Fail-closed.** A missing image, missing engine or rejected mount is an error on the environment and is
  surfaced to the caller; there is no silent unsandboxed fallback.
- **MCP stdio runs inside, HTTP stays a bridge.** `sandboxMcpTransport` wraps pi's transport factory:
  a stdio server is started with `docker exec -i` in the environment, and the host only frames JSON-RPC.
  It resolves the configured env/header values before the call, keeps the container command/worktree
  path, and surfaces the child's stderr on failure. HTTP MCP servers keep pi's host transport and its
  OAuth/header handling; they are a host bridge, not isolated. `mcp.json` env values for a stdio server
  enter the container, so credentials need the same trust as the project.
- **LSP follows the environment.** When a workspace's environment is running, the LSP manager starts
  its server as `docker exec -i -w <workspaceRoot> <container> <server>`, initializes with
  `processId: null`, resolves project-local binaries from the shared `node_modules/.bin`, and leaves a
  bare binary to the container PATH. A missing server starts no process, so the index fallback answers.
- **Git has a host broker for the agent shell and a sidecar for everything in the container.**
  `SandboxBashOperations` recognizes a simple `git …` command (no shell operators/substitutions),
  validates the cwd and an allowlist of subcommands, rejects host-only options, and runs it on the host
  with `core.hooksPath=/dev/null` and `core.fsmonitor=false`; this path keeps host credentials for
  pushes. Everything else that calls `git` inside the app container goes through a per-environment
  `tr-sandbox-git-<short-id>-<slug>` sidecar on the internal network: a host-UID Bun server with the project and
  `.git` mounted RW, the same argument policy (including `-C` path checks against the workspace root and
  `safe.directory=*` for container uid bind-mount mapping), hooks/fsmonitor off, and a per-environment
  bearer token. The app's `.git` stays RO; `git config`, `-c`, custom exec paths and hooks remain refused. For HTTPS
  remotes, the host fills the credentials it already holds (`git credential fill` against the project's
  `projectPath`) once per environment
  and mounts them read-only into the sidecar only, keyed by host; the app container never sees them.
  The sidecar also receives the host SSH agent socket, never `~/.ssh`; its `GIT_SSH` wrapper tunnels SSH through the egress proxy. The app container never sees the socket.
- **Disk is a soft quota.** The writable home volume is measured with `du -sb /home/sandbox` on the
  idle pass; an environment past `resources.diskMb` is stopped and keeps a visible
  "disk limit exceeded" error. The container root is read-only and `/tmp` is a bounded tmpfs, so this
  volume is the environment's real writable footprint.
- **Sandbox terminal is its own module.** `terminalSession.ts` owns one PTY per workspace with
  `sandbox.terminal.*` methods and `sandbox.terminal.data/exit` pushes. It never auto-starts an
  environment: opening requires a running environment, and the UI offers Start explicitly. The
  normal terminal keeps its own session manager, methods, channels and tab persistence.
- **Usage is cgroup-first, with container processes.** `docker stats` supplies memory/CPU/PIDs/network/
  block; `docker exec ps` supplies per-process rows (PID, name, RSS, CPU, coarse kind) from `procps`,
  attributed to the environment's single workspace when it has one. `usages(workspaceId)` returns only
  environments that are running and in scope, skipping containers that disappeared; the host injects
  that provider into the system snapshot for the Memory monitor. `runtimeOverheadBytes` stays 0 until
  the VM/runtime split is measured.
- **Persistence and orphan pruning.** `~/.thinkrail/sandbox.json` holds settings, environments and
  project/workspace policies. Runtime state is re-read from the engine on `status`; a corrupt file falls
  back to disabled defaults. While the sandbox is enabled, host boot and the idle timer ask the engine
  for labeled containers/networks/volumes whose environment id is no longer in the store, then remove
  everything carrying that `thinkrail.environment` label plus the legacy UUID-only names.
- **Resource names are DNS labels.** `names.ts` derives every container/network/volume name as
  `tr-sandbox-[kind-]<first 8 id chars>-<project slug (≤24)>`, so Docker Desktop shows the project and
  each name stays ≤63 chars: proxy, app and browser names are resolved as hostnames on the internal
  network (`HTTP_PROXY`, ingress, browser), and longer labels fail DNS. The full id lives in labels.

## Follow-ups

- Keep renderer and provider registrations host-only: their functions cannot cross the worker RPC,
  so `register*Renderer`, `registerShortcut`, `registerProvider` and virtual models are no-ops there.
- Add a reverse bridge for PHP DBGp (Xdebug calls back to the IDE); stdio DAP, TCP DAP and the V8 Inspector already run inside.
- Decide the Android policy: the host emulator cannot run inside Docker without KVM, so it must stay
  explicit or fail closed.
