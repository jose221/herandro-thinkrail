---
id: submodule-web-executables
type: submodule-design
status: active
title: executables — per-file executable rules UI, settings page, and background progress bar
parent: module-web
depends-on: [module-contracts, submodule-web-store, submodule-web-panels]
---

## Responsibility

The browser surface for workspace per-file executables: event-driven store of rules, runs and output;
the Settings → Executables page (extension scan, saved/built-in rules CRUD, AI prompt-to-rules jobs,
polished run log with live status/elapsed/exit badges and terminal-styled output); the file-tree context
menu entries for files matched by executable rules (both **Run in sandbox** and **Run on host** are
always offered, with sandbox disabled when unavailable); the topbar widget that makes background runs
visible and opens their terminal; extension detection grouped by shared command so repeated commands are
not listed twice; and a dedicated run terminal tab (`exec-run:<runId>`) opened in the workbench terminal
pane for every run, titled with its host/sandbox placement, live-streaming the run output in xterm with
placement, status, elapsed and stop controls.

## Boundary

- **Owns:** `useExecutablesStore`, `ExecutablesSettings`, `ExecutablesBar`, `FileExecutablesMenuItems`,
  `ExecutableRunTerminal`, the ref-counted `useExecutablesSubscription` hook, and the `exec-run:` tab-key
  helpers (`runTerminal.ts`). It mirrors host state through `file.executables.*` WS methods and the
  `file.executables.event` channel only; run terminals are local view tabs placed through `addTerminal`
  and never attach a host PTY.
- **Public surface (barrel):** `ExecutablesBar`, `ExecutablesSettings`, `FileExecutablesMenuItems`,
  `PlacementIcon`, `RunStatusIcon`, `useExecutablesSubscription`, `useExecutablesStore`,
  `openExecutableRunTerminal`, `supportsFileExecutables`, `EXECUTABLE_RUN_TAB_PREFIX`,
  `executableRunIdFromTabKey`, `executableRunTabKey`.
- **Allowed deps:** `contracts`, `locales`, `ui`, `@/store`, `@/transport`, `@/components`, `@/chat`
  (`formatElapsed` + model picker hooks), `@/lib`, `@/panels` terminal presentation/theme helpers and
  model picker control; it presents its own UI.
- **Forbidden:** importing `server`/`shared`; running processes directly; editing `.thinkrail/debug.json`.
