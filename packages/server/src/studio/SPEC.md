---
id: submodule-server-studio
type: submodule-design
status: active
title: Server studio module — project/workspace reports, presentations, and annotated media
parent: module-server
tags: [studio, reports, presentations, media]
---

## Responsibility

Owns persistent storage, search, pagination, media capture/annotation, HTTP request visual cards, and
PDF/PPTX export for ThinkRail Studio artifacts:

- **Reports** (`.md` documents with metadata, tags, timestamps, and editorial PDF export)
- **Presentations** (`.deck.json` 16:9 slide decks with themes, transitions, charts, tables, SVG,
  sandboxed iframes, 2D canvas draw commands, and real `.pptx` / PDF export)
- **Media assets** (browser/Android/HTTP request captures and annotated/cropped/redacted PNGs served
  over `/api/studio-media/...`)

## Lifecycle invariant

Every resource belongs strictly to either `scope: "project"` (under `<dataDir>/studio/projects/<hash>`)
or `scope: "workspace"` (under `<dataDir>/studio/workspaces/<hash>`).

- Deleting a workspace removes `<dataDir>/studio/workspaces/<hash>` (`removeWorkspaceStudioData`).
- Removing/closing a project removes `<dataDir>/studio/projects/<hash>` (`removeProjectStudioData`).

## Public surface

Exported exclusively through `index.ts`.
