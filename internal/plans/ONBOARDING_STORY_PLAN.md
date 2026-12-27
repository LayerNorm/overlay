# Onboarding story

Status: Phases 1 and 2 (web, the Chrome side panel and Overlay Desktop) are built, now as one question per screen instead of an animated chat; what is untested is listed below. Phase 3 is not started; the iPhone app passes over the new steps with Continue.

New accounts answer one question per screen, asked by Overlay, on the same page design as signing in
(`src/components/stage/`). Returning people are unchanged: they choose a workspace and the app opens.

## The screens (flow 5)

| Screen | What it asks | Server step |
| --- | --- | --- |
| Name | Overlay introduces itself and asks for a name, filled in from sign-up. | `name` |
| Role, then uses | What do you do (one choice, which moves on by itself), and what should I help with (several). | `about`, `daily` |
| Your AI | A plan (ChatGPT, Claude and others) or an API key. On desktop, also a key kept only on that computer. Connections are personal. Can be skipped. | `memories` |
| Memories | Paste what another assistant knows. Saved as personal memories. Can be skipped. | `memories` |
| Other AI tools (desktop) | Instructions, skills, agents and MCP servers from Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI. Can be skipped. | `connections` |
| This computer (desktop) | Says what connecting allows, with one button to connect. Folders and permissions follow once connected. Can be skipped. | `connections` |
| Apps | Real connections, as in Extensions. Can be skipped. | `connections` |
| Tour | The rail appears, and Agents, Work, Files, Extensions and Automations light up in turn. | `tour` |
| First task | A task assigned to Overlay is created. | `task` (draft, save) |
| Plan | Free, Personal or Teams. Paid plans go through Stripe Checkout and come back. Shown only when the workspace can't run tasks yet. Teams invites are sent once the plan is active. | `task` |
| End | Work opens with the task running (or saved, on Free). | `finish` |

The server owns the steps, as in flow 4: the session records each answer, and the transcript is
saved to the Overlay thread. The screens and their copy live in the client.

- Back works on every screen. Within a step it is the client's; between steps the server's `back` action reopens the
  step before, keeps every answer and asks the next question again with the answer picked.

- Flow 5 profile steps are name, about and daily for everyone, members included. "How did you hear
  about Overlay?" and the team question are gone: the plan screen decides the team.
- A reload inside a server step opens that step's first screen; what was connected or imported shows as done.
- A new `tour` step sits between `connections` and `task`, so a reload during the tour resumes there.
- The first task runs with the personal chief in a personal workspace and with Overlay elsewhere, as
  in flow 4.
- Free saves the task as a draft (`finish` with `start: false`). It can start once the workspace can
  run tasks.
- Members who can't manage billing, and workspaces waiting on payment or recovery, see the existing
  payment controls instead of the plan cards.
- Reduced motion turns off the entrances, and the tour lights up at once.

## Phases

1. **Web and Chrome.** `src/app/_components/onboarding/story/`.
2. **Overlay Desktop.** The same screens after the welcome, with two of its own. The separate setup screens, the
   `desktopSetup` flag and the prefilled start are removed. A team is chosen on the plan screen, as on the web.
3. **iPhone.** Replace the four-page intro with these screens, using native controls, and remove the
   account-wide "seen" completion (`/api/v1/onboarding/complete` from mobile).

## Not tested yet

- Finishing a Stripe sandbox payment and returning to the plan screen.
- A run by someone who joined a team by invitation.
- Connecting a computer from setup with a live Agent Host: a protected Preview refuses the host, so only the failure
  message and a sample of the connected step were checked.
- Finishing a real Claude or Devin sign-in from setup, and saving a key to the keychain there.
- Phase 3.
