---
title: "Optional security sandbox"
slug: sandbox
order: 4
description: "How the sandbox works, what runs inside it, how to enable and configure it, and what stays on the host."
---

Herandro ThinkRail can run a project's work inside a hardened container. It is **optional**: if you do not enable it, the app behaves as usual — no containers are started, no extra CPU or RAM is consumed, and no environments are created.

## Is it built in?

Yes. The app includes the UI, lifecycle management, Docker engine integration, network allowlist proxy, ingress proxy, and image definitions. **Docker itself is not bundled**: you need Docker Desktop (macOS/Windows) or a compatible Docker engine on Linux running before enabling the sandbox.

The first time you use an environment, ThinkRail automatically builds these local images:

- `thinkrail/sandbox-base:5` — the project container (includes Python 3 and Chromium).
- `thinkrail-sandbox-proxy:3` — the egress proxy with live-reloading domain allowlisting and optional RFC1918/VPN CIDR ranges.
- `thinkrail-sandbox-ingress:2` — the ingress proxy for dev servers and the inspector.
- `thinkrail-sandbox-tcp:1` — the loopback bridge for DAP debuggers and the embedded browser.
- `thinkrail-sandbox-browser:1` — isolated headless Chromium for the integrated Browser panel and browser automation.

The initial build requires network access to pull the Bun base image and system packages; subsequent runs use the local cache. There is no need to clone the repository or run `docker build` manually.

## Enable and configure

1. Open **Settings → Sandbox**.
2. Turn on **Enable sandbox**. If Docker is not running, the engine card reports it and the sandbox will not start — there is no silent fallback to the host.
3. Choose the **default mode**:
   - `project` — one environment per project, shared across its worktrees (recommended).
   - `workspace` — one environment per workspace, for untrusted repositories or maximum isolation.
   - `stack` — reserved for multi-project setups that need to communicate; currently shares the registry without creating a multi-project network.
   - `off` — no sandbox.
4. Adjust **resources** (CPU, RAM, PIDs, disk) if needed. The defaults are tuned for everyday development.
5. Review the **network allowlist**. In `allowlist` mode, the container can only reach permitted hosts (npm, GitHub, PyPI, Go modules, crates.io, Google OAuth, plus any hosts you approve or add); LAN, host, and private IPs are always blocked. `none` is for offline work, and `full` is a direct bridge (not recommended).

Allowlist updates apply **live** to running `allowlist` proxies without restarting the container; restart only when changing the network mode (`allowlist` / `none` / `full`) or resource limits.

### Interactive network approval & user-space toolchains

When the agent needs an unlisted domain (for example, downloading a Go, Rust, or Python toolchain), the proxy refuses the connection and logs the blocked host. Instead of getting stuck, the agent calls `sandbox_request_network` to prompt you directly in the chat with scoped choices:

- **Allow temporarily (until sandbox stops)** — opens the domain only for the active container and closes it automatically when the sandbox stops.
- **Allow for this project** — persists the domain in the project's sandbox policy.
- **Allow globally** — adds the domain to the global sandbox allowlist.
- **Deny** — keeps the domain blocked.

Because the container root filesystem is read-only and `/tmp` is mounted `noexec`, custom binaries and toolchains install into the persistent `/home/sandbox` volume (`PATH` is preconfigured for `/home/sandbox/bin`, `/home/sandbox/.local/bin`, `/home/sandbox/go/bin`, `/home/sandbox/.cargo/bin`, `/home/sandbox/.bun/bin`, and `/home/sandbox/.npm-global/bin`).

## Creating a workspace inside the sandbox

In the **New Workspace** dialog, when the sandbox is enabled, a **Run in sandbox** toggle appears for worktrees. When checked, the workspace is created with an override that runs it in the sandbox even if the project default is `off`; when unchecked, it stays explicitly on the host. The initial value follows your configured default mode.

Once created, the environment starts lazily on first use. No container is created per chat or per tab.

## What runs inside

- The agent shell, file tools, package installs, builds, and tests.
- **Run** targets, including compound targets.
- The **terminal** (a real PTY inside the container, with resize support).
- **Stdio MCP** servers.
- **Server halves of installed extensions**: tools, commands, hooks, sessions, `workspaceFiles`, settings, UI, interactive/artifact hooks, and child factories.
- **LSP** servers while the environment is running; if a server binary is missing in the container, navigation falls back to the in-memory symbol index.
- **Stdio DAP adapters** and the Node/Bun **V8 Inspector**. The Inspector connects through the environment's ingress proxy; no port is published directly.
- Git commands from the agent shell go through a host broker; scripts and the terminal use a per-environment Git sidecar. For HTTPS remotes, the host provides existing credentials in a read-only file that the agent container never sees. For SSH, only the sidecar receives your SSH agent socket (never `~/.ssh`) and connects through the egress proxy. The agent container's `.git` directory remains read-only.

## What stays on the host

- `pi`, model API calls, and API keys. Credentials never enter the container.
- **HTTP MCP** servers and their OAuth/headers (labeled **Host bridge** in the UI).
- Server halves of **built-in** extensions.
- The Android Emulator stays a host bridge. The integrated Browser panel runs Chromium in the sandbox browser sidecar; agent `browser_*` tools and Playwright/Puppeteer automation can share that same Chromium through the loopback CDP endpoint (`browser_cdp_endpoint`, or `THINKRAIL_BROWSER_CDP_URL` inside sandboxed commands).
- TCP-based DAP adapters run inside and are reached by the host over a loopback bridge; PHP DBGp (where Xdebug dials back to the IDE) fails closed.

## Sandbox terminal

The **Sandbox terminal** button in the topbar (and on the right rail) opens a dedicated terminal separate from the host terminal:

- Targets the active workspace's environment and follows workspace switches.
- If no sandbox is running, it shows **No sandbox running for this workspace** with a **Start sandbox** button — it never starts one silently.
- If the sandbox is disabled for that workspace, it shows a notice with a link to **Settings → Sandbox**.
- Commands execute **only inside the container** and never touch the host shell.
- The shell runs with your host UID/GID and uses the `sandbox@…` prompt.

## Lifecycle and resources

- **Lazy start:** the environment boots on first use.
- **Auto-stop:** stops after the configured idle timeout; a stopped environment uses zero CPU or RAM.
- **Max runtime:** optional maximum lifetime cap for an environment.
- **Disk:** the home volume has a soft quota. If exceeded, the environment stops and surfaces the error.
- **Orphan cleanup:** on startup and during idle sweeps, containers, networks, and volumes that no longer belong to any registered environment are pruned.
- **Memory monitor:** displays container memory, CPU, PIDs, network, disk, and processes attributed to the workspace. Checkpoints include `sandboxBytes`.
- **Topbar:** displays live status (`off` / `ready` / `starting` / `running` / `stopped` / `error`) and lets you start, stop, or open Settings.

## Security and boundaries

The sandbox limits the blast radius of untrusted dependencies and scripts, though it is not a multi-tenant boundary and does not protect against a compromised kernel or hypervisor. Containers run with no Linux capabilities, `no-new-privileges`, a read-only root filesystem, bounded `/tmp`, and CPU/RAM/PID limits. They run with your host UID/GID (or `1000:1000` if unavailable) so mounted worktrees remain writable on Linux. Your real home directory, `~/.thinkrail`, `~/.ssh`, `~/.aws`, the OS keychain, and other projects are never mounted. The SSH agent socket is mounted only into the trusted Git sidecar, never the agent container.

For truly untrusted repositories, use `workspace` mode, review the network allowlist, and avoid the host Browser and Emulator bridges.

## Troubleshooting

- **"Docker is not running"**: start Docker Desktop or the Docker daemon and retry.
- **First build is slow**: expected on first use while pulling the base image and packages; later builds use the cache.
- **Cannot reach a host**: approve the `sandbox_request_network` prompt in chat, or add the domain in **Settings → Sandbox → Network** (changes apply live to running `allowlist` proxies).
- **See what was blocked**: in **Settings → Sandbox → Environments**, open **View blocked requests** to inspect `DENY` entries from the egress proxy.
- **A dev server won't open**: use the ingress URL shown in the topbar (`p<port>.localhost:<ingress>`) or the `/p/<port>/` path.
- **Debug fails closed**: the project uses DBGp/TCP; configure a stdio DAP `adapterCommand` or disable the sandbox for that debug target.
- **Disk quota exceeded**: the environment stops when the quota is reached; clean up the workspace or raise `diskMb` and restart.
