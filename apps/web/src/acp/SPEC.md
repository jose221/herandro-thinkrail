---
id: submodule-web-acp
type: submodule-design
status: active
title: acp — native ACP chats
parent: module-web
depends-on: [module-contracts]
tags: [acp, ui]
---

## Responsibility

Render and operate ACP chat resources as a separate chat kind: create from an explicit configured agent,
hydrate ACP history, display protocol updates and permission requests, and send/cancel/delete through the
typed host transport.

## Boundary

- **Owns:** ACP chat body, ACP-specific session runtime and message projection, permission prompts, and
  ACP creation affordances. The ACP store owns its session summaries, snapshots, streaming drafts and
  generation fences. ACP ids and snapshots remain separate from `sessions`, Pi transcript types,
  Pi model selection, and `ChatView`.
- **Public surface:** ACP chat renderer and creation controls consumed by the shell/workbench.
- **Allowed deps:** contracts, store, transport, lib (`mediaCapture`), components (`QuietScrollArea`),
  `@thinkrail/ui/*`, `@thinkrail/locales`, shared presentational primitives (`../chat/Markdown`,
  `../chat/CopyButton`, `../chat/SuggestionChips`, `../prompt/SlashCommandCompletion`), React, and Remix icons.
- **Forbidden:** server/shared/pi imports, Pi session methods or Pi-turn renderers, launcher detection,
  and changing the existing Pi new-chat path.

## Get right

- A workspace ACP placement uses a distinct `acp-chat` layout kind and the route carries an opaque ACP id;
  neither may hydrate through `session.list` or `session.getMessages`. All new ACP controls are hidden until
  `ACP_PROTOCOL_VERSION` arrives in the current welcome.
- ACP text, thoughts, tool activity, usage, permission choices, modes, configuration options, and prompt
  state come from ACP events. Configuration controls are only enabled from protocol v98, where
  `configOptions` is guaranteed; older ACP-capable hosts may omit it. Model options use the agent's live list and
  `session/set_config_option`; they never use Pi's model catalog. The compact single-line header shows
  title, connection state, and session actions, while the composer's bottom toolbar shows model,
  thought-level effort (`category: "thought_level"`), session mode, and other config options as compact
  controls alongside image attachment and send. Rendered user-facing chrome is localized; agent/tool
  output is never translated.
- The composer accepts images through the file picker, clipboard paste, and drag/drop. Images are decoded
  and downscaled through `components/imageAttachment` to fit the ACP prompt budget, shown as removable
  thumbnails, and sent as ACP image content. An image-only prompt is valid. The empty transcript state
  introduces the agent and its available commands instead of rendering an unlabelled blank panel.
- ACP Settings displays a localized warning that ACP v2 is experimental and adapter-owned tools are not
  covered by ThinkRail's filesystem and terminal permission callbacks.
- Settings lists options per ACP client only after explicit discovery; results remain local to ACP settings
  and never enter Pi provider/model state.
- The shell injects a distinct ACP model picker into the Pi composer's right-hand action group, and
  `NewWorkspaceDialog` mounts `AcpWorkspacePicker` in project modes (`!chat`). Opening either discovers
  enabled clients' models and `thought_level` options one at a time and retains the results until the
  workspace, project, client catalog, or connection generation changes; closing it stops undispatched
  discoveries. When a client exposes a `thought_level` option, both pickers dock the shared `EffortSlider`
  progressive bar into the popover and `AcpChatPane` renders the `EffortBars` + `EffortSlider` control in
  its header. In the composer, choosing a value creates a separate ACP session and applies that model and
  chosen effort before opening the chat; in `NewWorkspaceDialog`, choosing a value selects that ACP
  client/model/effort for workspace creation (replacing the Pi model/extra-params pickers until cleared)
  without changing the active Pi model. An already-open ACP chat is restored through `acp.session.get`,
  never Pi session methods.
- Agent elicitations and ThinkRail MCP tool dialogs render as an interaction prompt on the ACP chat
  (select, confirm, input, editor, and bounded form fields); the composer stays blocked while an
  interaction or permission is pending, replies travel through `acp.interaction.reply`, and the prompt
  disappears when the interaction event clears.
- Browser and Android emulator captures target the active chat whether it is a Pi chat or an ACP chat;
  `AcpChatPane` listens for the media-capture announcement matching its workspace and session, prepends
  the capture note to its composer, attaches the captured image (downscaled to the ACP image budget), and
  focuses the prompt.
- A reconnect rehydrates the host's ACP snapshot before applying live updates for the new generation.
  Events received during hydration are buffered with a bound, replayed onto the snapshot, and discarded
  when the request or connection generation becomes stale.
- Only safe raster image MIME types render as inline data images; agent output is never treated as trusted
  markup.
- Next-step suggestion chips reuse `../chat/SuggestionChips` (same visual design and keyboard shortcuts as
  provider chats) and derive dynamically from any completed `suggest_next_steps` tool call (plain or
  namespaced MCP) on the current idle turn — whether executed via ThinkRail's ACP MCP bridge or reported
  directly by an external ACP adapter. The tool call renders as a compact single-line routine row in the
  transcript while feeding the numbered chip bar above the composer.
