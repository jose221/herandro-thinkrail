---
name: debug-and-run
description: Run, debug, break, step and inspect a ThinkRail workspace through the Run & Debug panel and debug_* tools, with the person watching the same session.
---

# Run & Debug

ThinkRail has one Run & Debug session model: the top-bar configuration picker, the **Debug** panel and the
`debug_*` tools all drive the same processes, breakpoints, call stack, variables and console. When a
person says "run it", "start debugging", "put a breakpoint here", "step", or "what is this variable",
use these tools instead of `bash`: the session is visible in their panel, and they can step alongside you.

## Launch

- `debug_state` first when you need to know the detected runtimes, the workspace configurations from
  `.thinkrail/debug.json` (or `.vscode/launch.json`), the active sessions, breakpoints and recent console
  output.
- `debug_run` runs the project without a debugger; `debug_start` starts a debug session. Both default to
  Zero-Config Auto, which picks a target from the workspace (Go, Node/Vite, Python, .NET, PHP, Rust,
  Java/Gradle and compound stacks). Pass `configId`, or `configIds` for several targets at once, and
  `currentFile` to help Auto choose.
- `debug_restart`, `debug_pause`, `debug_continue` and `debug_stop` (`stopAll: true`) control a live
  session. Never kill the debug process with `bash`.

## Breakpoints

- `debug_list_breakpoints` to read them, `debug_add_breakpoint` to add or update one (optionally with a
  `condition`), `debug_toggle_breakpoint` to enable/disable and `debug_remove_breakpoint` to remove one
  or `clearAll`. Paths are workspace-relative; the editor gutter and the Breakpoints list update
  immediately, so the person sees every change.
- To run past everything without losing the breakpoints, disable them with `debug_toggle_breakpoint`
  instead of deleting them.

## While paused

- `debug_stack_trace` for frames, then `debug_variables` with a `frameId` for scopes and their values
  (call it again with a `variablesReference` to expand an object).
- `debug_evaluate` evaluates an expression in the paused frame — use it for computed values or a REPL
  probe instead of guessing.
- `debug_step` with `over`, `into` or `out` moves execution; `debug_continue` resumes.
- `debug_state` returns the live console output (the same lines the panel shows) when you need to quote a
  log or confirm an error.

## Etiquette

- The panel is the person's view: narrate the config you started, the breakpoint you set and where the
  session paused, so they can follow along.
- Stop the session when you are done, and leave breakpoints in place unless they ask you to clean up.
