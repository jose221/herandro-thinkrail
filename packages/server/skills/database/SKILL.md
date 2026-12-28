---
name: database
description: Inspect, connect, query, explain, and troubleshoot global shared database connections (PostgreSQL, MySQL, SQL Server, SQLite, Redis), including SSH bridge connections and workspace-aware SQL generation.
---

# Database Explorer & Console

ThinkRail includes a **global shared database pool** across all projects so servers and localhost are never saturated. Always use the `db_*` tools instead of spawning ad-hoc CLI clients (`psql`, `mysql`, `sqlcmd`, `redis-cli`) when a connection can be managed in ThinkRail.

## Tools

- `db_list_connections`: list all shared global connections, engine (`postgres` | `mysql` | `mssql` | `sqlite` | `redis`), mode (`localhost` | `direct` | `ssh`), linked `sshHostAlias`, and live connection status. Never exposes passwords.
- `db_create_connection`: create or update a shared global connection (mode `localhost`, `direct`/URL, or `ssh` reusing an alias from `ssh_list_hosts`). Passwords are stored write-only in the OS keychain/secret store.
- `db_delete_connection(connectionId)`: disconnect and remove a connection profile.
- `db_test_connection(connectionId)`: test connectivity and measure round-trip latency (`ms`).
- `db_inspect_schema(connectionId, schema?)`: lazily connect if needed and inspect schemas, tables, views, columns, primary keys, foreign keys, and indexes (or Redis keyspace prefixes).
- `db_query(connectionId, sql, limit?, offset?)`: execute SQL or Redis commands over the single shared pool. Always paginate large reads (`limit`/`offset`). Records every execution into the shared console/history log.
- `db_explain(connectionId, sql, analyze?)`: inspect query plans (`EXPLAIN`, `EXPLAIN ANALYZE`, or Redis latency/stats) to measure and optimize query performance.
- `db_history(connectionId?, limit?)`: inspect recent queries executed by either the user or the agent (including `durationMs`, `rowCount`, `ok`, and `error`).
- `db_console_output(connectionId?, limit?)`: read the latest structured database console execution output (same history/error view the user sees in the Query Console **Output** tab).
- `db_disconnect(connectionId)`: close a connection pool to free server resources when finished.
- `db_open_panel`: reveal the Database Explorer panel in the active workspace.

## Workflow & Best Practices

1. **Reuse the global pool:** always call `db_list_connections` first and reuse an existing connection before creating a new one. Never open duplicate connections for the same target.
2. **SSH Bridge reuse:** when a database sits behind a remote host, call `ssh_list_hosts` first and create/use the connection with `mode: "ssh"` and `sshHostAlias` rather than hardcoding remote credentials or ad-hoc tunnels.
3. **Workspace-aware SQL:** when the user asks for a query from a controller, model, repository, or service (e.g., *"give me the users query used in the user controller"*), inspect the workspace source code AND `db_inspect_schema` first so table names, columns, joins, and parameter bindings match both the code and the live schema.
4. **Performance first:** always bound `SELECT` reads with `limit`/`offset`, and run `db_explain` when diagnosing slow queries or proposing new indexes.
5. **Respect safety & secrets:**
   - Never ask the user to paste passwords or URLs containing secrets into chat; guide them to the **Database** panel or save via write-only `password` field only when explicitly provided.
   - Explain destructive DDL/DML (`DROP`, `TRUNCATE`, broad `DELETE`/`UPDATE` without `WHERE`) clearly and confirm with the user before executing.
6. **Check console output:** when troubleshooting a failed query the user just ran, call `db_console_output` or `db_history` to read the exact SQL, timing, and database error directly.
