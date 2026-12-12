---
id: submodule-server-debug
type: submodule-design
status: active
title: debug — workspace Run & Debug engine (DAP + V8 Inspector + DBGp)
parent: module-server
depends-on: [module-contracts, submodule-server-persistence, submodule-server-fs]
---

## Responsibility

Workspace-scoped Run and Debug execution: reading/writing `.thinkrail/debug.json` (with `.vscode/launch.json`
fallback), automatically discovering runnable/debuggable workspace targets (`.NET Core`, `PHP`, `TypeScript`,
`Node`/`Bun`, `Python` with `.venv`/`venv` auto-detection, `Go`, `Rust`, `Java`/`Kotlin`, `Ruby`),
detecting installed host runtimes and debuggers, resolving a dynamic "Current File" launch target,
managing per-workspace breakpoints, and driving live debug sessions over:

- Built-in **V8 Inspector (CDP)** driver for `typescript`, `bun`, and `node`.
- Built-in **Xdebug DBGp** driver for `php` (launch and attach/listen on port 9003).
- Standard **Debug Adapter Protocol (DAP)** client for `dotnet` (`netcoredbg` with automatic `dotnet build`),
  `python` (`debugpy`), `go` (`dlv dap`), `rust`/`lldb` (`lldb-dap`/`codelldb`), `ruby` (`rdbg`), `java`,
  and any user-configured `adapterCommand`.

## Boundary

- **Owns:** configuration persistence in `.thinkrail/debug.json`, dynamic workspace target discovery,
  debugger binary detection, breakpoint registry per workspace, active run/debug process lifecycle,
  DAP stdio/TCP client, V8 Inspector driver, PHP Xdebug DBGp driver, and normalized `DebugEvent`
  emission via an injected publisher.
- **Public surface (barrel):** `listDebugState`, `resolveWorkspaceAutoDebug`, `saveDebugConfigs`, `listDebugBreakpoints`,
  `setDebugBreakpoints`, `runWorkspaceTarget`, `startDebugSession`, `stopDebugSession`,
  `restartDebugSession`, `continueDebugSession`, `pauseDebugSession`, `stepOverDebugSession`,
  `stepIntoDebugSession`, `stepOutDebugSession`, `getDebugStackTrace`, `getDebugScopes`,
  `getDebugVariables`, `evaluateDebugExpression`, `removeWorkspaceDebugSessions`,
  `closeAllDebugSessions`, `setDebugPublisher`, `setRunSpawnResolver`, `setDebugSandboxResolver`.
- **Allowed deps:** `contracts`, `persistence` (workspace lookup), `fs` (`resolveWorktreeFile`,
  `workspaceRelativePath`, `writeWorktreeFile`), `log`, `@thinkrail/shared/codedError`, Node
  `crypto`/`fs`/`net`/`path`, `Bun.spawn`/`Bun.which`, `WebSocket`.
- **Forbidden:** `host`, `agent`, sibling tools; no WebSocket client types cross this boundary.
- **Host seams:** `setRunSpawnResolver(workspaceId)` returns a `RunProcessSpawn` for sandbox-backed
  run targets or `null` for the host. `setDebugSandboxResolver(workspaceId)` returns the environment's
  container, ingress port and a `DebugProcessSpawn`. DAP adapters and the Node/Bun V8 Inspector run
  through it (`docker exec -i`); Inspector WebSocket URLs are rewritten to the environment ingress,
  which routes `ws://p<port>.localhost:<ingress>`. TCP DAP adapters reach their container port through
  a `127.0.0.1` bridge. PHP DBGp (raw TCP callback into the host) still fails closed.
