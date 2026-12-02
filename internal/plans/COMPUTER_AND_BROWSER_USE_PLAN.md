# Computer and browser use

Status: Phase 2 is merged and deployed to web. Agent Host 0.11.1 is on npm, and Desktop 0.10.1 ships it with agent-desktop
1.3.1; `ax-helper` is removed. On a real Mac (2026-12-02), an agent flipped a System Settings switch and back by name and
snapshotted Finder, with no screenshots; typing, values and keys stopped for approval. Untested: the Finder rename and
the Move to Trash hold after approval, and the Mail send (this Mac has no Mail account). agent-desktop can't see windows
on another desktop (Space). Phase 1 continues `CHROME_WEB_STORE_SUBMISSION.md`; Phases 3–4 are not started.

## Goal

Agents should use a person's Mac and browser as reliably as a careful person does: find the right control by name,
act without stealing the mouse, and confirm the result. Today they can't do this well:

- **This Mac** (`packages/overlay-agent-host/src/local-tools-macos.ts`) works only from screenshots and pixel
  clicks, starts a new `osascript` process for every action, sees only the main display, and can't target an app or
  window. The desktop app ships `ax-helper`, which reads the accessibility tree, but no agent tool uses it.
- **The extension** (`chrome_browser`) drives the person's real Chrome with strong safety rules, but its clicks are
  synthetic events that some sites ignore. It has no screenshots, frames, uploads or downloads.
- **Overlay-owned browsers** (This Mac's Chrome profile and the cloud Python driver) use our own small DevTools
  clients, with the same gaps.

## Decisions

- **Adopt [agent-desktop](https://github.com/vercel-labs/agent-desktop)** (Apache-2.0) as the main desktop driver. It
  reads each app's accessibility tree and gives every control a short name (a ref) to act on, without moving the
  pointer or taking focus. It works on macOS, Windows and Linux.
- **Adopt [agent-browser](https://github.com/vercel-labs/agent-browser)** (Apache-2.0) for browsers Overlay owns. It
  sends real input over the DevTools Protocol and adds screenshots, frames, uploads, downloads, console and network.
- **Keep the extension for the person's own Chrome.** agent-browser needs the DevTools Protocol, which an extension
  can reach only through the `debugger` permission. That permission shows a "being debugged" banner and makes
  Store review harder, so the extension keeps its own driver.
- **Keep Overlay's safety layer.** Approvals, risky-click checks, approved folders, password and card field refusals,
  and the rule that automations never use a person's Mac stay in Overlay's code, not in either tool.
- **Pin versions and wait.** Both move fast. Pin exact versions, respect `minimumReleaseAge` (seven days), and
  upgrade deliberately with the host tests.
- **Keep the fallback.** Screenshot and pixel input remain for apps with little accessibility, such as canvas apps,
  games and some Electron apps.

## Phase 1: Publish the extension

Finish `CHROME_WEB_STORE_SUBMISSION.md`: the privacy policy is approved and published, then the owner submits the
current build. No driver changes go in before approval, so review isn't reset.

## Phase 2: Accessibility-first computer use on the Mac

- Bundle agent-desktop's signed binary with Agent Host (an exact-version dependency of
  `@layernorm/overlay-agent-host`), and sign and notarize it inside Overlay Desktop. Overlay Desktop stays the app
  that holds the Accessibility and Screen Recording permissions.
- Add a `computer_ui` tool: `snapshot` (one app or window), `find`, and actions on a ref (click, type, set value,
  select, toggle, expand, scroll). Add `apps`, `windows`, `focus` and `launch`. It goes in the existing computer
  tool group with a `LATER_GROUP_MEMBERS` entry.
- Tell agents to snapshot first and use screenshots only when the tree is empty or unclear.
- Apply the same approvals as `computer_input`: typing and keys need approval in Ask, and controls whose names
  look like sending, buying or deleting need `confirm: true`. Snapshots can hold private content, so they are
  never logged and are marked untrusted for the model.
- Then delete the unused `ax-helper`.

**Done when** an agent can, on a real Mac, rename a file in Finder, change a System Settings toggle, and send a
draft in Mail after approval, using refs and no pixel clicks.

## Phase 3: agent-browser for Overlay-owned browsers

- Replace the This Mac Overlay Chrome profile driver with agent-browser attached to that same profile over
  loopback, keeping one profile so sign-ins persist.
- Replace the cloud computer's Python DevTools code with agent-browser on Linux, keeping the input lock,
  takeover rules and risky-click checks in `computer-desktop-driver.md`.
- Add screenshots, frames, uploads, downloads, console and network to `computer_browser`. Uploads read only from
  approved folders, and downloads land in one.

**Done when** the browser tests pass on both This Mac and a cloud Computer, including a site that ignores
synthetic clicks and a form inside a frame.

## Phase 4: Windows, and real input in the extension

- **Windows:** agent-desktop's Windows adapter lets This Mac become This Computer, once there is a Windows Agent
  Host build. That is a separate decision.
- **Extension real input:** once the extension is live, the owner decides whether to request `debugger` for sites
  that ignore synthetic events. If yes, ask only when browser control is turned on, and explain the banner.

## Risks

- A young dependency in the main path. Pinning, the seven-day wait and the fallback limit the damage.
- A bigger desktop download and one more binary to notarize.
- Accessibility trees vary by app. Track which apps fall back to screenshots.

## Docs to update with each phase

`local-computer.md`, `computer-desktop-driver.md`, `chrome-extension.md`, `tool-catalog.md`, `surfaces.md`,
`THIRD_PARTY_NOTICES.md` in `apps/desktop`, and `CHANGELOG.md`.
