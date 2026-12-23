---
name: runs
description: Create, update, inspect logs, and execute reusable private .sh scripts (Ejecuciones) with .env configuration, optional params.json dynamic forms, and sub-scripts. Always ask for user confirmation before mutating or executing, and never write secrets into .env.
---

# Ejecuciones (Runs)

Each execution is stored privately under `<dataDir>/runs/` (never inside git repositories) and consists of:
- `script.sh`: main executable POSIX/Bash script (`#!/usr/bin/env bash` + `set -euo pipefail`).
- `.env`: per-run `KEY=VALUE` variables inherited by `script.sh` and every sub-script.
- `params.json` (optional): dynamic parameter form (`fields` with `key`, `title`, `type`, `placeholder`, `example`, `defaultValue` which may be `null`, `options`, `required`) and optional `subScriptField`.
- `subscripts/*.sh` (optional): sub-scripts that inherit the parent `.env`.
- `history.json`: last 20 executions with redacted input params, exit code, duration, and stdout/stderr logs.

## Tools

- `runs_list`: list project + global runs and existing tags.
- `runs_get`: read `script.sh`, `params.json`, sub-scripts, and redacted `.env`.
- `runs_logs`: inspect past runs (inputs, exit code, duration, stdout/stderr) to verify success or diagnose failures.
- `runs_create` / `runs_update`: save a run (**always requires user confirmation**).
- `runs_update_env`: update `.env` with **non-sensitive values only** (**always requires user confirmation**).
- `runs_delete`: delete a run (**always requires user confirmation**).
- `runs_execute`: execute a run or sub-script (**always requires user confirmation**; highlight when `environment === "host"`).

## Safety Rules

1. Default to `environment: "sandbox"` unless the task genuinely needs host resources.
2. Never put passwords, tokens, API keys, or personal credentials in `script.sh` or `.env`. Leave sensitive placeholders empty with a comment so the user fills them manually in the UI.
3. Read parameters as environment variables (`"$KEY"`), never via raw string substitution.
4. Always inspect `runs_logs` after executing or when troubleshooting a failure.
