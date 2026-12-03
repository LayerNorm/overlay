# Computer desktop driver

Computer operations release their wake claim if provider reconnection fails. An expired wake, stop, idle, or bound provision claim is recovered by confirming a stop and settling usage before reserving and resuming the same machine. Recovery requires the exact expired claim and cannot preempt live activity or deletion; failed settlement keeps the computer blocked rather than bypassing accounting.

Recovery claims include `recoveryProtocol: 'computer-recovery-v1'`. Older Convex validators reject this marker, so the web-first rollout cannot stop machines without the new atomic recovery guards. Recovery becomes available after the matching backend is synchronized through the canonical-main release workflow.

Overlay's desktop tools use one provider-neutral Python 3 driver installed inside a desktop-capable sandbox. The driver communicates with the server using one JSON request and response per command. It reports capabilities, captures PNG screenshots, and supports click, move, drag, type, key, scroll, and wait actions. Input uses `xdotool`; screenshots select the first available of ImageMagick `import`, `scrot`, or `ffmpeg` with X11 capture. ImageMagick captures at 8 bits per channel with metadata stripped (`-depth 8 -strip`): its default 16-bit PNG was more than twice the size for the same picture, and every screenshot travels in the model request.

Input failures keep the stable user-facing message and include bounded exit, timeout, or spawn status, the xdotool subcommand, and stderr. Typed text is redacted from stderr.

## Human takeover

Workspace members with access to a Computer can take control while it is ready. The takeover records the controlling user and timestamp. Agent input, browser writes, and URL opening are blocked until control is released. Screenshots, browser snapshots and tabs, terminal sessions, and shell commands remain available. A completed stop or deletion clears the takeover state.

## Apps on a Mac

`computer_ui` is not part of this driver: it runs only on a person's Mac, through agent-desktop in the Agent Host
(`local-computer.md`). On a cloud Computer it returns `not_available_here` without waking the machine, so agents use
`computer_browser` and coordinates there. Its risky-name check (`COMPUTER_UI_RISKY_NAME` in the bridge protocol) adds
trash, erase, discard, empty and uninstall to the browser's list, because those are how Mac apps name deleting.

## Risky browser clicks

The browser driver inspects referenced elements and pixel-click targets before clicking. Submit controls and names that look like posting, sending, purchasing, deleting, or other consequential actions require a second call with `confirm: true`. Personal Chat uses the durable AgentRun approval flow for these actions. Pixel clicks outside the browser or on non-browser windows proceed normally because they cannot be inspected as page controls.

Screenshots default to 1280 pixels wide. Input coordinates are expressed in the latest screenshot's space and are scaled against the display geometry reported by `xdotool`, using the same maximum width. This keeps coordinate conversion deterministic without server-side display state.

Desktop input actions serialize inside the sandbox with `flock` on `/tmp/overlay-computer/input.lock`. Lock acquisition is bounded and returns `desktop_busy` when another action holds the lock. The server installs a versioned driver under `/tmp/overlay-computer` only when its marker check fails. If input, screenshot, or browser tools are missing and `apt-get` is available, it makes one bounded best-effort `sudo -n apt-get install -y xdotool imagemagick chromium` attempt; missing dependencies remain an explicit `desktop_unsupported` result. The Python source's `VERSION` is interpolated from `DRIVER_VERSION`; never write the number twice, because the server rejects a capabilities report whose version differs. When the driver's `capabilities` check itself fails, the error says why (`desktop_driver_failed` with the stage, exit code and output tail in `detail`); only exit 127 with `python3` in stderr is reported as missing Python 3.

## Browser control

`browser_ensure` starts Chromium detached on the desktop display only when `127.0.0.1:9222/json/version` is unavailable. Once CDP is available, it checks `/json/list`, creates and activates an `about:blank` page when none exists, and best-effort checks for a visible Chromium window with `xdotool`, creating and activating a page when needed. Navigation and tab switching activate their selected targets. CDP binds to `127.0.0.1` only. The profile at `$HOME/.config/overlay-browser` persists signed-in state across suspend and resume, and the computer's visible desktop uses this same browser.

The driver uses a Python standard-library WebSocket client for CDP. `computer_browser` supports HTTP and HTTPS navigation, back/forward/reload, text snapshots, ref-based click and type, bounded scrolling, Enter/Tab/Escape/arrows/PageDown, tab listing/switching, and new tabs. A snapshot includes the URL, title, visible text bounded to 20,000 characters, and up to 200 visible interactive elements with `data-overlay-ref` ids and viewport bounds. Actions resolve refs from the page DOM; take a fresh snapshot when a ref is missing or stale.

Browser-writing actions share the desktop input lock. Snapshot and tab listing are read-only and do not lock. If Chromium is missing, the bounded best-effort preparation step also attempts to install `chromium`; `computer_open_url` falls back to `xdg-open` only when browser setup reports `desktop_unsupported`.

## Browser debugging

`computer_browser` has `console`, `network` and `viewport` actions (`browser-debug-driver.ts` in the cloud,
`local-browser-debug.ts` in the Agent Host). None runs JavaScript chosen by the agent. `chrome_browser` doesn't have them.

- **Console** reads what Chromium already stored for the page. **Network** starts recording on the first call, so the
  agent reloads or repeats the action and calls it again. It keeps 300 requests in memory: method, address, type,
  status, time and failure. Headers, cookies and bodies are never kept. Each returns the newest 100. Cross-site frames
  and workers aren't recorded.
- **One session per browser profile, for one tab.** Recording and a changed viewport last only while a connection stays
  open. In the cloud that is a detached process (`flock`, a 0700 folder, 0600 files and socket); on a person's computer
  it is the host process. It ends after 10 minutes without browser actions, or with the tab or browser.
- **Secrets are hidden before anything is stored or returned:** sign-in details, every query value, token-like path
  parts, and keys and secret-looking values in text. This matches patterns, so a secret in free text can get through.
  The Python and TypeScript rules share test cases (`browser-debug-cases.json`); change them together.
- **Clicks:** while the page is resized, or if that can't be checked, coordinate clicks in the cloud need approval,
  because the control under the pointer is unknown. macOS screen input has never had this check.
- **Takeover blocks all three.** Recording is stopped and deleted first, and can't restart for 300 seconds. Only then is
  control saved. The block outlasts any agent action already under way (up to 120 seconds) and the takeover itself. If
  it can't be confirmed, the takeover returns 503 and saves nothing, so it can't undo another one. Each takeover has its
  own block, named by the person and time saved with it. Handing back checks again first and removes only its own
  block. If someone else took control meanwhile, handing back leaves theirs alone. That check and the release are two
  steps, so a takeover saved between them can still be released. Both make one machine call, so they are slower. Chromium's own console history can still include messages
  from the takeover.
- **Older hosts** (no `browser_debug` feature) get `browser_debug_unsupported` before anything is sent.

## Approvals

Typing and key presses through `computer_input`, typing or pressing keys through `computer_browser`, and typing, setting values or pressing keys through `computer_ui` require approval in personal Chat. Confirmed clicks on risky browser controls also require approval in personal Chat. The existing agent-run approval flow stores the request and displays its tool name. Calls without an approval-capable personal run fail closed with `approval_required` before accessing the computer. Unattended automations deny approval-required calls and never execute them.

Screenshots, navigation, scrolling, and ordinary clicks remain unapproved. Risky browser controls are inspected before a coordinate click, so reading and scrolling feeds stay fluid.

## Terminal sessions

`computer_terminal` runs shell commands as machine-owned sessions and does not require desktop capability, so each tool call can start, read, type into, cancel, or list a session without retaining a server process handle. The command is passed as an argument to `sh -c`, not interpolated into the wrapper. Sessions use ids matching `t-` followed by 12 lowercase hexadecimal characters and store `out.log`, `pid`, `exit`, `started_at`, and `command` under `/tmp/overlay-computer/terminals/<id>/`. At most eight sessions may be running at once. Output reads default to 32 KiB and are capped at 64 KiB. Cancellation signals the process group and escalates from INT to TERM to KILL when needed.

The server sends `terminalPrelude` (`cloudAgentPrelude` in the bridge protocol) with each start: it installs `rg` and `fd` on first use and sets `AI_AGENT`, then the command runs in the same shell. Only the command is saved, so `list` shows what the agent ran.

Sessions started with `interactive: true` also have a named pipe (`stdin`), an `input_offset` and an `input.lock`. The command holds both ends of the pipe, so separate driver calls can write to it and its input never ends between writes. Other sessions keep their input closed, because tools such as `rg` read from an open one. `terminal_write` takes the lock, checks the offset, and saves the new offset **before** sending. After a crash, the input may be lost but is never sent twice. Writes are at most 512 bytes, so the pipe takes all of one or none of it. The offset goes back only when nothing was sent (`input_busy`, `terminal_not_running`); anything else is `input_uncertain`. Typed text is never saved in session files, though the command may print it. This is a pipe, not a PTY. Sessions from older drivers can still be read and cancelled.

Use terminal sessions for long-running commands such as builds, servers, and watchers. Poll with `read` and cancel when done. A Computer with a running terminal session is never idle-stopped: the idle check asks the machine (`terminal_list`, without waking a stopped one) and keeps it up, so a long build or render outlives the run that started it and the agent's pauses between tool calls. `harness_wait` waits for a session to end without polling it (`tool-catalog.md`). Session output is stored under `/tmp` and does not survive a machine stop. The gateway environment for a started command is inherited by its process and is never written to session files.

## Saving files

Edits and absolute-path whole-file writes go through `file_replace` (`file-driver.ts`, called by `saveCloudComputerFile`). The server stages the bytes in `/tmp/overlay-computer/staged`, a private folder the driver creates during its capabilities check. The driver takes a `flock` for the real file, copies the bytes beside it, keeps its owner and permissions, checks the revision for edits, and renames. It always removes both temporary files. Edits refuse links; whole-file writes follow them. If the driver doesn't answer, the result is `save_uncertain`, and the agent must read the file first.

## Driver verification

Driver tests use temporary filesystem roots and a dynamically assigned mock CDP port, so concurrent suites cannot consume each other's browser or terminal state. Coordinate-scaling tests supply explicit click approval; the browser suite separately verifies the approval gate. Procfs profile-ownership recovery and terminal process groups require Linux (`/proc` and `setsid`); these cases remain required in Linux CI and report explicit platform skips on macOS.
