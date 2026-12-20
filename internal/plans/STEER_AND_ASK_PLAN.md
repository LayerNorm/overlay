# Steer, queue and questions that come to you

Status: web, backend and desktop code built on `main`; web and backend reach production with the push. The desktop
floating card needs a desktop release (built locally for the owner first). iPhone changes need the next build. Not yet
checked by hand: the floating card over other apps on a real Mac, and iPhone steering on a device.

Approved mockup: `internal/plans/mockups/steer-and-ask.html`. Delete it, and this plan, once the desktop release ships.

## What was built

- Enter steers and Cmd/Ctrl+Enter queues while a reply runs, in every web composer (and so the desktop app and the
  Chrome side panel). A steered message never shows in the queue. Agent threads stop the person's runs and send at once;
  other surfaces send it the moment the run is terminal. See `interface-design.md`.
- iPhone: typing during a reply turns Stop into Send. A tap steers; in agent threads a long press queues.
- `collaboration/needsYou:list` lists, for the signed-in member in one workspace, their agents' blocking questions and
  tool approvals and the tasks in Review they review.
- `NeedsYouCard` answers them in place. In a browser it docks bottom-right; in the Mac app it floats over every app in
  its own window with a menu-bar count (`attention` capability; see `desktop-web-shell.md`).

## Left for later

- The card covers the active workspace only. Other workspaces still reach people through push and the sidebar.
- Private threads on this computer ask only in the thread; their questions live on the Mac, not in Convex.
- iPhone has no card yet (push notifications open the thread), and its personal chats steer but do not queue.
