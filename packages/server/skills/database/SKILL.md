---
name: database
description: Inspect, connect, query, explain, diff schemas, sample tables safely, save reusable queries, and troubleshoot global shared database connections (PostgreSQL, MySQL, SQL Server, SQLite, Redis) across host and sandboxed workspaces.
---

# Database Explorer & Console

ThinkRail includes a **global shared database pool** running on the **ThinkRail Host**.

> **Important for Sandboxed Workspaces:** Even when the workspace shell/sandbox cannot reach `localhost:5432`, `3306`, `1433`, or `6379` on the user's machine, the `db_*` tools execute on the ThinkRail Host and **can** reach local, direct, and SSH-bridged databases directly. Always prefer `db_*` tools over claiming localhost ports are unreachable or spawning ad-hoc CLI clients (`psql`, `mysql`, `sqlcmd`, `redis-cli`).

## Tools

- `db_list_connections`: list shared global connections, engine, mode (`localhost` | `direct` | `ssh`), environment (`local` | `dev` | `staging` | `prod`), `readOnly` flag, linked `sshHostAlias`, and live status. Never exposes passwords.
- `db_detect_project_config`: scan `.env`, `application.yml`/`properties`, and `docker-compose.yml` for database metadata (engine, host, port, db name, username) without exposing passwords.
- `db_create_connection`: create or update a connection (supports `environment` and `readOnly`). Passwords are stored write-only in the OS keychain/secret store.
- `db_delete_connection(connectionId)`: disconnect and remove a connection profile.
- `db_test_connection(connectionId)`: test connectivity and measure latency (`ms`).
- `db_inspect_schema(connectionId, schema?, compact?)`: lazily connect and inspect schemas, tables, views, columns, PKs, FKs, and indexes. **Use `compact: true` for large databases** to save context tokens.
- `db_sample_table(connectionId, table, schema?, limit?)`: inspect columns, foreign keys, and up to 25 sample rows in one call with automatic redaction of sensitive columns (`password`, `token`, `secret`, `hash`, `api_key`).
- `db_query(connectionId, sql, limit?, offset?, dryRun?)`: execute SQL or Redis commands over the shared host pool. Respects `readOnly` connections. Use **`dryRun: true`** on DML/DDL migrations to validate syntax inside `BEGIN ... ROLLBACK` without committing changes.
- `db_schema_diff(sourceConnectionId, targetConnectionId, schema?)`: compare two connections (e.g. Local vs Staging/VPS) and return table/column diffs plus suggested migration SQL.
- `db_explain(connectionId, sql, analyze?)`: inspect query execution plans and measure performance.
- `db_list_saved_queries(connectionId?, search?)` / `db_save_query(...)`: read or save reusable queries (supports `{{param}}` placeholders).
- `db_history(connectionId?, limit?)` / `db_console_output(connectionId?, limit?)`: inspect recent queries, timings, row counts, and exact errors.
- `db_disconnect(connectionId)` / `db_open_panel`: manage pools or open the Database Explorer panel.

## Workflow & Safety

1. **Reuse & bridge first:** Call `db_list_connections` before anything else (and `db_detect_project_config` when setting up a repo).
2. **Respect `readOnly` & `prod`:** Never modify a `prod` database without explicit confirmation from the user. Test DDL/DML changes with `dryRun: true` first.
3. **Save tokens:** Use `compact: true` on `db_inspect_schema` and `db_sample_table` for focused table exploration.
4. **Workspace-aware SQL:** Cross-check repo entities/migrations (Flyway, Prisma, JPA, SQL) with live `db_inspect_schema` so queries match reality.
5. **Embed evidence:** When producing a Report or Presentation, summarize query insights/diffs clearly and link them into Studio deliverables.
