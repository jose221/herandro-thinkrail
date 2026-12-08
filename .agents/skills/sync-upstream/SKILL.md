---
name: sync-upstream
description: Sync this Herandro ThinkRail fork with the original upstream repository ("produccion" = JetBrains/thinkrail), resolve conflicts while preserving fork-owned features, and verify gates.
---

# Sync with Upstream ("Producción" / JetBrains/thinkrail)

When the user asks to sync or update with "producción", "el original", or "upstream":

1. **Inspect upstream delta without touching the working tree:**
   ```bash
   bun scripts/sync-upstream.ts
   ```
   - This fetches `upstream/main` (`https://github.com/JetBrains/thinkrail.git`), reports how many commits `upstream/main` is ahead, and runs a conflict-free `git merge-tree` dry run.

2. **If the working tree is clean:**
   - Run `bun scripts/sync-upstream.ts --apply` for a clean merge, or `bun scripts/sync-upstream.ts --resolve` if conflicts are expected so conflict markers are left for you to fix.

3. **Preserve fork-owned features during conflict resolution:**
   - **Landing & SEO / Legal:** `apps/website/src/pages/index.astro`, `apps/website/src/installCommands.ts`, `apps/website/public/robots.txt`, `apps/website/src/components/BaseHead.astro`, `apps/website/astro.config.ts` (keep `jose221/herandro-thinkrail` links, `noindex/nofollow`, and non-JetBrains fork attribution).
   - **Desktop release feed & version:** `apps/desktop/electrobun.config.ts` (`release.baseUrl`), `packages/shared/src/version.ts`.
   - **Run/Debug & File icons:** `packages/server/src/debug/`, `apps/web/src/panels/DebugPane.tsx`, `RunDebugBar.tsx`, `packages/ui/file-icon.tsx`.
   - **Android & Browser sync:** `packages/server/src/android/`, `packages/server/src/browser/prefs.ts`, `packages/server/src/agent/toolReveal.ts`, `apps/web/src/panels/AndroidEmulatorPane.tsx`, `apps/web/src/panels/BrowserPane.tsx`, `apps/web/src/transport/wireTransport.ts`.
   - **Locales:** `packages/locales/es.json` (and ensure any new `en.json` keys from upstream are also translated in `es.json` so `bun run check:i18n` passes).

4. **Verify before committing/pushing:**
   ```bash
   bun run typecheck && bun run lint && bun run check:boundaries && bun run check:compiler && bun run test
   ```
   Once green, commit the merge and push to `origin/main` so the release workflow publishes the new version.
