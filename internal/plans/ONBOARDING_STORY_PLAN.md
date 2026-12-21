# Onboarding story

Status: Phase 1 (web and the Chrome side panel) is built and tested on its PR Preview in light and dark: Free, a paid workspace, Teams opening Stripe sandbox checkout, and Skip setup. The iPhone app passes over the tour with Continue. Phases 2 and 3 are not started.

New accounts get an animated story told by Overlay instead of a question-and-answer chat. The
approved design is the Proposed → Newcomers view of
`internal/plans/mockups/onboarding-by-surface.html`. Returning people are unchanged: they choose a
workspace and the app opens.

## The story (flow 5)

| Chapter | What happens | Server step |
| --- | --- | --- |
| Hi, I'm Overlay | The O appears. Overlay introduces itself and asks for a name, filled in from sign-up. | `name` |
| Learn about you | What do you do (one choice), and what do you want to use me for (several). | `about`, `daily` |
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
- A new `tour` step sits between `connections` and `task`, so a reload during the tour resumes there.
- The first task runs with the personal chief in a personal workspace and with Overlay elsewhere, as
  in flow 4.
- Free saves the task as a draft (`finish` with `start: false`). It can start once the workspace can
  run tasks.
- Members who can't manage billing, and workspaces waiting on payment or recovery, see the existing
  payment controls instead of the plan cards.
- Reduced motion turns off the flights and pops, and messages appear at once.

## Phases

1. **Web and Chrome (this change).** `src/app/_components/onboarding/story/`. `start` without a
   prefill uses flow 5; Overlay Desktop's prefilled start stays on flow 4.
2. **Overlay Desktop.** Run the story after the welcome and drop the Who and About screens.
   Desktop's own step (bring your setup, this computer) is asked during the story, with Free.
3. **iPhone.** Replace the four-page intro with the story, using native controls, and remove the
   account-wide "seen" completion (`/api/v1/onboarding/complete` from mobile).

## Not tested yet

- Finishing a Stripe sandbox payment and returning into the plan chapter.
- Reduced motion and a workspace member's run.
- Phases 2 and 3.
