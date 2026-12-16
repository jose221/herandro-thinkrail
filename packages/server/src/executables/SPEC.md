---
id: submodule-server-executables
type: submodule-design
status: active
title: executables — per-file executable rules, background runner and AI analysis
parent: module-server
depends-on: [module-contracts, submodule-server-persistence, submodule-server-fs, submodule-server-debug]
---

## Responsibility

Run one workspace file with a configured command based on its extension or a path regex, without adding
entries to `.thinkrail/debug.json` (which owns servers/compilers/DAP targets). It owns:

- The saved rule catalog at `.thinkrail/executables.json` plus built-in default rules for common script
  extensions (`.js/.mjs/.cjs/.ts/.mts/.cts/.py/.sh/.bash/.zsh/.rb/.php/.pl/.lua/.go/.rs`).
- Extending/overriding rules from user input or an AI prompt, validating regex and command templates.
- Scanning the workspace for extensions (respecting `.gitignore` via the search file list; never reading
  every file) and reporting which are runnable out of the box, which are covered by built-in rules, and
  which are not executable (e.g. `.css`) so the UI can ask for a command/model.
- Running a matched command in the background on the host or inside the active sandbox, with per-run
  output streams, exit codes, cancellation, and `FileExecutableEvent` pushes.
- The AI prompt-to-rules flow: a single-shot completion (or ACP one-shot) produces the model selection
  and the host can also run an agentic flow with read-only ThinkRail tools (`read`/`grep`/`find`/`ls`)
  so the model inspects structure without per-file token cost.

## Boundary

- **Owns:** rule persistence and normalization, command template rendering (`{{file}}`, `{{dir}}`,
  `{{name}}`, `{{stem}}`, `{{ext}}`, `{{absFile}}`), extension regex matching, workspace extension
  scanning, background process lifecycle and output buffers, AI prompt parsing/normalization, and
  `FileExecutableEvent` publishing.
- **Public surface (barrel):** `listFileExecutionContext`, `createFileExecutableRule`,
  `updateFileExecutableRule`, `deleteFileExecutableRule`, `setFileExecutableRules`,
  `detectWorkspaceExecutables`, `matchFileExecutables`, `runFileExecutable`, `stopFileExecutable`,
  `clearFileExecutableOutput`, `runFileExecutableAnalysis`, `startFileExecutableAnalysisJob`,
  `cancelFileExecutableAnalysisJob`, `setFileExecutablePublisher`, `setFileExecutableEnvironmentResolver`,
  `setFileExecutableSpawnResolver`, `setFileExecutableAnalysisRunner`, `removeWorkspaceFileExecutables`,
  `environmentFor`, `builtinFileExecutableRules`, `FILE_EXECUTABLES_REL_PATH`.
- **Allowed deps:** `contracts`, `persistence` (workspace lookup), `fs` (`resolveWorktreeFile`,
  `workspaceRelativePath`, `writeWorktreeFile`), `search` (root file list / ignored dirs),
  `debug` (`DebugEnvironmentInfo`/sandbox spawn seam pattern only), `agent`? **No** — AI one-shot is
  injected through the host (`setFileExecutableAnalysisRunner`) so this module never imports `agent`.
  Node `crypto`/`fs`/`path`, `Bun.spawn`.
- **Forbidden:** `host`; importing `agent` or `acp` values directly (the host injects the analysis runner);
  mutating `.thinkrail/debug.json`.
