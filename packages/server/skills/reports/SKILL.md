---
name: reports
description: Create, search, update, organize, illustrate with annotated/redacted captures, and export project or workspace Markdown reports to light-paper editorial PDFs inside ThinkRail Reports.
---

# ThinkRail Reports

Use ThinkRail's integrated Reports store (`report_*` tools) whenever the user asks for an audit, incident analysis, technical report, comparison, executive summary, or printable PDF document instead of scattering unmanaged `.md` files across the repository.

## Ownership & Lifecycle

- **`scope: "project"` (default):** Persists across all workspaces in the current project and is removed automatically if the project is removed.
- **`scope: "workspace"`:** Tied strictly to the active workspace/branch and deleted automatically when that workspace is deleted.

Always choose `scope: "workspace"` for branch-specific investigations or temporary QA reports, and `scope: "project"` for durable deliverables (architecture audits, release notes, client reports).

## Tools

- `report_list({ scope?, search?, tag?, sortBy?, sortOrder?, page?, pageSize? })`: Search and paginate reports. When the user says *"open/update the report about X"*, always call `report_list({ search: "X" })` first to locate its `id`.
- `report_get({ id })`: Read full Markdown content and metadata.
- `report_create({ title, content, scope?, description?, tags?, open? })`: Create and register a new report (automatically opens it in a workbench tab unless `open: false`).
- `report_update({ id, title?, description?, tags?, content? })`: Modify content, rename, or update tags.
- `report_delete({ id })`: Delete a report.
- `report_export_pdf({ id, outputRelativePath? })`: Render the report to a light-paper editorial PDF (all Mermaid diagrams, code blocks, tables, and `/api/studio-media/...` captures are styled for white paper).
- `report_open({ id })`: Open the report in a center workbench tab so the user can review it or click **Export PDF**.

## Authoring Standards

1. **Clear hierarchy:** Start with a concise executive summary (`## Executive Summary` or `## Resumen Ejecutivo`), followed by findings, evidence, tables, diagrams (`mermaid`), and prioritized next steps.
2. **Evidence with annotated captures:** Whenever UI, mobile, or API evidence strengthens the report, capture it via `media_capture_browser`, `media_capture_android`, or `media_capture_http_request`, redact secrets/PII with `media_annotate_image`, and embed it in Markdown using the returned `url`:
   ```markdown
   ![Checkout API response with redacted token](/api/studio-media/project/...)
   ```
3. **Tags & discoverability:** Always assign 2–4 concise lowercase tags (e.g. `["audit", "payments", "q4"]`) and a short `description` so the report is effortless to find later.
4. **PDF readiness:** Avoid raw inline dark-only HTML styles; standard Markdown tables, Mermaid diagrams, callouts (`> ...`), and studio media images convert cleanly to print-ready PDFs.
