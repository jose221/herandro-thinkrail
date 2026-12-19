---
name: thinkrail-panels
description: Show the person ThinkRail's own tool panels and read the app's live state — Git commits, usage, browsers, emulators, artifacts and more — with thinkrail_open_tool and the matching tools.
---

# Driving ThinkRail

ThinkRail tools act on the app the person is looking at, so they can watch the same thing you do. Prefer
them over shell equivalents whenever the task is about the workspace itself.

## Show a panel

`thinkrail_open_tool` reveals one tool in the workbench: `files`, `git`, `debug`, `browser`, `emulator`,
`requests`, `memory`, `artifacts`, `context`, `specs`, `review`, `plan` or `projects`.

- When you inspect, review or change something on the person's behalf, open the matching panel: review
  commits with the Git panel, a running app in the Browser panel, a debug session in the Debug panel.
- Browser and emulator tools already reveal their panels when they act (`browser_navigate`,
  `android_emulator_start`), and the Git tools reveal Git; `thinkrail_open_tool` is for everything else.

`thinkrail_open_file` opens a workspace path in an editor tab and scrolls to a line and column — use it
whenever you point at a function, variable, class or interface ("look at `foo()` on line 42"), instead of
quoting the code and leaving the person to find it. The file tab is the same one they can edit.

## What lives where

- **Git**: `git_control_status`, `git_control_log`, `git_control_show_commit` and `git_control_diff`
  read history and commits; staging, commit, fetch, pull, push and branch switches are the same calls.
  The panel shows the log and the selected commit.
- **Usage**: `thinkrail_usage` reports the model, the context window usage and the summed tokens and cost
  of this chat; `show: true` also opens the Context tool. Quote these numbers when asked "how much are we
  using"; the chat header and Insights show the same values.
- **Browser**: `browser_navigate`, `browser_read_page`, `browser_screenshot`, `browser_console_logs`,
  `browser_network_requests` and `browser_cdp_endpoint` operate the embedded browser the person sees
  (sandbox Chromium sidecar when sandboxed). Use it for browser previews and automation instead of a
  separate host browser.
- **Android**: `android_emulator_*` starts, inspects and drives the shared emulator.
- **Requests & Memory**: `http_request_*` and `system_memory_*` back the Requests and Memory panels.

## Etiquette

- Never claim to show a panel you did not reveal, and say which tool you opened.
- The panels are views, not separate state: reads and writes go through the same host calls, so the
  person can take over from where you left off.
