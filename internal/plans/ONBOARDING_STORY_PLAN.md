# Onboarding story

Status: Phase 1 (web and the Chrome side panel) is live. Phase 2 (Overlay Desktop, plus the provider and memory chapters everywhere) is built; its testing is listed below. Phase 3 is not started; the iPhone app passes over the new steps with Continue.

New accounts get an animated story told by Overlay instead of a question-and-answer chat. The
approved design is the Proposed → Newcomers view of
`internal/plans/mockups/onboarding-by-surface.html`. Returning people are unchanged: they choose a
workspace and the app opens.

## The story (flow 5)

| Chapter | What happens | Server step |
| --- | --- | --- |
| Hi, I'm Overlay | The O appears. Overlay introduces itself and asks for a name, filled in from sign-up. | `name` |
| Learn about you | What do you do (one choice), and what do you want to use me for (several). | `about`, `daily` |
| Connect your AI | A plan (ChatGPT, Claude and others) or an API key. On desktop, also a key kept only on that computer. Connections are personal. Can be skipped. | `memories` |
| Bring your memories | Paste what another assistant knows. Saved as personal memories. Can be skipped. | `memories` |
| Bring your AI tools (desktop) | Instructions, skills, agents and MCP servers from Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI. Can be skipped. | `connections` |
| Work on this computer (desktop) | Says what connecting allows, with one button to connect. Folders and permissions follow once connected. Can be skipped. | `connections` |
| Connect your apps | Real connections, as in Extensions. Can be skipped. | `connections` |
| Show you around | The empty sidebar slides in. | `tour` |
| Chief of Staff | Agents pop in. Agents, Work, Files, Extensions and Automations each fly into the sidebar. | `tour` |
| First task | A task assigned to Overlay is created and flies into Work. | `task` (draft, save) |
| Just you or a team | Free, Personal or Teams. Paid plans go through Stripe Checkout and come back. Shown only when the workspace can't run tasks yet. Teams invites are sent once the plan is active. | `task` |
| Let's get started | The chat gives way to Work with the task running (or saved, on Free). | `finish` |

The server owns the steps, as in flow 4: the session records each answer, and the transcript is
saved to the Overlay thread. The animation and copy live in the client.

- Flow 5 profile steps are name, about and daily for everyone, members included. "How did you hear
  about Overlay?" and the team question are gone: the plan chapter decides the team.
- A reload inside a server step replays that step's first chapter; what was connected or imported shows as done.
- A new `tour` step sits between `connections` and `task`, so a reload during the tour resumes there.
- The first task runs with the personal chief in a personal workspace and with Overlay elsewhere, as
  in flow 4.
- Free saves the task as a draft (`finish` with `start: false`). It can start once the workspace can
  run tasks.
- Members who can't manage billing, and workspaces waiting on payment or recovery, see the existing
  payment controls instead of the plan cards.
- Reduced motion turns off the flights and pops, and messages appear at once.

## Phases

1. **Web and Chrome.** `src/app/_components/onboarding/story/`.
2. **Overlay Desktop.** The same story after the welcome, with its two own chapters. The separate setup screens, the
   `desktopSetup` flag and the prefilled start are removed. A team is chosen in the plan chapter, as on the web.
3. **iPhone.** Replace the four-page intro with the story, using native controls, and remove the
   account-wide "seen" completion (`/api/v1/onboarding/complete` from mobile).

## Not tested yet

- Finishing a Stripe sandbox payment and returning into the plan chapter.
- A run by someone who joined a team by invitation.
- Connecting a computer from the story with a live Agent Host: a protected Preview refuses the host, so only the failure
  message and a sample of the connected step were checked.
- Finishing a real Claude or Devin sign-in from the story, and saving a key to the keychain there.
- Phase 3.
