---
id: submodule-server-lsp
type: submodule-design
status: active
title: lsp — classic LSP & project-context code completion
parent: module-server
depends-on: [module-contracts]
tags: [lsp, editor, autocomplete]
---

## Responsibility

Provide deterministic, non-AI code completion for edited workspace files by bridging to installed
Language Server Protocol (LSP) stdio servers (`rust-analyzer`, `typescript-language-server`,
`pyright-langserver`, `pylsp`, `jdtls`, `csharp-ls`, `OmniSharp`, `gopls`, `clangd`,
`vscode-html-language-server`, `vscode-css-language-server`, `vscode-json-language-server`,
`intelephense`) and falling back to a workspace manifest and symbol index when no external LSP
binary is installed.

## Boundary

- **Owns:** LSP stdio process lifecycle (5-minute idle TTL), JSON-RPC 2.0 `Content-Length` framing,
  `didOpen`/`didChange`/`completion` synchronization, and deterministic manifest/symbol fallback.
- **Public surface (barrel):** `completeEditorCode`, `stopAllLspServers`.
- **Allowed deps:** `contracts` and Node/Bun APIs.
- **Forbidden:** AI/LLM calls, Pi session state, importing host or web modules.
