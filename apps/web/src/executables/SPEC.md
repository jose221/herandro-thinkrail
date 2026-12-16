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
the Settings → Executables page (extension scan, saved/built-in rules CRUD, AI prompt-to-rules jobs, run
log); the file-tree context menu entries for files matched by executable rules; and the topbar widget
that makes background runs visible and opens their output.

## Boundary

- **Owns:** `useExecutablesStore`, `ExecutablesSettings`, `ExecutablesBar`, `FileExecutablesMenuItems`
  and the `useExecutablesSubscription` hook. It mirrors host state through `file.executables.*` WS
  methods and the `file.executables.event` channel only.
- **Public surface (barrel):** `ExecutablesBar`, `ExecutablesSettings`, `useExecutablesSubscription`,
  `useExecutablesStore`, `supportsFileExecutables`.
- **Allowed deps:** `contracts`, `locales`, `ui`, `@/store`, `@/transport`, `@/components`, `@/chat`
  (model picker hooks), `@/panels` shared dialogs never imported; it presents its own UI.
- **Forbidden:** importing `server`/`shared`; running processes directly; editing `.thinkrail/debug.json`.
