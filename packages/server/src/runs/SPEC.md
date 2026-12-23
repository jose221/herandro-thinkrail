---
id: submodule-server-runs
type: submodule-design
status: active
title: runs — private reusable .sh scripts with .env, optional .json parameter forms, and run history
parent: module-server
depends-on: [module-contracts]
tags: [runs, scripts, automation]
---

## Responsibility

Manage private reusable `.sh` script executions stored under `<dataDir>/runs/` (never inside user git
repositories). Each execution owns one `script.sh`, one `.env` file, an optional `params.json`
schema (driving a dynamic parameter form and optional sub-scripts), optional `subscripts/*.sh` that
inherit the parent `.env`, and a bounded run history (last 20 runs with redacted inputs and logs).

## Boundary

- **Owns:** `RunsStore` (disk persistence, `.env` parsing, secret redaction, history pruning) and
  `RunsManager` (validation, safe execution in `sandbox` or `host`, live stdout/stderr streaming,
  cancellation, and history recording).
- **Public surface (barrel):** `RunsStore`, `RunsManager`, `parseEnvText`, `redactEnvText`,
  `defaultRunsStore`, `validateRunParams`.
- **Allowed deps:** `contracts`, `persistence`, `log`, Node `fs`/`path`/`crypto`, `Bun.spawn`, and
  injected callbacks for sandbox execution, event publishing, and AI draft generation.
- **Forbidden:** raw shell interpolation of user parameters, leaking secret parameter values into
  history/logs/AI tool responses, writing run definitions inside user git checkouts.

## Get right

- Store global runs under `<dataDir>/runs/global/<id>/` and project runs under
  `<dataDir>/runs/projects/<safeProjectId>/<id>/`.
- Inject `.env` values and form parameters exclusively as environment variables to the spawned bash
  process (or `docker exec -e` in sandbox mode), never by string-replacing inside `script.sh`.
- Sub-scripts live inside `subscripts/` and always inherit the parent run's `.env` and form vars.
- Secret fields (`type: "secret"`) are masked as `"***"` in `paramsSummary` and history records.
- Bound history to the last 20 runs per execution and 64 KiB of combined stdout/stderr per run.
-AI-assisted edits to `.env` are explicitly constrained to non-sensitive values; the user can edit
  the full `.env` manually at any time.
