---
title: "Debug, Android Emulator, Browser, SSH & ACP Agents"
slug: workbench-tools
order: 3
description: "How to enable, configure, and operate the multi-framework debugger, Android emulator, integrated browser, credential-free SSH broker, and ACP agents."
---

Herandro ThinkRail includes native run, debug, mobile, web, and remote-server tools directly in the workbench. Here is what stays active by default, what starts on demand, and how to configure each tool.

## 1. Zero-Config Multi-Framework Run & Debug

- **Status:** Always active by default in every project (no manual setup required).
- **Auto-detection:** Scans your workspace for Go, React, Vite, Python, .NET Core, PHP (Xdebug), Rust, and Java/Gradle. When a project combines multiple stacks (for example, a Go backend + React/Vite frontend + Android app), it automatically synthesizes a compound **`All: ...`** target in the top bar.
- **Debug Pane:**
  - **Resizable** sidebar (drag the divider) for **Breakpoints** and **Call Stack**.
  - Interactive **Variables**, **Watch**, and **Console** REPL tabs.
- **AI Control:** The agent has dedicated tools (`debug_state`, `debug_run`, `debug_start`, `debug_config_create`, `debug_config_update`, `debug_config_delete`, `debug_stop`, `debug_restart`, `debug_add_breakpoint`, `debug_toggle_breakpoint`, `debug_remove_breakpoint`, `debug_continue`, `debug_pause`, `debug_step`, `debug_stack_trace`, `debug_variables`, `debug_evaluate`) synced live with the top bar and editor. The agent can build and maintain `.thinkrail/debug.json` from workspace analysis, launch one target, several (`configIds`) or all runnable targets (`all: true`), and knows which run commands execute on the host vs inside the active sandbox.

## 2. Android Emulator

- **Activation:** On demand from the **Emulator** panel in the right sidebar (or when the AI calls `android_emulator_start`). Uses your existing Android SDK and AVDs, and stops automatically after **30 minutes of inactivity** by default (configurable in the floating settings modal).
- **Settings (persisted automatically):**
  - **AVD:** Pick any installed virtual device.
  - **Performance mode:** `Low resources` (`eco`), `Efficient` (`balanced`, default), or `Performance` (`-gpu host` with fast refresh). Switch live without restarting.
  - **Display:** `Embedded` inside the panel, or `Native GPU Window` on macOS for zero-compression fluency.
  - **Port forwarding (`adb reverse`):** Forward local dev ports (such as `8081` for Metro or `5173` for Vite) in one click.
- **Interaction & Logcat:**
  - Tap, swipe, and **type directly with your physical keyboard** on the embedded screen (`Enter`, `Backspace`, `Escape` → `back`).
  - Live **Logcat** console at the bottom with level filters (`ALL`, `V`, `D`, `I`, `W`, `E`), search, auto-scroll, and **Ask AI**.
  - The AI can use `android_emulator_ui_hierarchy` (`uiautomator dump`) to inspect exact coordinates before tapping, plus `android_emulator_reverse`, `android_emulator_clear_logs`, `android_emulator_launch_app`, and `android_emulator_current_activity`.

## 3. Integrated Browser

- **Status:** Always available from the right sidebar (**Browser**).
- **Usage:** Open local (`http://localhost:...`) or remote URLs alongside your code and debugger to inspect visual changes, console logs, and network requests without leaving the workbench. The AI and ACP chats drive and inspect it via `browser_*` tools (preferring the integrated browser over a host browser), Playwright/Puppeteer automation can connect through `browser_cdp_endpoint`, and the sandbox runs Chromium in its own sidecar. You can pop it out into a dedicated window or fullscreen modal.

## 4. ACP Agents (Antigravity, Droid & compatible)

- **Status:** Optional; configured in **Settings → ACP**.
- **Setup:**
  1. Use the visual form or JSON editor to **Add**, **Edit**, **Enable/Disable**, or **Remove** ACP clients.
  2. Click **Test command** to verify the adapter.
  3. Click **Sign in**: ThinkRail displays live **OAuth authentication URLs** and verification codes inline.
  4. Use **List models** to discover models exposed by the adapter and **Sign out** when you need to revoke credentials.
- **Isolation:** ACP chats keep their own sessions, transcripts, and model picker separate from `pi`.

## 5. Credential-Free SSH Broker & Local Tunnels

- **Status:** Available from the **SSH** panel in the right sidebar.
- **Zero-credential AI access:** Store host passwords or key passphrases write-only in your OS Keychain (`thinkrail-ssh`). The AI sees only host **aliases** and redacted output (`[REDACTED]`), never raw IPs, passwords, or private keys.
- **Per-host policies:** Gate every `ssh_exec` call with `readonly` (strict allow-list), `ask` (interactive approval prompt), or `auto`, with a full JSONL audit log.
- **Loopback tunnels:** Launch auto-reconnecting `-L` port forwards and `-D` SOCKS5 proxies bound strictly to `127.0.0.1`.
