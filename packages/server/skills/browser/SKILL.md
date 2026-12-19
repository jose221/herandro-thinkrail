---
name: browser
description: Inspect local dev servers and pages in ThinkRail's embedded browser when the user asks to open, preview, check or automate a web UI.
---

# Embedded browser

The workspace **Browser** panel renders pages in an isolated Chromium the agent and the person share. When
the workspace is sandboxed, that Chromium runs in the sandbox's own sidecar container; the panel and the
tools still point at the same live tab.

Always prefer these tools for browser work — opening/previewing a page, checking a UI, taking screenshots,
reading console/network errors, clicking/testing a flow or driving browser automation:

- `browser_navigate` opens a page, `browser_open_tab`, `browser_close_tab` and `browser_select_tab` manage
  tabs, and `browser_status` reports tabs, engine state and detected local ports.
- `browser_read_page` fetches a page from the host as text without executing scripts.
- `browser_screenshot`, `browser_console_logs`, `browser_network_requests` and `browser_storage` show the
  person exactly what is happening; `browser_get_elements`, `browser_click`, `browser_type`,
  `browser_press_key`, `browser_set_viewport` and `browser_highlight` drive/inspect it.
- Do **not** launch Playwright/Puppeteer, Chrome, a host browser window or another browser MCP for tasks
  these tools cover. The integrated browser is what the person is watching; a separate host browser is
  invisible in ThinkRail.

## Browser automation

When a project or the user needs Playwright/Puppeteer automation, run it against the integrated browser:

- Call `browser_cdp_endpoint` to get the loopback CDP HTTP endpoint (`httpUrl`) and
  `chromium.connectOverCDP(endpoint.httpUrl)` (or Puppeteer `connect({ browserURL })`). Reuse the existing
  context/page when possible so the person sees the run in the Browser panel.
- In sandboxed commands, executables and playwright MCP servers, ThinkRail injects
  `THINKRAIL_BROWSER_CDP_URL` and `PLAYWRIGHT_MCP_CDP_ENDPOINT` pointing at the sandbox Chromium sidecar,
  plus `CHROME_BIN`/`PUPPETEER_EXECUTABLE_PATH` for a system Chromium. Use them instead of starting a new
  browser outside the sandbox.
- If a page refuses framing, say so and offer the equivalent HTTP request instead.

Start with `browser_list_ports`/`browser_status` before guessing a local URL (`:3000`, `:5173`, `:8000`,
or the port the person mentioned). Navigate only `http`/`https`. Defer destructive form submissions to the
person. The panel is resumed/revealed by `browser_navigate` and `browser_open_tab`; leave it showing the
page when you finish.
