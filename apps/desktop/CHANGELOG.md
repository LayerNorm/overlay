# Changelog

All notable changes to Overlay Desktop are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

- Agents use your apps much faster: they do a list of steps at once, in the background, while you keep working. You see the agent's cursor and a small status with the app, what it is doing and a Stop button.
- When an app only works with your real pointer and keyboard, Overlay asks first, shows a border while it has them, and stops when you press Esc. Moving your mouse pauses it.
- Overlay's own helper replaces agent-desktop.

## [0.16.1] - 2026-12-30

- In full screen on a Mac, the empty strip kept for the window buttons is gone, so the space above matches the space below.

## [0.16.0] - 2026-12-28

- Agents in threads kept on this computer can type into pages in your own Chrome through the Overlay extension. They ask you before typing and before clicks that need confirming, unless the thread has full access.
- Bring your old Codex and Claude Code chats from this computer into Overlay.
- Bundles Agent Host 0.16.0.

## [0.15.0] - 2026-12-27

- Change the folder of a thread kept on this computer between replies. The thread shows a line where it changed, and the agent works in the new folder from then on.
- Threads kept on this computer can branch from a message, and you can delete a turn.
- Bundles Agent Host 0.15.0.

## [0.14.3] - 2026-12-25

- Skills and agents whose description is written over several lines import with that description. It used to come over as ">".
- Quoted descriptions import without doubled apostrophes, so "it''s" reads "it's".

## [0.14.2] - 2026-12-21

- On a Mac, Restart to update works after the floating question card has been shown. If an older version stays open after Restart to update, use Force Quit (Option-Command-Escape): the update then installs and Overlay opens again.

## [0.14.1] - 2026-12-21

- On Windows, an update installs quietly and opens the app again. 0.14.0 opens the setup wizard instead; click through it once.

## [0.14.0] - 2026-12-21

- Windows and Linux run threads on the computer, start local MCP servers, import from other AI tools and update themselves, like the Mac app. Screen and app control, the floating question card and the Chrome extension's link stay Mac only. If you have a Windows or Linux preview, install this version by hand once.
- Bundles Agent Host 0.14.0.
- Agent questions, tool approvals and tasks waiting for your review float over every app in a small card, with a count in the menu bar. It appears without taking focus, and Answer later keeps it in the count.
- Removed system-wide dictation, its offline speech models and the floating chat and notes panels. The app no longer asks for the microphone. Models you already downloaded stay in the app's data folder until you delete them.

## [0.13.1] - 2026-12-19

- Bundles Agent Host 0.13.2, so a cloud thread can move to this computer. 0.13.0 asked people to update Overlay instead.

## [0.13.1-preview.1] - 2026-12-17

- Try cloud workspaces on Windows x64 and Debian or Ubuntu amd64. The Windows preview is unsigned. Check the installer hash and GitHub provenance on the release page. Both previews require manual updates.

## [0.13.0] - 2026-12-13

- Connect Overlay for Chrome 0.7.0 to start and resume local threads in the side panel and let local agents use signed-in Chrome with your permission.
- Keep a previously connected Mac available while the app is open and support continuing a cloud thread on this computer.

## [0.12.2] - 2026-12-09

- Bundles Agent Host 0.13.1. This Computer threads can batch plan updates, send smaller command excerpts, and check substantial tool work before replying.

## [0.12.1] - 2026-12-07

- The window buttons are back in their own band above the app's columns; the sidebar header no longer makes room for them.
- Bundles Agent Host 0.13.0: threads on this computer get the + button, with images, files and the Memory switch, and @mentions reach the agent.

## [0.12.0] - 2026-12-07

- The window buttons sit in the sidebar header, so the app's columns start as close to the top of the window as on the web, without the extra band above them.
- Threads on this computer get the whole message box: images, documents in Overlay Files and the Memory switch. Their Overlay tools keep connected apps, and posting, editing agents, moving and archiving ask first.

## [0.11.0] - 2026-12-03

- Private threads can undo the file changes of their last turn with **Undo last file changes**.
- Agents in private threads get a read-only search, a short-lived `explore` helper for looking around a codebase, and TypeScript and ESLint checks for the files they changed.
- Agent commands on this Mac always have ripgrep and fd, even without Homebrew, and set `AI_AGENT=overlay`.
- The bundled Agent Host is now 0.12.0.

## [0.10.2] - 2026-12-03

- While agents use apps on this Mac, an on-screen Overlay cursor shows each control they click, type into or switch. Your own pointer never moves.
- Opening an app for an agent no longer brings it to the front.
- The bundled Agent Host is now 0.11.2.

## [0.10.1] - 2026-12-02

- Agents use apps on this Mac by name, through the accessibility tree, instead of only screenshots and pixel clicks. The pointer doesn't move. Typing, keys and anything that looks like sending, buying or deleting still ask first in Ask, and screenshots remain the fallback.
- Overlay ships agent-desktop (Apache-2.0), signed and notarized with the app. Overlay still holds the Accessibility permission.
- The bundled Agent Host is now 0.11.1.

## [0.9.0] - 2026-12-01

- Private threads can be any length. They load 30 messages at a time as you scroll, save only what is new, and very large messages load in parts. Your existing private threads upgrade the first time the app opens them, and their text doesn't change.
- Search in a private thread (⌘F or Ctrl+F) and open a result anywhere in its history. Search runs only on this computer.
- Agents in private threads remember the whole thread. They can search and read older messages on this computer, and keep a summary as the thread grows.
- Private thread runs can go past 60 steps and one hour. A run stops to ask when it keeps repeating itself. Overlay checks the account, plan and budget again each time a run renews its access.
- The thread list no longer hides private threads past 500.
- The bundled Agent Host is now 0.10.0.

## [0.8.0] - 2026-11-30

- Private threads get short written titles. The thread's own model writes them, through the same route as its replies, so the first message isn't sent anywhere new. It is one small extra model call per thread.
- On this computer, agents can edit part of a file, look at images, and type into running commands. In Ask, every typed input needs approval.
- Private threads ask for model and tool access at the same time, so replies don't wait for one and then the other.
- New windows open the first page in the person's sidebar, or Agents.
- The app and the bundled Agent Host, now 0.9.0, use the Business Source License 1.1. Versions already released keep their own licenses.

## [0.7.1] - 2026-11-29

- Private threads can use the subscriptions and API keys already connected in Settings → Providers, in a paid workspace. Model calls go through Overlay's servers, which don't store them, and the workspace isn't charged for them. There is no second sign-in on this computer.
- Remove Claude and ChatGPT plan sign-in on this computer and the bundled CLIProxyAPI, added in 0.7.0.

## [0.7.0] - 2026-11-29

Published only in `LayerNorm/overlay`, where no customer's app looked for updates. Replaced by 0.7.1.

- Private threads can use a Claude or ChatGPT plan the person already pays for, or Overlay's models in a paid workspace, besides their own keys. Plans run through a bundled CLIProxyAPI 8.1.7 that only listens on this computer; sign-ins stay in the system keychain.
- Private threads can use MCP servers that run on this computer, added in Settings or imported. Environment values stay in the system keychain.
- Settings → Import runs the first-run scan again and leaves out what is already imported with the same contents. A local MCP server whose configuration changed is offered again.
- The bundled Agent Host is now 0.8.0.
- Updates now come from `LayerNorm/overlay`. 0.6.0 and earlier look in `LayerNorm/overlay-desktop`, so 0.7.1, the first version for customers, was published there too.

## [0.6.0] - 2026-11-27

- First-run setup for new accounts (with overlay-web's desktop onboarding). A new `localSetup` bridge capability lists what Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI keep on this computer (instructions, skills, subagents and MCP servers) by name only, and imports the ones the person ticks through Overlay's own API with the app's session, so file contents and header tokens never reach the page. It also finds model keys in the login shell (shown by name and last four characters) and, on *Use this key*, checks one with the provider and keeps it in the keychain, and it notices Claude Code and Codex plan sign-ins for later. Local (command) MCP servers are listed but not imported.

## [0.5.0] - 2026-11-26

- Give private threads their agent's Overlay tools (memory, files, notes, tasks, web search…). Before each turn the app asks Overlay for a one-hour token for that person, workspace and agent with its own signed-in session, so the page never holds it, and hands it to the bundled Agent Host (now 0.7.0), which calls the tools over Overlay's MCP server at this app's own server address. The conversation still stays on this computer. Without a token (signed out, offline) the turn runs with this computer's tools only. Which tools a thread gets, and the free tier for workspaces without a plan, are decided by the server.
- Private threads get the same screen tools as synced threads on this computer: screenshots and mouse and keyboard input on macOS, and the browser and open-URL tools on macOS and Linux, with the same approval rules. Long private threads are summarized before they outgrow the model's context window, and screenshot images aren't kept after a turn. These come with the bundled Agent Host 0.7.0, now resolved from npm in the bundle lockfile.
- Update the web shell sign-in tests for the current desktop sign-in screen (one Sign in button that reads the server's discovery document, then opens the browser).

## [0.4.0] - 2026-11-21

- Connect to Overlay Cloud at `overlay.works`, its new main address. New installs start there, and a computer that was set up for `getoverlay.io` moves to `overlay.works` automatically, still treated as Overlay Cloud. The old address only redirects now, so earlier versions should update.
- Run threads on this computer without syncing them to the cloud. With Cloud sync off, a thread's agent runs in the bundled Agent Host (0.6.0, started as `overlay-agent-host private` over an IPC channel with no network port), its transcript stays in `private-threads/private-threads.sqlite` in the app's data folder, and it calls the agent's model with the person's own Anthropic, OpenAI, Google or OpenRouter key. Keys are checked with the provider before they are kept in the system keychain, and are handed to the host only for the run that needs them. A new `localThreads` bridge capability lists, opens, runs, stops and deletes these threads and streams their replies to the page; it is advertised only when the bundled host supports it. A thread may work only in `~/Overlay Files`, a folder chosen in the system folder dialog, or a folder already approved for this computer. Signing out or quitting stops running threads and keeps their transcripts. The bundled host's ESM build now provides `require()` for the CommonJS packages its model SDKs use.

## [0.3.1] - 2026-11-17

- Run threads on this computer without Node.js installed. The app used to start the Agent Host through `npx`, so a Mac without Node.js could not run a local thread and a Mac with it downloaded the host from npm on first use. The app now ships the Agent Host (0.5.0) and Node.js 24.22.3 inside the signed bundle and starts them directly; nothing is installed or downloaded on the user's computer. `npm run build:agent-host` assembles the bundle from the official Node.js build, pinned by checksum in `native-artifacts.json`, and from `agent-host-bundle/package-lock.json`; the release build runs it, and the license check, SBOM and artifact verification cover it. The download grows by the size of Node.js. `OVERLAY_DESKTOP_DEV_HOST_PACKAGE` is replaced by `OVERLAY_DESKTOP_DEV_HOST_CLI`, the path to another host checkout's `cli.mjs`, for unpackaged builds.

## [0.3.0] - 2026-11-16

- Run agent threads on this computer from a thread, not only from Settings. The bridge gains `localComputer.chooseFolder`, which opens the system's folder dialog so people pick a folder instead of typing a path, and `localComputer.status` now reports the computer's own name (from System Settings), the environment it connected as and its work folder, so the web app knows which threads belong to this computer. Connecting creates `~/Overlay Files`, where threads without a folder work. The computer connects under its own name instead of its network host name. The app says "this computer" instead of "Mac".
- Remove the Agent host harness mode: the embedded host no longer starts Codex, Claude Code or Hermes over ACP. `agentHost.start` now only connects This Mac with local tools, and host status no longer reports an adapter.
- Add This Mac: Overlay agents can use this Mac as a Computer. The embedded Agent Host (now 0.5.0) can start with `--local-tools` and no third-party harness. The bridge gains the `localComputer` capability (status, macOS Screen Recording and Accessibility permission requests, and a per-device "keep available" switch) plus a `localTools` option on `agentHost.start`. With "keep available" on, the saved local-tools host restarts at launch once the session is verified; sign-out turns it off and stops the host. Unpackaged development builds can run a locally packed host through `OVERLAY_DESKTOP_DEV_HOST_PACKAGE` for QA.
- Slim the repository down to the desktop shell: delete the release-gate checklists, internal TODOs, outdated guides and docs, one-off test scripts for the old chat app (Composio, LanceDB, OpenRouter, phase tests, voice QA and their audio fixtures), checks for the removed renderer, the public-export tooling, unused fonts, provider logos, sounds and file icons, and duplicate license files. Settings, system helpers and security code lose the leftovers nothing called (old assistant settings, screenshots/volume/context capture helpers, rate limiter, unused sign-in exchange, panel latency marks).
- Allow the manual `Release macOS` workflow to publish to GitHub Releases; it was disabled while the old release gates were open.
- Drop the Windows/Linux packaging config (the app is macOS only) and the unused WorkOS/Convex environment variables.
- Remove the `electron-log` and `@electron-toolkit/utils` runtime dependencies, which nothing imports anymore.

- Show the Dock's running indicator: the dictation overlay is now a non-activating panel that floats over full-screen apps without briefly turning Overlay into a background app, which made macOS drop the dot under its Dock icon.
- Match the main window's frame to the Overlay theme (from the page's theme colour) instead of the macOS appearance, removing the black outline around the light theme when macOS is in Dark mode.
- Use the current Overlay logo (the black serif O with two eyes) as the app icon on macOS, Windows and Linux, sized to the macOS icon grid so it matches other Dock icons. Delete the outdated orb and "Dawn" logos, tray images and marketing images that the app no longer used.
- Restore ESLint: remove the React plugins left in the config after the web-shell switch (they were uninstalled, so lint crashed), drop disable comments that no longer suppress anything, and run `npm run lint` in the clean-clone CI so a broken config fails the build.
- Explain cloud dictation refusals: a workspace without billing, a member who may not use its billing, or exhausted workspace credit now show what to do (set up Billing or pick a local model) instead of "Cloud dictation failed (402)".
- Keep a new recording active when a cancelled take finishes its pending worklet flush.
- Normalize provider whitespace and preserve spacing between successive dictation insertions.
- Register initial window visibility before navigation to avoid missing a fast first render.


- Start microphone capture independently of cloud session admission, prepare a suspended PCM graph at launch, and capture WAV directly without a whole-recording decode.
- Replace the recorder box with a non-focusable, bottom-centered capsule, real audio meter, reduced-motion support, finish/dismiss controls and temporary retry/copy recovery.
- Add microphone selection, cancellation of inference, frontmost-app delivery checks and clipboard preservation. Audio/results remain in memory and expire after 60 seconds.

- Cancel pending microphone permission requests safely; stale captures cannot start behind a hidden dictation HUD or stop a newer recording.

- Retain notification click handlers after delivery, restore minimized windows and clear delivered alerts on sign-out.

- Convert captured audio to PCM WAV before local inference so offline models can decode HUD and composer recordings.

- Use Control+Space for default dictation and report macOS notification permission failures instead of silently losing alerts.

- Fix native dictation HUD startup by isolating its recorder state from the preload bridge, and cover actual audio capture in Electron CI.

- Exercise signed macOS candidates with clean and upgraded profiles in CI before release publication.

- Scope cloud dictation to the trusted calling window’s workspace route.

- Include pinned tokenizer files in local Whisper model downloads and repair
  existing downloads so first-use dictation can run without networking.

- Keep floating panel identity across conversation URL changes and reloads.

- Let Quit finish while a floating panel is open, while keeping ordinary panel
  close actions as hide-and-return-focus.

- Use an ephemeral signing keychain with its own password for macOS CI, and
  explain cloud dictation plan limits in the native controls.

- Add opt-in crash diagnostics, clamp floating panels after display changes, and
  allow a failed legacy export to retry while the web app still opens.

- Load the full web app by default with a versioned, origin-checked native bridge.
  Keep dictation, compact chat/notes panels, screenshots, notifications, local
  Agent Host controls and updates; retire duplicate chat/UI/provider code.
- Preserve legacy transcripts, preferences, recordings and knowledge files during
  upgrade. Cancel active microphone capture and native work on web sign-out.
- Exercise the sandboxed bridge and package the native app in macOS CI.

### Added

- Public history-free source repository at
  [LayerNorm/overlay-desktop](https://github.com/LayerNorm/overlay-desktop).
- Documented Ask for approval vs Full access host-execution modes.
- SUPPORT.md and expanded README for self-hosting, permissions, and troubleshooting.

### Security

- Removed fake runtime sandbox IPC that claimed isolation without providing it.
- Coding tools (`code_*`) execute via `execFile` argv arrays (no shell interpolation).
- Convex deployment URLs resolve from environment / build define only (no hardcoded slugs).
- Official website download APIs remain fail-closed until Gate B.

### Changed

- Canonical development remote is LayerNorm; private DevelopedByDev history is archived.
- Dependency batch: TipTap 3.29, groq-sdk 1.x, GitHub Actions release pins, Storybook 10.5.

## [0.1.23] - prior

Pre–public-source builds lived on private release infrastructure. Tags
`v0.1.19`–`v0.1.23` on the private `overlay-releases` repository were drafted
and are not the recommended public distribution channel.
