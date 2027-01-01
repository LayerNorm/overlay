# Computer use overhaul

Status: Phases 1 and 2 and the relay part of phase 3 are built on `claude/computer-use`, not merged or released. Replaces
the Mac parts of `COMPUTER_AND_BROWSER_USE_PLAN.md`. Not done: the 25 measured tasks (phase 0), the same lists for
`computer_browser`, and running actions while the model is still writing. Not tested: games, iPhone Mirroring, Electron
apps, and the relay against a live backend.

## Goal

An agent can do what a person can do on their Mac, at a steady pace, and the person can always see what it is using.
Capability and speed come first. New risk checks are out of scope for now; Stop must always work.

## Why it is bad today

- **It looks more than it acts.** In a sample of local runs, about 60% of screen, app and browser calls only looked
  (pictures, trees, window lists). Each look and each action is a separate model turn, because every action's result
  tells the agent to look again. This loop, not process startup, is the main cost.
- **Finding things fails.** About 1 in 7 `computer_ui` calls failed, mostly because an app, window or control wasn't found.
- **Three tools for one screen.** `computer_ui`, `computer_input` and `computer_screenshot` have different coordinates
  and rules, so agents switch between them and lose their place.
- **The cursor covers only some actions.** agent-desktop draws it for its own commands. Input the host sends itself
  (`scroll_at`, `drag_at`, `type_in`, some clicks), `computer_input` and thinking time have no cursor.
- **No idea of background or full control.** The agent has to guess, and the person is never told which it is.
- **Cloud threads wait on polling.** The relay checks every 250 ms on one side and 150 ms on the other.

Keeping agent-desktop running through its `mcp` mode was measured and doesn't help: commands take about as long.

## Decisions

- **One tool, `computer_use`**, replaces the three screen tools. It is also the name people see for the whole group:
  apps, screen, browser and terminal. Terminal, browser and files keep their own inputs, since one huge input makes
  models worse at all of them.
- **Order of methods:** command or script, then browser page, then app controls, then pixels. Most reliable first.
- **A list of actions per call.** Overlay runs them in order and stops at the first surprise.
- **Every call returns the new state.** Overlay waits for the window to settle, then returns what changed and a
  picture when useful. The agent never has to ask to look again.
- **One native Mac helper** (Swift, always running inside Overlay Desktop) owns reading controls, screen capture, input,
  the cursor and the status display. agent-desktop is gone.
- **No compatibility path.** The old tools are removed when `computer_use` ships, with saved agents moved over.

## Background and full control

| Mode | When | What the person sees |
| --- | --- | --- |
| Background | App controls, or input sent to one window | The agent's cursor stays in that window, and a pill says "Using Finder in the background" |
| Full control | Games, drags between apps, apps that ignore background input | A screen border and "Overlay is using your Mac. Press Esc to stop" |

Overlay chooses, not the model. It starts in the background and checks that the action had an effect. If it didn't, and
nothing was sent or repeating is harmless, it asks for full control once per task. It remembers what worked for each
app. When the person uses the mouse or keyboard during full control, the agent pauses, then looks again before it continues.

Approving a task's computer use covers its typing and keys. Asking for each one would bring the turn-by-turn feel back.

## Phases

### 0. Measure

Write 25 real tasks across Finder, Settings, Notes, Chrome, Slack, Figma, a canvas app and moves between apps. Record
success, total time, model turns and time per step. Run it before and after each phase.

**Done when** the current numbers are recorded privately, not in this public repository.

### 1. End the look, act, look loop

Ship `computer_use` with action lists and automatic results on the current drivers. Find apps and windows by close
match, and wait for a control to appear instead of failing at once. Do the same for `computer_browser`.

**Done when** the tasks take half the model turns, and not-found failures drop by half.

### 2. Native helper

Live capture of a window or any display, a cursor that stays up for the whole task, real input with held keys and
curved drags, background and full control, the status pill, and Esc to stop.

**Done when** the cursor never disappears during a task, a local action starts within 50 ms, and the person can always
tell which app and mode is in use.

### 3. Continuous

Run each action as the model finishes writing it, instead of waiting for the whole call. Let the person choose a fast
model for screen work. Replace relay polling with push for cloud threads.

**Done when** there are no visible pauses between actions in one list, and 20 of the 25 tasks succeed.

### 4. Everything else

Repair the failures the tasks show, app by app. Then test live video with a model that accepts it, and bring the same
tool to cloud computers and Windows.

## Limits

macOS keeps some things for the person: passwords, Touch ID, the lock screen and some protected video. The agent should
stop and hand over clearly.

## Unknowns

- Whether each supported model provider streams tool input early enough for phase 3. Test it before building.
- How many apps ignore background input. The phase 0 tasks will show this.
- Why the cursor sometimes disappears between agent-desktop's own commands. This hasn't been reproduced.
