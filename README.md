# Herandro ThinkRail

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/jose221/herandro-thinkrail?style=social)](https://github.com/jose221/herandro-thinkrail)
[![Website](https://img.shields.io/badge/Website-thinrail.herandro.com.mx-7ee2b8)](https://thinrail.herandro.com.mx/)

Herandro ThinkRail is an independent open-source fork of ThinkRail — an agentic IDE built around the `pi` coding agent with Spec-Driven Development, Zero-Config Multi-Framework Run & Debug, GPU-accelerated Android Emulator sync, an Integrated Browser, an optional Docker Security Sandbox, a Credential-Free SSH Broker, and minimalist developer themes & typography.

**Website:** [thinrail.herandro.com.mx](https://thinrail.herandro.com.mx/) · **Repository:** [github.com/jose221/herandro-thinkrail](https://github.com/jose221/herandro-thinkrail) · **Releases:** [GitHub Releases](https://github.com/jose221/herandro-thinkrail/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme-assets/workbench-dark.png">
  <img src=".github/readme-assets/workbench-light.png" alt="Herandro ThinkRail workbench: the Projects pane beside the left tool rail listing worktree workspaces and their Settled shelf, a finished pi conversation with its tool steps in the center, the resulting diff beside it, and the Specs tree above the Changes list on the right with their tools on the edge rail" width="900">
</picture>
*From the left: An isolated workspace, a work session with an AI agent in that workspace, the code change made by the agent, and the spec tree.*

<a id="install"></a>

## Installation

Herandro ThinkRail ships in two forms: a native desktop installer and the self-contained `thinkrail` CLI. Download the latest binaries from the [Landing page](https://thinrail.herandro.com.mx/#install) or [GitHub Releases](https://github.com/jose221/herandro-thinkrail/releases).

### macOS (Apple Silicon)
1. Download `macos-arm64-ThinkRail.dmg` from [GitHub Releases](https://github.com/jose221/herandro-thinkrail/releases).
2. Drag **ThinkRail.app** into `/Applications`.
3. If macOS Gatekeeper warns on an ad-hoc build, run:
   ```bash
   xattr -cr /Applications/ThinkRail.app
   ```

### Linux & Windows
- **Linux (x64)**: download the Linux desktop bundle from [GitHub Releases](https://github.com/jose221/herandro-thinkrail/releases).
- **Windows (x64)**: download the Windows desktop installer from [GitHub Releases](https://github.com/jose221/herandro-thinkrail/releases).

### Configuration & Data Directory
- All local state lives under `~/.thinkrail` (override with `THINKRAIL_DATA_DIR`).
- **AI Providers**: configure API keys, custom OpenAI-compatible servers (Ollama, LM Studio, vLLM, LiteLLM), or ACP agents in **Settings → Providers** / **Settings → ACP**.
- **Voice Output (TTS)**: go to **Settings → Voice output**, choose **Internal models** (`Phonon 40M`, `Supertonic 3`, `Pocket TTS`, `OmniVoice`) or an **External OpenAI-compatible API**, download a model, and optionally add a **read-only Hugging Face token** (stored host-side at `~/.thinkrail/tts/hf-token.json`, mode `0600`).
- **Voice Input (STT)**: go to **Settings → Voice input**, choose **Nemotron 0.6B** or **Telegram TinyASR (Beta, ~35 MB WASM)**, configure your send shortcut (`Enter` by default), and optionally enable smart voice commands.
- **Database Explorer**: connect PostgreSQL, MySQL, SQLite, Redis, or DynamoDB directly inside the workbench with visual Query Builder, autocomplete, 6 SVG chart types, and an AI SQL copilot.
- **Studio (Reports & Presentations)**: generate Markdown reports indexed by project/workspace (exportable to PDF) and 1280×720 narrated slide decks with per-slide speaker notes.

### Development from Source
```bash
bun install
bun run dev
# Build desktop bundle:
bun run desktop:package:stable
```

## What you get

- **Voice input & Voice output (Read aloud).** Dictate prompts locally with **Nemotron 0.6B** or **Telegram TinyASR (Beta, ~35 MB WASM)**, customizable send-while-recording shortcut, deterministic smart voice commands, and optional semantic cleanup. Listen to AI responses, **Markdown reports**, and **slide-by-slide narrated presentations** directly inside ThinkRail using internal local models (**Phonon 40M ES / Multilingual** with verified ES-MX, ES-ES & EN-US voices, **Supertonic 3** ONNX) or any OpenAI-compatible `/v1/audio/speech` API — with gapless Web Audio playback, 3-chunk background lookahead, natural punctuation chunking (≤110 words intact; >110 cuts at the last sentence/comma boundary before 90), zero temp files, automatic 5-minute idle unload, and **permanent pronunciation dictionaries** (`esToEn`, `enToEs`, `fixes`) stored in `~/.thinkrail/tts/speech-cache.json`.

- **Database Explorer & AI SQL Copilot.** Inspect PostgreSQL, MySQL, SQLite, Redis, and DynamoDB with collapsible tables, right-click context menus (`SELECT`, alter table, new script), SQL/Redis syntax highlighting & autocomplete, a visual Query Builder, 6 SVG chart types (bar, line, area, pie, donut, scatter), JSON view, and an AI query copilot with clipboard image paste.

- **Studio Reports & Narrated Presentations.** Create Markdown reports indexed by project/workspace (`report_create`, exportable to PDF) and 1280×720 PowerPoint-Lite slide decks (`presentation_create`) with curated themes, charts, tables, transitions, and per-slide speaker narration notes.

- **Isolated workspaces.** Open any git repo as a project and create `git worktree` workspaces from it, each with its own branch and working directory. Agents can then work in parallel without touching your original codebase; when they finish, merge the results you want to keep and delete the rest. Ask a chat to do something "in a side workspace" and the agent starts that workspace and its chat itself, then checks how its chats and pull requests are doing. That works for a repository you don't have yet, too: after you approve, the agent clones it into your projects folder (`~/thinkrail` by default) and opens it as a project, for example to fix a good first issue it found for you. You can also attach existing git worktrees or explicitly work in the project folder.

  * Finished and dormant workspaces are settled when their pull request merges or closes, or after a quiet week, and return the moment you work in them again. If you set a number of days, ThinkRail also suggests removing the ones that stay settled that long; only clean, pushed workspaces are removed.

  * The topbar shows where the active branch stands against `origin`, and the state of its pull request. From there you can publish, push, or open a new PR described from the plan, the commits, your PR template, or an agent-written draft.

  * Once a GitHub PR is open, ThinkRail shows its CI checks and review decision, and lets you mark it ready, merge it, reopen it, or delete the remote branch.

  * Review someone else's pull request: type `/skill:reviewing-a-pr` in the New Workspace prompt (`⌘N`) or a project's chat (or run **Review a pull request…** from `⌘K`), and the prompt offers the repository's open pull requests as you type — filter by those waiting for your review, your own, drafts or author (the filter is remembered per project), or paste a number or link. Pick one, add an optional note on what to focus on, and send. The agent puts the pull request's code in a fresh workspace (starting a new one when the chat's own workspace already has work), measures it, maps what changed, hunts for defects and tries to reproduce or refute each one, then shows you a one-page brief and asks for your decisions. It drafts a GitHub review and posts it through your `gh` only after you confirm the text.

- **An IDE around the agent.** ThinkRail comes with Monaco editor tabs, a file tree integrated with git to show code changes as they happen, terminals, and document support. Code navigation works like an IDE: `⌘`-click (`Ctrl`-click) a symbol to open its definition across files, imports and installed packages — TypeScript/JavaScript, Rust, Go, Python, Java, Kotlin, C#, C/C++, Swift, Ruby, PHP, HTML, CSS and SCSS — `F12` goes to the definition, `⇧F12` lists every usage, `⌥F12` peeks it, right-click offers Definition, Peek and Find All References, hovering shows the signature, its docs and a link to the declaration, and a **Show usages** lens sits above each declaration. It uses the language servers already installed on your machine only while you navigate (each one shuts down after five idle minutes, and at most four run at once) and otherwise answers from an in-memory symbol index, so it adds no background process, RAM or disk. The Git panel also reads GitHub's check runs for the commit you select, manages worktrees (create, open, rename or remove) and local branches (rename or delete), and lets you right-click changed files to group them into virtual changelists without touching the working tree. Reveal a file in Finder / Explorer / your file manager from its editor or diff tab menu or the Active tab commands. In Settings → Terminal, turn on **Copy on select** to copy terminal text when you finish selecting it; it is off by default and applies to open tabs too. `⌘`-click (`Ctrl`-click elsewhere) a URL, path or `file:line` location a terminal printed to open it: a URL in your browser, a file at that line in an editor tab, a folder in Files. Diff tabs use Inline in narrow panes and Split when there is room for two readable columns, following your code font; choosing either layout yourself keeps that choice for the tab. A **Wrap lines** toggle in the diff toolbar wraps long lines in either layout and is remembered on this client. Rendered Markdown previews have a heading outline that follows the section you're reading; hide it or move it to either side. The pane you're typing in carries an accent line, a frame briefly lights the pane the keyboard takes you to, and VS Code-style keys move you around: `F6` steps between panes, `⌘L` jumps to the chat input, `⌘0` to Projects, `⌘1`–`⌘9` to an editor group, and `` ⌃` `` to the terminal; `⌘\` splits the editor and `⌃⌘←` / `⌃⌘→` move a tab between groups; `⇧⌘F12` hides every side and bottom pane and brings back the ones it hid, as in JetBrains IDEs. In a chat, `⌘↑` steps from the input into the conversation, where arrows or `j`/`k` walk messages, tool calls and thinking blocks — a long message scrolls a line at a time until you have read its end — `Space` pages, `g`/`G` reach the ends, `→`/`←` unfold them, `C` copies and `O` opens the file a tool touched. Tab enters and leaves a panel's header toolbar as one stop, and arrows and Home/End move between its buttons. Enter on a file in the Files tree opens it with the keyboard inside: arrows or `j`/`k` scroll code, Markdown, tables, JSON, notebooks and PDFs a line, `Space` a page, `g`/`G` to the ends, and Esc goes back to the file's row. When the agent asks a question, `F6` (or `⇧Tab` from the input) lands on its options, `←`/`→` page its questions and `→` past the last one reaches Submit, `D` marks it for discussion, `I` steps into an HTML mockup and `⌘↵` answers. Review comments need no mouse either: Tab onto a diff and a line cursor moves with arrows or `j`/`k` (`h`/`l` switch sides, Shift extends), Enter comments, and rendered Markdown blocks, image regions and the swipe divider take the same keys. Press `F` outside a text field (a read-only code file counts) or `⌘;` anywhere for hint mode: every button, tab, row and field gets a short label — buttons that only show on hover, like a tab's ×, appear and get one too — and typing it presses that element (Shift on the last letter only focuses it); Esc leaves a text field, so `F` works from anywhere, and repeated Esc climbs back to the main area; a waiting agent question takes focus unless you're typing. Switch hint mode off in Settings → Extensions & skills. In the sidebar trees `S` searches the visible rows and `h`/`j`/`k`/`l` move like the arrows. `⌘?` opens a filterable, near-fullscreen cheatsheet of every shortcut in columns, with the pane you're in highlighted (a Mac browser keeps `⌘?` for its Help menu, so use the keyboard icon at the bottom of the left tool rail or the palette there); tooltips show a button's shortcut. Settings works from the keyboard too: arrows move through the sections and from setting to setting without changing anything, Enter edits a setting (arrows then change it, Esc keeps it) and `→` reaches its buttons, Space flips a switch, Delete resets a setting to its default, and `S` or `/` searches every individual setting. Rebind shortcuts in Settings → Keyboard, a tree of shortcuts by area that you can filter by name or by keys — the global chords and the keys a tree, tab strip, chat, review or palette takes while focused (letters like `S`, `C` or `j`/`k`, and chords like `⌘↵`); arrows, Enter, Esc, Tab, Space, Home/End and PgUp/PgDn stay fixed. Bindings are saved on the host, so every window and browser follows, and export or import as a JSON file; extensions bring their own shortcuts, which you can rebind too.

- **Android emulator with performance modes, native GPU, and live Logcat.** Use an Android SDK and AVDs already installed on the host to inspect and interact with an emulator directly (tap, swipe, and direct keyboard typing on the embedded screen), switch between **Low resources**, **Efficient**, and **Performance** (`-gpu host` / native GPU window), stream **Logcat** live with level filters and search, forward local dev ports (`adb reverse`), install APKs from the active workspace, and let the agent inspect the UI accessibility tree (`android_emulator_ui_hierarchy`) before tapping. Your last AVD, performance mode, display mode, and port-forward settings are remembered automatically, and an idle emulator stops after 30 minutes by default (configurable and persisted).

- **Zero-Config Multi-Framework Run & Debug.** Automatically detects and runs Go, React, Vite, Python, .NET Core, PHP (Xdebug), Rust, Java/Gradle, and compound multi-framework stacks (`All: Go + React + Vite`) concurrently from the top bar with isolated per-session output, a resizable Breakpoints / Call Stack / Variables / Watch / Console pane, and full agent tools (`debug_state`, `debug_start`, `debug_run`, `debug_config_create`, `debug_config_update`, `debug_config_delete`, `debug_add_breakpoint`, `debug_step`, `debug_variables`, `debug_evaluate`) synced live with the UI. The agent can generate and maintain `.thinkrail/debug.json` runnable targets and launch one, several (`configIds`) or all targets together (`all: true`), reporting whether execution uses the host runtime or an active sandbox environment.

- **Per-file Executables (AI-assisted).** Settings → Executables scans the workspace file list (respecting `.gitignore`, never indexing `node_modules`) and maps extensions and path regexes to shell commands (`.js`, `.ts`, `.py`, `.sh`, `.rb`, `.php`, `.go`, `.rs` built in, plus custom rules in `.thinkrail/executables.json`). Rules run a single file in the background and stream output in a topbar widget, with sandbox-by-default placement when a sandbox is active (switchable to host per run). The AI can generate rules from a natural-language instruction using bounded read-only tools (`list_workspace_files`, `ls`, `grep`, `find`, `read`) with a selectable Pi or ACP model, and every matching executable appears in a file's right-click menu with explicit **Run in sandbox** and **Run on host** choices. Extension scans group extensions that share one command so the same command is not repeated, and each run opens a live terminal tab showing its sandbox/host output. Agent tools: `executables_state`, `executables_detect`, `executables_rule_create/update/delete`, `executables_match`, `executables_run`, `executables_stop`.

- **Integrated Browser.** Preview and interact with local or remote web apps directly inside the workbench alongside your editor, debugger, and Android emulator, with agent browser tools (`browser_*`) and device inspection. Pi and ACP chats use it first; Playwright/Puppeteer automation can share the same Chromium through `browser_cdp_endpoint` (a sandbox sidecar when sandboxed).

- **Powerful chat features.** You can open several concurrent work sessions per workspace, each with its own model. Use the menu beside **Send review** or **Send all** to send review drafts to a particular open chat. Each chat tab shows the same attention dot as Projects when its session needs input or has an unread completion. Send a prompt, or queue it as a follow-up, delegate to subagents, and work together on a shared plan: the agent updates it, and you review and edit. While you are not typing, the message box shrinks to a compact island that shows what the agent is doing right now, led by the model's bubble (its ring shows the effort level; click it to switch model or effort) and followed by small bubbles for running subagents, background commands, MCP servers that need you and queued messages — click one to open a card of the chat's commands, subagents and MCP servers where you can check on them or stop them, pin the card to keep it docked next to the message box while work runs (with newest messages first, **Settings → Chat → Background work card** puts it under the header or at the bottom), or start typing to get the full box back (turn it off in **Settings → Chat → Collapse message box when idle**). When ThinkRail restarts while a chat's background commands or subagents are still running, the agent learns which of them were interrupted the next time you write to it or answer its question, so it doesn't wait for results that will never come. Attach any file with the paperclip, paste or drag and drop: images go to the model, and other files (PDFs, videos, text) are copied into the workspace's `.thinkrail/context/attachments/` folder for the agent to read. On Linux, use the paperclip or paste, since drag and drop of files isn't available there. Settings → Subagents lists built-in, personal, and trusted workspace agents with their model policies. Switch individual agents off globally to block new launches without interrupting ongoing work, and set delegation and concurrency limits there. Keep pasting the same instruction? Turn on **Settings → Chat → Suggest saving repeated prompts**: when you type text you already sent in three other sessions, ThinkRail offers to save it once as a skill, a prompt template or an `AGENTS.md` rule, shows the file it will write for you to edit, and swaps the long text for the one-line command. It never delays a send, ignores links, paths and short nudges like "continue", and "Don't suggest for this text" is remembered. The **Context** tool beside the TODO list shows what fills the active chat's context window as it works — system prompt, tools, skills, `AGENTS.md` files, messages and tool results, with the largest items in each, free space and how close auto-compaction is — and compacts it on demand; click the context figure in the chat header to open it. The **Resources** tool next to it lists the active chat's background commands, subagents (running and finished) and MCP servers: click one to preview its log, transcript or server detail in a tab, double-click to keep the tab, and stop running work from its row.

  - Long image histories stay within the model's declared image count: the oldest images become notes in the outgoing context, while the saved conversation keeps every original. Claude-family models without a declared count send at most the newest 100. A custom gateway can declare its actual limit per model with `inputLimits.images.maxPerRequest` in `pi`'s `models.json`.

- **Native ACP chats.** Configure Droid with `droid exec --output-format acp`, Antigravity via `agy acp` (or `antigravity-acp`), or another compatible command in Settings → ACP. These chats keep their own sessions and transcripts, separate from `pi`. Agents can expose a session-scoped model selector whose choices update from ACP; it does not change Pi's model catalog. Settings displays authenticated Antigravity CLI account, plan, and usage quotas, exposes ThinkRail IDE tools over MCP HTTP when advertised by the adapter, and supports OAuth / terminal sign-in and logout. ThinkRail supports stable ACP v1 and experimental draft v2; v2 adapter-owned tools are outside ThinkRail's filesystem and terminal permission controls.

- **Insights.** One *Insights* tab per workspace shows how your past `pi` sessions went. Open it from the chart icon after the tools at the top of the left sidebar (`Ctrl+Alt+I`, `⌃⌥I` on macOS, rebindable) or from the palette, or choose *Insights* in a chat's `⋯` menu, next to its cost and context figures, to open that chat's session in it. It hides the side panels to make room; `⇧⌘F12` brings them back. It opens on an overview of the project in cards, each leading to its full view, and once it has read the project the icon and a chat's *Insights* menu row show how many findings are waiting. Its navigation keeps the project's views, the sessions you opened and your comparisons in one place, so opening a session never adds another tab (*Open in new tab* does, when you want one beside the chat). For the project it lists rule-based findings with their evidence under *What to do*, such as skills that never load or commands that keep failing, charts usage and cost, ranks file hotspots, shows patterns in what the agent does and compares slices (A/B), and you can search every prompt, call and result. Per session you get an overview, a trace of every turn, model call and tool call on a timeline, its subagents, how it recovered from errors, what filled its context and why it was expensive, with a jump to any call in the chat. Tick two sessions, or use *Compare with…*, to compare them step by step. Costs are what `pi` recorded, with subagent spend it missed on its own line. Every number says where it comes from, nothing is applied for you, and it all runs on your machine from your local session files; nothing leaves it. The same analysis is an `/insights` command for plain `pi` ([`@thinkrail/pi-session-insights`](pi-extensions/session-insights/README.md), not on npm yet).

- **Find anything from one box.** `⌘K` (or a double tap of Shift) opens a palette that finds chats and the messages inside them, workspaces and projects, files in the current workspace, specs, and plans, with a preview pane. It also runs the app's commands, including the active tab's layout commands (split, move to another group or pane, new or remove group, close), and opens Settings sections or an individual setting, and with nothing typed it lists the chats waiting for you and where you've been recently. In the desktop app, `⌃Tab` jumps back to your previous workspace; hold `⌃` and keep pressing `Tab` to pick from your recent workspaces. Type a task and press `⌘↵` to open Create workspace with it as the prompt. Press `⌘⇧F` to find text inside the workspace's files as you type: matches are grouped by file, with match-case and whole-word toggles and a code preview, and `↵` opens the file at that line.

- **Chats without a project.** Ask, plan, or draft without a repository. Each chat gets its own scratch folder under **Chats** for its files, terminal, and plan, with no branch, review, or pull request. Start one from the Welcome screen, the Create dialog, the palette, or the Chats section; deleting a chat moves its whole folder to the Trash. When a chat turns into work, **Continue in workspace** has the agent write a handoff summary and starts a new workspace chat with it.

- **Artifacts that stay.** By default, everything the agent makes for you, such as design notes, mockups, diagrams, screenshots, and reports, lands in the workspace's git-ignored `.thinkrail/context/` folder. If you explicitly choose another persistent directory, including one outside the workspace, the agent saves there and links the actual file; files outside the artifacts folder are not published to Outputs. The Artifacts tool opens on **Outputs**: just the finished files the agent published for you — the mockup, not its drafts and assets — the same files it hands you as clickable cards in the chat. Its Smart view groups everything it showed, linked or published, and the one you picked, with the scripts and scratch renders behind each folded away; List and Tree show every file, newest first or by folder. Each round in the chat lists the artifacts it made. It also names the chat that wrote each file and the ignored files its runs left behind. A dot on its rail icon tells you something new arrived. Nothing there disappears on its own: if the agent deletes a file, it stays listed, and opening it brings it back. The agent is steered away from leaving new files in `/tmp`. Mention an artifact in the chat, reveal it in Files or in Finder / Explorer / your file manager, rename it, or cut and paste it into your project.

- **Always up-to-date specifications.** A connected graph of `SPEC.md` files lives beside the code; the agent reads, searches, and maintains it through dedicated `spec_*` tools, so project intent persists across sessions. The read-only Specs tool renders the graph as a tree in its own view. Type `#` and a question in the palette to find the spec sections that answer it, in any word order and word form, ranked the way the agent's own `spec_search` ranks them. Press `↵` to open the spec at that heading, or `⌥↵` to ask the agent in a new chat when the specs phrase it differently.

- **Skills.** ThinkRail loads your `pi` skills and any already in your project, and ships built-in workflow and guide skills — including `/skill:about-thinkrail` (structured answers on ThinkRail's concepts, UI, shortcuts, settings, and troubleshooting) and `/skill:configuring-thinkrail` (an interactive post-wizard health check and tune-up), both also reachable from the Welcome screen and `⌘K`. It can also import skills from Claude, Codex, and other coding agents: switch them on in Settings → Skills, or per project in the Skills dialog, which also shows the size of your skill catalog. A large library is listed within a small prompt budget, and the agent finds the rest with a skill search.

- **Agent tools beyond the shell.** Thanks to the ThinkRail GUI, your AI agent can ask you structured multiple-choice questions in the chat instead of guessing, draw Mermaid diagrams, and show comparisons and file previews. Tall diagrams stay in a bounded viewport: zoom and drag to pan in place, or open them full screen. When the agent proposes a UI change, it shows a before/after mockup you can comment on like a diff; in a browser, the agent's mockups are clickable prototypes whose scripts run in a sandbox with no network access. Any HTML file, from a mockup to a generated report, opens in your browser from its tab, its preview or the Files menu. When a question's options come with mockups, open them full screen to flip through them, put two side by side (two HTML mockups scroll together and also compare with a swipe or an overlay), or see them all at once, and pick one right there. When it is done and waiting for you, it can suggest what you might send next as numbered one-click chips above the composer: `⌥1`–`⌥9` sends one from anywhere but the terminal, the code editor and dialogs, and Shift+click or `⇧⌥1`–`⇧⌥9` puts it in the input to edit first (both rebindable in Settings → Keyboard).

  - Settings → Extensions lists everything installed in one list — built in, community ThinkRail extensions and `pi` packages, each with a badge and what it adds in plain words — with failures and updates pinned on top under **Needs attention**. Open one to see what it adds, its settings and its version, and to update or remove it. **Add extension** opens the **Discover** tab, which lists community extensions with what each adds; its **Install from a link…** installs any ThinkRail extension or `pi` package by source (npm, git, a local folder or a pi.dev link). A ThinkRail extension always works in all your projects; a `pi` package can also be limited to the current project once you trust it. `pi`'s built-in MCP client and tool search are switched under Settings → MCP servers → Engine features.
  - **Install ThinkRail extensions** from the same page: pick one in **Discover** (the community catalog listed automatically from npm, not reviewed), or paste an npm name, git URL or folder into **Install from a link…**. An extension adds agent tools, skills and on/off settings, and draws its own cards in the chat. To build and publish your own, follow the [guide](https://thinrail.herandro.com.mx/docs/build-an-extension/), or ask the agent to make one: it writes the extension and installs it for you.
  - The tools behind the questions, diagrams, previews, and next-message suggestions are also published as plain `pi` packages: `pi install npm:@thinkrail/pi-ask-user-question` for the questions ([`@thinkrail/pi-ask-user-question`](https://www.npmjs.com/package/@thinkrail/pi-ask-user-question)), `pi install npm:@thinkrail/pi-visualize` for the diagrams and previews ([`@thinkrail/pi-visualize`](https://www.npmjs.com/package/@thinkrail/pi-visualize)), and `pi install npm:@thinkrail/pi-next-steps` for the next-message suggestions ([`@thinkrail/pi-next-steps`](https://www.npmjs.com/package/@thinkrail/pi-next-steps), sent with Alt+1…9 in the terminal), so a vanilla `pi` in the terminal gets the same tools.

- **MCP servers.** Connect the MCP servers in your `pi` `mcp.json`, or configure them in Settings → MCP servers. Your own servers, which apply to every project, can be added, switched on or off and removed there even with no project open. ThinkRail asks in the chat before calls that the server does not mark read-only, or always allows the tools you trust in a project. Servers a repository defines stay off until you approve them. ThinkRail signs you in to OAuth servers from Settings and shows each chat's servers next to its background commands and subagents, with each server's state and the chat's calls to it — how many failed, which tools it used, and a jump to any call in the chat.

- **Your providers, your credentials.** Connect any provider through `pi`'s own auth or custom endpoints. For providers stored in `pi`'s `models.json`, edit the API kind, base URL, API key, and model definitions from Settings → Providers without displaying stored credentials or headers. Herandro ThinkRail has no accounts of its own.
  Model pickers open on your current choice; hover a row to read its full name and ID, or copy a model's canonical ID from its row.

- **Workspace tools without a second app.** Open local pages in an embedded Browser with phone and tablet previews, capture a frame or a short clip into the chat, take screenshots or recordings from the Android emulator, send and replay HTTP requests with bounded history, watch workspace memory with checkpoints and leak analysis, and stage, commit, and sync Git from their own panels. The agent can drive the same surfaces through dedicated tools; there is no Chrome dependency and no background browser engine.

- **Optional execution sandbox.** Turn it on in Settings → Sandbox to run a project's agent shell, terminal, file tools, package installs, builds, tests and Run targets inside a hardened container with CPU/RAM/PID limits. It starts lazily, stops from the topbar, and a stopped environment uses no CPU or RAM. Egress goes through an allowlist proxy (with the requests it refuses visible in Settings); when the agent needs an unlisted domain, `sandbox_request_network` asks you directly in the chat to allow it **temporarily until stop**, **for the project**, or **globally** and reloads the running proxy live without restarting the container, while persistent user-space toolchains (`go`, `cargo`, `.local/bin`) install into `/home/sandbox` on `PATH`. Dev servers open through the ingress proxy, and the Memory monitor shows the container's cgroup usage and processes. Stdio MCP servers and installed extensions' server halves run inside; so do LSP, stdio DAP debugging, the V8 Inspector and a separate **Sandbox terminal** that only runs commands in the environment and follows the current workspace. HTTP MCP servers, built-in extensions, PHP DBGp adapters and the Android emulator stay on the host. TCP DAP adapters and the embedded browser run inside through loopback bridges; Chromium lives in its own sandbox sidecar. The images are built automatically on first use. Git commands go through a host broker from the agent shell and a per-environment broker sidecar from container scripts, while the agent container's `.git` stays read-only. The sidecar gets the host's HTTPS credentials and SSH agent socket; the agent container sees neither.

- **Credential-Free SSH Broker & Local Tunnels.** Let the agent inspect or operate remote servers by alias without ever seeing passwords, passphrases, or private keys. Secrets stay write-only in the OS Keychain, per-host policies (`readonly`, `ask`, `auto`) gate every command, stdout/stderr are automatically redacted and audited, and auto-reconnecting port-forwarding bridges (`-L`) and SOCKS5 proxies (`-D`) bind strictly to `127.0.0.1`.

- **Your `pi` setup.** ThinkRail reads your existing `pi` configuration (`~/.pi/agent`). To use another one (for example, a personal `~/.pi/agent-personal`), or to pass extra environment variables to the agent, terminals and MCP servers, set them in Settings → Environment. The configuration becomes active on the next start. Settings → Models also holds `pi`'s prompt-cache warming (off, only while a run is active, or also between runs); ThinkRail keeps it to active runs unless you choose otherwise, so idle chats don't spend in the background.

- **Your own model servers.** Go to Settings → Providers → Custom servers and connect a company LLM gateway or a model running on your own machine. Any OpenAI-compatible server fits: LiteLLM, sglang, vLLM, Ollama, LM Studio, or llama.cpp.

  - Choose the server's **API**: **Chat Completions** or **Responses**. The **Find models** button lists the models available on the server, together with their capabilities. The server is saved to `pi`'s `models.json`. Its models appear in the chat model picker, and in the `pi` CLI alike.

- **Desktop app or browser.** A native desktop app, or the `thinkrail` CLI that opens the same app in your browser. Both embed the same engine host. App state lives under `~/.thinkrail`; set `THINKRAIL_DATA_DIR` to keep it elsewhere (for example `~/.local/state/thinkrail`).

- **Your language.** ThinkRail uses your system language or a language you pick in Settings → Language: English, Japanese, Korean, Polish, Russian, Simplified Chinese, Spanish, Traditional Chinese (Taiwan), or Ukrainian. You can add a language ThinkRail doesn't ship yet by putting a translated locale file, for example `de.json`, in `~/.thinkrail/locales`. (Tell your AI agent to do it for you!)

- **Your themes.** In Settings → Appearance, choose from curated minimalist IDE themes — **Obsidian Minimal** (deep carbon dark), **Tokyo Minimal**, **Nord Minimal**, and **Paper Minimal** — alongside Dark, Light, Minimal Dark/Light, and High Contrast themes. You can also make your own theme by copying a bundled `*.theme.json`, changing its id and colors, and saving it to `~/.thinkrail/themes`. (Tell your AI agent to do it for you!) A **Density** slider on the same page makes the rows and spacing of panes, menus, lists and settings denser or roomier in five steps without changing the text size; each computer and browser keeps its own.

- **Your fonts.** In Settings → Text & fonts, pick interface and code fonts and set separate line widths for chat and code. Herandro ThinkRail bundles **Geist**, **Inter**, and **Plus Jakarta Sans** for UI plus **JetBrains Mono**, **Fira Code**, **Geist Mono**, and **Source Code Pro** for code — alongside any font installed on your computer or kept in `~/.thinkrail/fonts`, with fallback stacks, code size, separate terminal size, ligatures, and a text-weight slider.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme-assets/specs-dark.png">
  <img src=".github/readme-assets/specs-light.png" alt="The Specs tool, opened from the right edge rail, listing the project's spec tree while the product goal spec is rendered in the editor" width="900">
</picture>
*The project's spec graph as a tree (on the right), with the spec itself rendered alongside in the center.*

## Credential-Free SSH Broker & Local Tunnels

ThinkRail keeps `~/.ssh` and server passwords out of the sandbox. The AI agent only sees configured host **aliases** and redacted command output, while the ThinkRail host brokers every SSH session and local tunnel:

```mermaid
flowchart TD
    subgraph UI["1. UI Layer (apps/web)"]
        Pane["SshPane (Hosts & Tunnels, Console, Audit)"]
        Confirm["Interactive Approval Prompt (ctx.ui.confirm)"]
    end

    subgraph Agent["2. Agent Layer (packages/server/src/agent)"]
        Tools["ssh_list_hosts / ssh_exec / ssh_tunnel_*"]
        Skill["Bundled Skill (packages/server/skills/ssh)"]
    end

    subgraph Broker["3. Host Broker Layer (packages/server/src/ssh)"]
        Policy["Policy Engine (readonly / ask / auto)"]
        Runner["Bounded Runner (SSH_ASKPASS + ForwardAgent=no)"]
        Redactor["Output Redactor & Audit Log (audit.jsonl)"]
        Tunnels["Loopback Tunnel Supervisor (127.0.0.1)"]
    end

    subgraph OS["4. OS & Remote Layer"]
        Keychain["OS Keychain (macOS security / Linux secret-tool)"]
        Known["Pinned Host Keys (known_hosts)"]
        VPS["Remote VPS / Server"]
        LocalApp["Local Apps / DB Clients (127.0.0.1:port / SOCKS5)"]
    end

    Pane -- "WS v155 (ssh.*)" --> Broker
    Skill -. guides .-> Tools
    Tools -- "alias + command" --> Policy
    Policy -- "ask policy" --> Confirm
    Confirm -- "approved" --> Runner
    Policy -- "readonly / auto" --> Runner
    Runner -- "reads secret via stdin/env" --> Keychain
    Runner -- "verifies fingerprint" --> Known
    Runner -- "ssh (no ForwardAgent)" --> VPS
    VPS -- "stdout / stderr" --> Redactor
    Redactor -- "redacted + bounded output" --> Tools
    Tunnels -- "reads secret" --> Keychain
    Tunnels -- "-L / -D loopback only" --> VPS
    LocalApp -- "connects locally" --> Tunnels
```

- **UI Layer (`apps/web/src/panels/SshPane.tsx`):** manages hosts (`password`, `key`, `agent`), write-only secrets (`hasSecret` only over the wire), loopback bridges, a user console, and the audit log.
- **Agent Layer (`packages/server/src/agent/sshTools.ts`):** exposes `ssh_list_hosts`, `ssh_exec`, `ssh_tunnel_status`, `ssh_tunnel_start`, and `ssh_tunnel_stop`, guided by `packages/server/skills/ssh/SKILL.md`.
- **Host Broker Layer (`packages/server/src/ssh/`):** enforces `readonly` allow-lists (no `;`, `&&`, `>`, `$()`, `..`), `ask` interactive confirmation, or `auto`; passes secrets only via a private `SSH_ASKPASS` helper (`TR_SSH_SECRET`), redacts sensitive patterns, and supervises `-L` / `-D` tunnels with exponential backoff.
- **OS & Remote Layer:** stores secrets in the OS Keychain (`thinkrail-ssh`), pins `SHA256` host-key fingerprints on first connect, and binds all bridges strictly to `127.0.0.1`.

## Installation details

### Desktop

Download the `thinkrail-desktop-*` asset for your platform:

- **macOS 14+ (Apple Silicon or Intel)**: open the DMG for your architecture: `thinkrail-desktop-darwin-arm64.dmg` or `thinkrail-desktop-darwin-x64.dmg`.
- **Windows x64**: extract the complete setup ZIP, then run the executable.
- **Linux x64 / ARM64**: extract the setup tarball and run `installer`. Desktop builds need glibc 2.38+ with GTK 3, WebKitGTK 4.1, Ayatana AppIndicator 3, librsvg 2, and Ubuntu 24.04 or newer, plus `libnotify-bin` for desktop notifications:
  
  ```bash
  sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0 libayatana-appindicator3-1 librsvg2-2 libnotify-bin
  ```

There are two update channels: stable and nightly. In the ThinkRail desktop app, you can check them in **Settings → Updates**: **Download** → **Install & Restart**.
### Command line

The installer downloads the right binary, verifies its SHA-256 checksum, and puts `thinkrail` on your PATH.

**macOS / Linux** (also Windows under Git Bash):

```bash
curl -fsSL https://raw.githubusercontent.com/jose221/herandro-thinkrail/main/install.sh | bash
```

**Windows**: the same command works from cmd and PowerShell:

```powershell
powershell -c "irm https://raw.githubusercontent.com/jose221/herandro-thinkrail/main/install.ps1 | iex"
```

Then run `thinkrail`, optionally with a git repo to open as a project:

```bash
thinkrail ~/code/my-repo
```

* `thinkrail` needs `git` on your PATH and a model provider. The first launch walks you through connecting a provider and picking a project; **Start a new project** creates an empty git repository (in your projects folder, `~/thinkrail` by default; change it in **Settings → Workspaces**), so you don't need one ready.
* **Add project → Clone repository…** clones a Git URL into a new folder on the computer running ThinkRail and opens it as a project. It starts in your projects folder; choose another parent folder or folder name, optionally limit the history depth, or cancel an in-progress clone.
* GitHub and other Git hosts work with the Git credentials and SSH keys already on your machine.
* `thinkrail --help` lists the flags, and `thinkrail --version` prints the build.

<details>
<summary><strong>Nightly builds, pinned versions, updates, and uninstall</strong></summary>
The installer takes `--channel stable|nightly` and `--version`; a pinned version must belong to the
selected channel:

```bash
curl -fsSL https://raw.githubusercontent.com/jose221/herandro-thinkrail/main/install.sh | bash -s -- --channel nightly
curl -fsSL https://raw.githubusercontent.com/jose221/herandro-thinkrail/main/install.sh | bash -s -- --channel stable --version 0.5.50
```

On Windows the options are environment variables (`THINKRAIL_CHANNEL`, `THINKRAIL_VERSION`, `THINKRAIL_PREFIX`, `THINKRAIL_NO_MODIFY_PATH`):

```powershell
$env:THINKRAIL_CHANNEL='nightly'; irm https://raw.githubusercontent.com/jose221/herandro-thinkrail/main/install.ps1 | iex   # PowerShell
set "THINKRAIL_CHANNEL=stable" && set "THINKRAIL_VERSION=0.5.50" && powershell -c "irm https://raw.githubusercontent.com/jose221/herandro-thinkrail/main/install.ps1 | iex"   # cmd
```

If you keep ThinkRail running, it periodically checks for updates and, when it finds one, shows an "Update available" button in the GUI.

`thinkrail uninstall` removes the executable, the PATH entry the installer added, and the install metadata; it then asks whether to delete your app state (`~/.thinkrail`, or `THINKRAIL_DATA_DIR` when set) (kept by default; `--remove-data` deletes it, and `-y` skips the questions).

If you prefer a manual install, download a binary and the `SHA256SUMS` from the releases page, and verify the checksum. For self-update to work, rename it to `thinkrail` (`thinkrail.exe` on Windows) and place it at `<prefix>/bin/thinkrail[.exe]`; a binary kept under its release filename or elsewhere must be replaced manually or reinstalled with the script.

</details>

### Platform notes

| Platform | Desktop | CLI |
| --- | --- | --- |
| macOS Apple Silicon / Intel | DMG | standalone binary |
| Windows x64 | setup ZIP | `.exe` binary |
| Linux x64 / ARM64 | setup tarball | standalone binary |

## Privacy & local execution

Herandro ThinkRail is an independent open-source fork of ThinkRail (not affiliated with or endorsed by JetBrains) and runs locally with your own model providers and credentials.

Fatal crashes leave a local report in `~/.thinkrail/logs/crash.log`. Each record keeps error text and stack frames, masks common credential fields and formats, and is limited to 64 KiB using owner-only permissions on POSIX systems. You can disable optional telemetry with `thinkrail --no-analytics` (`THINKRAIL_NO_ANALYTICS=1`) or in **Settings → Privacy**.

## Under the hood

ThinkRail is a thin host that runs `pi` in-process and bridges it to a web UI. Explicit ACP chats use a separate, server-owned process and session lifecycle. `pi` owns models, skills, compaction, cost, and its session state. ThinkRail owns workspace management, the GUI, and the contracts between the engine and the GUI — it never assembles Pi prompts behind your back.

* **Engine** (`packages/server` + `packages/shared`): a `Bun.serve` HTTP+WS host with one in-process `pi` session per chat, launched by `apps/cli` or `apps/desktop`.
* **Contracts** (`packages/contracts`): the typed, versioned protocol between the engine and the GUI.
* **GUI** (`apps/web`): React 19 + Zustand + Tailwind v4, shipped independently; it communicates with the engine through the contracts.

`goal-and-requirements.md` and `architecture.md` are the product and design specs. ThinkRail is developed spec-first: a `SPEC.md` sits beside every module, and when a change made by an AI agent moves a boundary or a contract, the spec is updated in the same change.

## Developing ThinkRail

You need **Bun** 1.4.5 (the pinned package manager and runtime), **Node.js** ≥ 22.23.4 (the in-process `pi`
engine needs ≥ 22.19; the website build and typecheck need ≥ 22.23.4 for Astro 7.4), and an AI provider for
agent work.

```bash
git clone https://github.com/jose221/herandro-thinkrail.git
cd herandro-thinkrail
bun install
bun run dev                          # host + web client together; Ctrl+C stops both
```

```bash
bun run --filter @thinkrail/cli dev  # browser launcher
bun run build:binary                 # standalone CLI artifact
bun run desktop:dev                  # package and open the Electrobun app
bun run desktop:build                # package without opening it
```

[`CONTRIBUTING.md`](CONTRIBUTING.md) covers the checks, the end-to-end suites, desktop packaging, and the repository layout.

## Contributing

Contributions are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md). This project and community are governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Community

Bugs and feature requests go to [GitHub issues](https://github.com/jose221/herandro-thinkrail/issues).

## License

Licensed under the [Apache License 2.0](LICENSE).
