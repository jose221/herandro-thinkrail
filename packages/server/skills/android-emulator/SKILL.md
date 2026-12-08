---
name: android-emulator
description: Control ThinkRail's optional local Android emulator for requested Android testing.
---

# Android emulator

Use the `android_emulator_*` tools only when the user asks to inspect or operate an Android emulator.
They control the ThinkRail-managed AVD and never expose a general shell or arbitrary ADB command.

- Check `android_emulator_status` and `android_emulator_list_avds` first. If the Android SDK or emulator
  executable is unavailable, report that clearly. Do not install the SDK, create an AVD, or start an
  emulator unless the task calls for it.
- Start only an AVD returned by `android_emulator_list_avds`, and only to fulfill the user's request.
  When the user asks to see something in the emulator without naming a specific device or mode, omit
  `avdName`, `performanceMode`, and `displayMode` so `android_emulator_start` uses the user's last
  saved configuration (and automatically reveals the emulator panel).
  You can optionally pass `performanceMode` (`"eco"`, `"balanced"`, or `"performance"`) and `displayMode`
  (`"embedded"` or `"native"`), or switch performance live with `android_emulator_set_performance`.
  Startup returns promptly; check status again until it reports `running`.
- Prefer `android_emulator_ui_hierarchy` (`uiautomator dump`) to inspect element text, `resource-id`, and
  `bounds="[x1,y1][x2,y2]"` before tapping with `android_emulator_tap`, and use `android_emulator_screenshot`
  for visual verification, `android_emulator_type_text`, `android_emulator_swipe`, and
  `android_emulator_keyevent` for bounded input.
- Use `android_emulator_list_packages`, `android_emulator_launch_app`, and
  `android_emulator_current_activity` to inspect and open installed apps.
- For debugging local dev servers (e.g., Metro 8081, Vite 5173, API 3000), use `android_emulator_reverse`.
  Use `android_emulator_clear_logs` before reproducing a flow, then `android_emulator_logs` and
  `android_emulator_details` when relevant to the requested test.
- Install only a workspace-relative `.apk` through `android_emulator_install_apk`. The host rejects
  paths outside the active workspace and files larger than 256 MiB.
- The emulator stops after five minutes without an inspection or control action. Status checks do not
  extend the idle timer. Stop it when testing is complete.
- Never target a physical device, use an implicit/default ADB target, run arbitrary `adb shell`, wipe
  emulator data, or install packages outside the workspace.
