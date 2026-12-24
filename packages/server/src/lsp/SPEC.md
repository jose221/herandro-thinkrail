---
id: submodule-server-lsp
type: submodule-design
status: active
title: lsp — LSP-backed code navigation & completion with a workspace-index fallback
parent: module-server
depends-on: [module-contracts, submodule-server-search]
tags: [lsp, editor, autocomplete, navigation]
---

## Responsibility

Provide deterministic, non-AI code intelligence for edited workspace files by bridging to installed
Language Server Protocol (LSP) stdio servers (`rust-analyzer`, `typescript-language-server`,
`pyright-langserver`, `pylsp`, `jdtls`, `kotlin-language-server`, `csharp-ls`, `OmniSharp`, `gopls`,
`clangd`, `sourcekit-lsp`, `ruby-lsp`, `solargraph`, `vscode-html-language-server`,
`vscode-css-language-server`, `vscode-json-language-server`, `intelephense`): completion, go to
definition, find references, go to implementations and hover. When no server binary is installed for a
language, the same calls answer from the workspace symbol index (`search`), so every supported language
still navigates instead of failing silently.

## Boundary

- **Owns:** LSP stdio process lifecycle (5-minute idle TTL, one process per `workspace::language`, at
  most four live processes with oldest-first eviction), JSON-RPC 2.0 `Content-Length` framing,
  `didOpen`/`didChange` synchronization, the navigation request/response mapping (LSP 0-based
  positions ↔ one-based wire positions, `Location`/`LocationLink` → `IdeLocation`, hover markups →
  markdown), and the index fallback for every navigation call.
- **Public surface (barrel):** `completeEditorCode`, `diagnoseEditorCode`, `findEditorDefinition`, `findEditorReferences`,
  `findEditorImplementations`, `editorHover`, `resolveDocumentLinks`, `stopAllLspServers`, `setDiagnosticsPublisher`,
  `getRunningLspKeys`, `listLspCatalog`, `listLspCatalogResolved`, `installLspServer`, `uninstallLspServer`, `resolveLspBinary`,
  `clearCodeIndex`, `closeAllIndexDbs`, `ensureWorkspaceIndexed`, `getCodeIndexStatus`, `getCodeIndexUsage`,
  `reindexWorkspaceFile`, `removeProjectFromCodeIndex`, `runWorkspaceIndex`, `setCodeIndexStatusPublisher`, `startAllProjectsIndexing`,
  `NavigationInput`, `LspSandboxContext`.
- **Allowed deps:** `contracts`, `search` (the shared symbol index used as fallback), `git` (its file
  list), `bun:sqlite`, Node/Bun APIs.
- **Forbidden:** AI/LLM calls, Pi session state, importing host or web modules, or storing raw source
  file contents inside the index.
- **Code & library index:** compact WAL-mode `bun:sqlite` databases live under
  `~/.thinkrail/code-index/` (`projects/<hash>.db` per workspace, `libs/<key>.db` deduplicated across
  projects). Each connection caps its SQLite cache at ~2 MB with `mmap_size = 0` and closes after idle
  timeout; each project DB caps at 32 MB (signatures/types/members only, no source code). Re-indexed
  incrementally in background on startup and file save, and deleted (with orphan library pruning) when
  a project/workspace is removed or cleared from Settings.
- **Sandbox:** a caller that knows the workspace runs in a container passes `LspSandboxContext`; the
  server then starts as `docker exec -i -w <workspaceRoot> <container> <server>` and initializes with
  `processId: null`. Command resolution still prefers the project's `node_modules/.bin`; a bare command
  is left to the container PATH, and a missing server starts no process so the index fallback answers.

## Efficiency

A server starts only when a request needs it, is reused for the workspace's session, and is killed by
its idle TTL or by eviction. Requests carry timeouts (completion 2.5 s, navigation 6 s, initialize
45 s) so a wedged server can never hang the editor. Completion never blocks on a cold LSP start:
while an LSP initializes in the background, `completeEditorCode` answers immediately from the
on-demand workspace type/member & scope fallback (`workspaceTypes.ts` + `fallback.ts`), which infers
local variables, multi-line parameters, `foreach`/`out var` types, chained receivers, partial/impl/
receiver merges, inheritance, and observed member usages across all supported languages with
mtime-cached in-memory snapshots. Nothing is precomputed: `ide.definition`, `ide.references`,
`ide.implementations` and `ide.hover` are issued when the user hovers, clicks or opens the references
lens, and the index fallback reuses the mtime-cached, in-memory index from `search`. Dropping every
language server still leaves a working IDE.
