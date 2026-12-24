---
name: sandbox
description: Explain and troubleshoot ThinkRail's optional execution sandbox — what runs inside the container, what stays on the host, previews, allowlists, limits and the Git/debug exceptions.
---

# Sandbox

ThinkRail can run a project's agent shell, file tools, package installs, builds, tests and Run targets
inside an optional hardened container. It is off by default, starts lazily on first use, and a stopped
sandbox consumes no CPU or RAM.

## What runs inside

- The agent's `bash` and file tools (`read`, `write`, `edit`, `grep`, `find`, `ls`) for a sandboxed
  workspace.
- The workspace Terminal tab, as a PTY around `docker exec -it`, including resize.
- `npm`, `bun`, `node`, `git` reads and other shell commands, with the worktree mounted read-write.
- User-space toolchains and project binaries installed into persistent `/home/sandbox` (for example
  `/home/sandbox/go/bin`, `/home/sandbox/.local/bin`, `/home/sandbox/.cargo/bin`, `/home/sandbox/bin`,
  `/home/sandbox/.bun/bin`, `/home/sandbox/.npm-global/bin`), which are preconfigured on `PATH`.
- Stdio MCP servers configured in `mcp.json` (their command runs in the container; HTTP MCP servers
  remain a host bridge).
- `Run` targets, stdio DAP adapters and the Node/Bun V8 Inspector started from Run & Debug.
- LSP servers for a running environment, started through `docker exec`; a missing server falls back
  to the in-memory index.
- Installed extensions' tools, commands, hooks, session services, workspace files, settings, UI
  calls, interactive/artifact hooks and child factories, in a worker sidecar.
- The project's dev server, reachable from the host through the per-environment ingress proxy.

## What stays on the host

- `pi` and model calls (API keys never enter the container).
- Built-in extension server halves, the browser bridge and the Android emulator. The Terminal tab is
  inside, but terminal cwd links and busy-close use the host docker CLI process.
- HTTP MCP servers; their headers/OAuth handling stays in pi on the host.
- PHP DBGp and TCP DAP adapters, which fail closed inside the sandbox. Renderer/provider
  registrations that pass host functions stay host-only no-ops for installed extensions.

## Paths and Git

- Only the workspace worktree (or the project's worktree root in per-project mode) is mounted.
- `~/.ssh`, `~/.aws`, `~/.thinkrail`, the keychain and other projects are not mounted. The Git sidecar gets the SSH agent socket and tunnels SSH through the egress proxy; the app container does not see it.
- Settings → Sandbox → Environments exposes **View blocked requests**, the proxy's recent `DENY`
  lines, so a failed install or API call names the host that was refused.
- `.git` is read-only inside the agent container. A direct `git …` command from the agent shell is
  brokered to the host: `status`, `add`, `commit`, `push` and the other allowlisted subcommands work,
  while `git config`, `-c`, custom exec paths and hooks are refused. Scripts and terminals that invoke
  `git` in the container go through a per-environment broker sidecar with the same policy; that sidecar
  has no host credentials, so an authenticated push from a script needs credentials in the project or
  fails.
- File tools reject paths outside the worktree, including symlinks that resolve outside it.

## Network and previews

- `Settings › Sandbox › Network` controls the policy. `Allowlist` forwards only the listed domains
  through the egress proxy; `None` has no network; `Full` bridges directly and is not recommended.
- **Just-in-time egress approval:** when an unlisted domain is needed (for example `go.dev` or
  `dl.google.com` to install a Go toolchain into `/home/sandbox`), call `sandbox_request_network`
  with the hostnames and reason. The user chooses **Allow temporarily (until sandbox stops)**,
  **Allow for this project**, **Allow globally**, or **Deny**. Approved domains hot-reload into the
  running proxy immediately without restarting the container, and temporary approvals clear
  automatically when the sandbox stops.
- Add registries, OAuth providers or a Keycloak domain to the allowlist manually in
  `Settings › Sandbox › Network`; changes apply live to running `allowlist` proxies.
- Private, loopback, link-local and metadata addresses are refused by default. For corporate/VPN
  services, either call `sandbox_request_private_cidr` (approval-gated: project, global, or deny;
  hot-reloads live) or add explicit RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`),
  CGNAT/Tailscale (`100.64.0.0/10`) or IPv6 ULA (`fc00::/7`) ranges under `Settings › Sandbox ›
  Network › Private / VPN IP ranges (CIDR)`. Hostnames must still match the domain allowlist (via
  `sandbox_request_network` or Settings), and loopback/link-local/metadata (`127.0.0.0/8`,
  `169.254.0.0/16`, `::1`, `fe80::/10`) stay permanently blocked.
- **Sandbox-to-sandbox service links (unidirectional, single port):** when this project needs to call
  an API running inside another project's sandbox without weakening isolation or enabling `Full`
  network mode:
  1. Call `sandbox_list_links` to discover available sandbox environments and existing links.
  2. Call `sandbox_request_service_link` with `targetEnvironmentId`, `targetPort`, `alias`, and
     `reason`.
  3. After user approval, ThinkRail attaches a hardened `thinkrail-sandbox-tcp:1` bridge exposing
     **only** that port inside the source sandbox at `http://<alias>.sandbox.internal:<listenPort>`
     (`.sandbox.internal` is automatically excluded from `HTTP_PROXY` via `NO_PROXY`).
  Users can also manage links manually in `Settings › Sandbox › Service links`.
- Root (`/`) is read-only and `/tmp` is mounted `noexec`, so install custom toolchains/binaries into
  `/home/sandbox` (not `/usr/local` or `/tmp`).
- The topbar Sandbox menu opens previews as `http://p<container-port>.localhost:<ingress-port>/`. The
  ingress port is also shown in `Settings › Sandbox`.

## Lifecycle and limits

- One environment per project by default; `Per workspace` isolates one worktree, and `Shared stack`
  keeps the project grouping for microservices.
- The topbar starts, stops and reports the environment. A stopped environment keeps its volume and
  image but no CPU/RAM.
- CPU, memory, PID and disk limits are set per environment. `Settings › Sandbox` shows engine status,
  state and the ingress port.
- Fail-closed: if the sandbox is enabled and Docker or the image is unavailable, commands fail instead
  of silently running on the host. Fix the engine; do not bypass the sandbox.

## Diagnosing

- `id -u` returns `1000`; `docker` and the host home are unavailable inside.
- `Settings › Sandbox` shows the Docker engine, environments and allowlist.
- The Memory monitor shows each running environment's cgroup memory, CPU, PIDs, network and disk,
  plus the processes `ps` reports inside the container (agent, terminal, dev server, MCP, other).
- If an install fails, check the allowlist first, then restart the environment so the proxy reloads.
- A stdio MCP server needs its command and dependencies inside the container. `npx`/`npm` installs use
  the allowlist; an absolute host path outside the worktree is not available.
