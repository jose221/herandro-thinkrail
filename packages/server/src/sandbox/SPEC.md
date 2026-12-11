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
  `defaultSandboxStore`, `SandboxTarget`, `SandboxWorkspaceKind`, `SandboxEngine`,
  `SandboxContainerSpec`.
- **Allowed deps:** `persistence` (`dataDir`), `contracts`, Node `fs`/`path`/`crypto`, `Bun.spawn`, and the pi `BashOperations` type only (the agent shell adapter).
- **Forbidden:** `host`, `agent`, `workspaces`, `terminal`, `debug`; the caller supplies a
  `SandboxTarget` (project/worktree paths and kind), and the manager never resolves project state.

## Decisions

- **Optional and lazy.** `settings.enabled` false means no engine call, no container, no VM. `ensureEnvironment`
  returns `null` for `off`. Starting is idempotent and single-flight per workspace.
- **Project scope by default.** `mode: "project"` keeps one container per project and mounts the managed
  worktree root (or the project folder for the Default workspace) so sibling worktrees are visible.
  `mode: "workspace"` mounts only that worktree. `stack` records its members but the first version does not
  create a multi-project network.
- **Mounts are explicit.** The worktree/root is RW at the same absolute host path; the project `.git` is RO
  at the same path; a named volume backs `/home/sandbox`. The real home, `~/.thinkrail`, the Docker socket
  and the host `/var/run` are never mounted.
- **Hardening is not optional.** `--user 1000:1000`, `--cap-drop=ALL`, `no-new-privileges`, read-only root,
  `tmpfs` `/tmp` and PID/memory/CPU limits. In `allowlist` mode the app joins a per-environment Docker
  network and reaches the internet only through `thinkrail-sandbox-proxy`; the proxy validates HTTP
  hosts and HTTPS CONNECT targets against the environment allowlist and resolves destinations before
  connecting, refusing private/link-local addresses. `none` keeps the old isolated network. `full` is a
  direct bridge and is not recommended.
- **Ingress is a separate proxy.** Each environment gets a `thinkrail-sandbox-ingress` container with one random loopback host port. The browser names the service by container port in the Host header (`p5173.localhost:<port>` or `5173.sandbox.localhost:<port>`), or by the `/p/<port>/` path fallback; the proxy forwards HTTP and WebSocket upgrades to the app container on the environment network. The app itself is only on the internal network, so it cannot bypass ingress or egress.
- **Run targets use the same sandbox.** `RunProcessSpawn` is injected into the debug module; `mode: "run"` targets execute through `docker exec`, and debug mode fails closed when a sandbox is active because DAP/Inspector needs bidirectional stdio that the engine does not expose yet.
- **The allowlist defaults to registries and common providers.** `DEFAULT_SANDBOX_ALLOW` covers npm,
  Yarn, GitHub, PyPI, Go, crates.io and Google OAuth. **Settings › Sandbox › Network** edits the list;
  a running environment must restart before its proxy reads the new one. Package installs work through
  the proxy; `Keycloak` services in the same environment should be reached directly and excluded from
  `HTTP_PROXY` (the current `NO_PROXY` is `localhost,127.0.0.1`).
- **Fail-closed.** A missing image, missing engine or rejected mount is an error on the environment and is
  surfaced to the caller; there is no silent unsandboxed fallback.
- **Usage is cgroup-first.** `docker stats` supplies memory/CPU/PIDs/network/block. `usages(workspaceId)`
  returns only environments that are running and in scope, skipping containers that disappeared; the
  host injects that provider into the system snapshot for the Memory monitor. Per-process attribution
  inside the container is a later worker phase, so `processes` is empty for now and
  `runtimeOverheadBytes` stays 0 until the VM/runtime split is measured.
- **Persistence.** `~/.thinkrail/sandbox.json` holds settings, environments and project/workspace policies.
  Runtime state is re-read from the engine on `status`; a corrupt file falls back to disabled defaults.

## Follow-ups

- Move MCP servers and extension server halves into the container; they still run on the host.
- Add a Git broker for writable Git.
- Add DAP/Inspector stdio support so debug mode can run inside the sandbox.
- Surface denied proxy requests and per-process attribution inside the container.
- Add the New Workspace "run in sandbox" choice; Settings and the topbar are done.
