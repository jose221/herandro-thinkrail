---
name: visual-captures
description: Capture screenshots from ThinkRail's Browser, Android Emulator, and HTTP Request history, then crop, annotate with arrows/highlights/freehand/text, and redact sensitive data for chat, Markdown/PDF reports, and presentations.
---

# Visual Captures, Annotation & Redaction

Use ThinkRail's `media_*` tools whenever visual evidence from the Browser, Android Emulator, or HTTP Requests is needed in the chat, a Markdown/PDF Report, or a Presentation.

## Tools

- `media_list({ scope?, search?, source? })`: Browse existing project/workspace captures (`browser`, `android`, `http-request`, `upload`, `annotated`).
- `media_capture_browser({ title, scope?, fullPage?, tags?, notes?, operations? })`: Capture the live integrated Chromium browser tab and optionally crop/redact/annotate in one step.
- `media_capture_android({ title, scope?, tags?, notes?, operations? })`: Capture the running Android Emulator screen and optionally crop/redact/annotate in one step.
- `media_capture_http_request({ title?, scope?, historyId?, method?, url?, status?, statusText?, durationMs?, requestHeaders?, requestBody?, responseHeaders?, responseBody?, redactHeaders?, redactPatterns?, theme?, tags? })`: Render a crisp visual PNG card of an HTTP request and response with automatic credential redaction (`Authorization`, `Cookie`, `X-Api-Key`, etc.).
- `media_annotate_image({ mediaId, scope?, title?, tags?, notes?, operations })`: Apply visual edits to any saved media asset and save the annotated PNG:
  - `crop`: `{ kind: "crop", x, y, width, height }` (normalized `0..1`)
  - `redact`: `{ kind: "redact", x, y, width, height, style: "pixelate"|"solid"|"blur", label? }`
  - `rect`: `{ kind: "rect", x, y, width, height, color?, badge?, note? }`
  - `ellipse`: `{ kind: "ellipse", x, y, width, height, color?, note? }`
  - `arrow`: `{ kind: "arrow", x1, y1, x2, y2, color?, label? }`
  - `freehand`: `{ kind: "freehand", points: [{ x, y }, ...], color?, strokeWidth? }`
  - `text`: `{ kind: "text", x, y, text, color?, backgroundColor?, fontSize? }`
- `media_delete({ id })`: Remove a stored media asset.

## Best Practices

1. **Always protect secrets & PII:** Before inserting any Browser, Android, or HTTP capture into a report or presentation, redact emails, tokens, passwords, account IDs, or API keys using `redact` operations (or `redactHeaders`/`redactPatterns` for HTTP captures).
2. **Crop to the signal:** Remove empty chrome or unrelated panels with `crop`, then point out the exact defect or feature with an `arrow` + `label` or numbered `rect`.
3. **Embed via Studio URL:** Every `media_*` tool returns an asset with `url` (`/api/studio-media/...`):
   - In **Reports (`.md` / PDF)**: `![Description](/api/studio-media/...)`
   - In **Presentations**: `{ type: "image", src: "/api/studio-media/...", mediaId: asset.id, ... }`
4. **Scope awareness:** Use `scope: "project"` when embedding in a project-level report or presentation, and `scope: "workspace"` for workspace-scoped artifacts so deletions stay consistent.
