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
  `tmpfs` `/tmp`, PID/memory/CPU limits and `--network=none` in this first engine. Network allowlist,
  ingress/egress proxies and a Git broker are later phases; until they exist the environment deliberately
  has no network.
- **Fail-closed.** A missing image, missing engine or rejected mount is an error on the environment and is
  surfaced to the caller; there is no silent unsandboxed fallback.
- **Usage is cgroup-first.** `docker stats` supplies memory/CPU/PIDs/network/block; per-process attribution
  inside the container is a later worker phase, so `processes` is empty for now and `runtimeOverheadBytes`
  stays 0 until the VM/runtime split is measured.
- **Persistence.** `~/.thinkrail/sandbox.json` holds settings, environments and project/workspace policies.
  Runtime state is re-read from the engine on `status`; a corrupt file falls back to disabled defaults.

## Follow-ups

- Move the agent's bash/file execution into the container (worker or `BashOperations`) before calling the
  feature a security boundary. This module alone does not sandbox the in-process agent.
- Add an egress/ingress proxy and a Git broker; only then enable `allowlist` network modes and writable Git.
- Add cgroup/worker process metrics to the Memory monitor.
- Add the Settings/New Workspace/topbar UI and the RPC methods in `contracts`.
