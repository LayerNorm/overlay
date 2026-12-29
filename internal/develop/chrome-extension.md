# Chrome extension

The Overlay Chrome extension (`apps/chrome`) is a side panel that frames the web app, the way
the desktop app loads it. Everything in the panel (sign-in, chats, agents, files, settings,
models) is the web app; the extension adds only what a web page cannot do on its own, over a
small `postMessage` bridge. Plan and remaining phases: `internal/plans/CHROME_EXTENSION_PARITY_PLAN.md`.

## Local threads on macOS

With Desktop 0.13.0 or newer running, Overlay for Chrome 0.7.0 or newer installed and browser access enabled, the extension connects to the native host
`works.overlay.desktop`. The worker checks the Chrome session and Desktop checks its own session and
the online browser enrollment in that workspace. Consent version 4 explains local access. Disconnecting
the browser ends the link. The cloud browser channel continues to work without Desktop, and threads on this computer use it
when this direct link is missing (`private-threads.md`, "The person's own Chrome").

The panel uses the existing **Runs on** picker and sidebar. New threads default to Cloud in the panel.
Choose this computer to run locally. Reloading reads the same thread from Desktop. Sync is optional.
Only the app frame can reach the thread bridge. Page scripts cannot request local operations.
The worker serializes cloud and local browser calls together so site approvals and Stop govern both.

For the macOS integration test, build with `VITE_OVERLAY_APP_ORIGIN=http://localhost:4780` in
`apps/chrome`, then run `node e2e/local-threads.mjs dist`. It uses Chrome for Testing, a temporary
profile and database, Desktop's thread service and the installed Agent Host. Electron session, server
and model responses are fixtures. Set `OVERLAY_QA_RESOURCES` to test another app bundle's Resources directory.

## Pieces

| Piece | Where | What it does |
| --- | --- | --- |
| Side panel page | `apps/chrome/sidepanel.html`, `src/sidepanel/main.ts` | Frames `<APP_ORIGIN>/app` full-bleed and answers bridge requests from that frame only |
| Consent | `apps/chrome/src/consent.ts`, `src/sidepanel/consent-screen.ts` | What Overlay can read, asked before it reads anything, and the saved answer |
| Bridge answers | `apps/chrome/src/sidepanel/bridge.ts` | Reads the tab next to the panel, only when the app asks |
| Service worker | `apps/chrome/src/background/index.ts` | Opens the panel, restarts the connection, and checks who sent each message |
| Connection | `src/background/{device,service,store}.ts` in `apps/chrome` | Device key, signed requests, heartbeat and long-poll; what is stored |
| Browser control | `src/background/{control,sites,panels,picture,upload}.ts` in `apps/chrome` | Agent tabs, the person's own tab, site permission, Stop, screenshots and uploads |
| In the page | `src/page/{actions,ui}.ts` in `apps/chrome` | The action itself, and the border, its label and the approval bar |
| Approval page | `apps/chrome/agent-tab.html`, `src/control-bar.ts` | The extension's own place to ask about a site; the side panel shows the same bar |
| Server | `src/server/computers/local/BrowserService.ts`, `src/server/tools/tools/browser-executes.ts`, `packages/overlay-agent-bridge-protocol/src/browser-tools.ts` | Finds the person's browser, runs `chrome_browser`, and defines the requests both sides check |
| Connecting by itself | `src/components/chrome/{ChromeBrowserLink.tsx,chrome-browser-connection.ts}` | Keeps this browser connected to the workspace on screen, and tells the panel which page it shows |
| Settings → Browser | `ChromeBrowserSettings.tsx` | Turns tab reading, tab sharing and browser control on and off, and lists sites; only in the side panel |
| Bridge contract | `packages/overlay-chrome-bridge` (`@overlay/chrome-bridge`) | Extension id and origin, message types and parsers, page-text limit, the attached file's format |
| Web side | `src/components/chrome/chrome-extension.ts` | `isChromeExtensionFrame`, bridge requests, `navigateToExternalFlow`, `CHROME_HOME_PATH` |
| Signed-out home | `src/app/auth/chrome/` | Sign-in opens in a normal tab; the panel polls the session and opens the app. The website's sign-in pages redirect here inside the panel |
| Current tab | `src/components/chrome/{CurrentTabChip.tsx,current-tab-store.ts}`, `src/shared/chat/current-tab.ts` | The message box chip, what it may share and where, and how the agent gets it |
| Add this page | `ChromePageAttachItem` in `src/features/chat/components/ChatComposerAttachMenuItems.tsx` | + menu row that attaches the current tab as a Markdown file |

## Decisions

- **One panel per tab.** The toolbar button opens Overlay beside the tab it was clicked on, and only there: on other tabs
  it hides, and it is there again, with the same page, when the person comes back. So the manifest has no `side_panel.default_path` and
  `openPanelOnActionClick` is off, because either gives one panel beside every tab. The panel's address names its tab
  (`?tabId=`), since Chrome never says. Checked in Chromium 149: Chrome opens a panel only during a click, so an agent
  cannot open one beside a tab it opens by itself. Allowing a site opens it there, and otherwise the label on the page
  offers **Open chat**. Either way it starts in that agent's conversation (`app.location`, `chats`).

- **Frame the web app instead of porting it.** A native side panel had to chase every web
  change (it stopped building when `MessageList` was removed). Framing gives parity for free.
- **One extension id, the Store's.** The Chrome Web Store assigned `ifocbjfegpmkblekhpldamegcplaklln`
  (`CHROME_EXTENSION_ID`). The manifest `key` is that item's public key, so unpacked and preview builds use
  the same id as the Store version, and the web app needs to allow only one
  (`apps/chrome/tests/manifest.test.ts` checks they match). Google keeps the private key. The Store ZIP leaves
  out `key`, because the Store adds its own. Chrome stores data by id, so anyone with a build from before
  0.4.1 loads it again and answers the consent screen, which connects it. Until then the server still lists the old
  id's connection, as offline.
- **Framing.** `src/proxy.ts` sends `frame-ancestors 'self' chrome-extension://<id>`. When the
  full policy is report-only (development), a separate enforced policy carries just that
  directive, because CSP `frame-ancestors` is what makes browsers ignore the static
  `X-Frame-Options: SAMEORIGIN` header from `next.config.ts`.
- **Session.** The framed app uses the normal `overlay_session` cookie. Chrome treats a frame
  inside an extension page as first-party when the extension has host permission for that
  site: the `SameSite=Lax` cookie is sent and storage is not partitioned. Without host
  permission the cookie is dropped (verified in Chromium on 2026-11-28), one reason the manifest has
  `<all_urls>`. Screenshots are the other: `captureVisibleTab` does not accept `https://*/*` with `http://*/*`.
  Chrome shows the same warning for both, and pages that are not http or https stay refused. Sign-in cannot run framed (WorkOS
  refuses framing), so `/auth/chrome` opens it in a tab.
- **Leaving Overlay.** Stripe Checkout and the billing portal, the GitHub App and Slack install
  refuse framing. Call sites use `navigateToExternalFlow(url)`, which asks the extension for a
  new tab inside the panel (`tab.open`, web addresses only; `window.open` is blocked once a
  slow request outlasts the click) and navigates normally elsewhere. Use it for any new full-page redirect to another
  site.
- **The app asks; the extension never pushes.** The bridge only answers `consent.*`, `page.*`, `browser.*` and
  `tab.open` requests from the framed app's exact origin and window. `app.location` has no answer. The app asks
  only while the panel is visible: once a second for the tab's title and address while the current-tab
  chip can show, and when the person opens the + menu. With **Share the tab I’m on** off, only the + menu
  asks. Page text is read only when they choose "Add this page". It is capped
  at `PAGE_TEXT_LIMIT` (60,000 characters); Chrome's own pages are never read.
- **Icons.** `public/icons/` is scaled from the web app's `src/app/icon.png`, so the logo matches
  every other surface. Only the 16px size enlarges the mark on its tile; at the normal scale its
  two eyes blur into one bar. Regenerate all four when the web icon changes.
- **Minimal permissions.** `sidePanel`, `scripting`, `storage`, `alarms`, `tabGroups` and host
  access. No content scripts, `externally_connectable`, `web_accessible_resources`, `tabs` or
  `debugger`. Chrome 137 or later, for Ed25519 keys.

## Consent

The Chrome Web Store counts addresses as browsing activity and requires clear consent inside the product
(`internal/plans/CHROME_WEB_STORE_SUBMISSION.md`). The screen shows once, before the app opens, and "Not now" still
opens the app.

- **The extension enforces it, not the app.** It owns the screen, and its service worker saves the answer in
  `chrome.storage.local`. The app can ask (`consent.request`) or take consent back (`consent.revoke`), never give it.
- **Checked each time, from storage.** The bridge checks before it looks at a tab and again before it replies. The
  service worker checks before it connects, checks in or runs an agent's call.
- **Agreeing turns browser control on,** as the screen says (version 3). Agents still ask about each site.
- **Not now, or turning it off, stops everything.** Any agent call in progress ends, and the extension forgets its
  connection. Agreeing later connects it again, unless the person turned off **Let agents use this browser** itself. Settings also removes the browser on the server.
  The screen can't do that, so after "Not now" a browser that was connected stays listed there, offline.
- **Anything that needs it asks again:** turning on tab sharing or browser control, or choosing "Add this page". Agreeing
  then also turns on tab sharing, as the button says.
- **Everything is above the buttons.** They scroll with the text instead of staying over it, so nobody can agree without
  passing the notice. A new screen ignores answers for 700 ms, and the app behind it is inert.
- **A changed notice asks again.** Raise `CONSENT_VERSION` when what is read, or who gets it, changes. Until the person
  answers, nothing is read and browser control is paused. Agreeing resumes a connection they had already turned on.
- **Nothing is recorded first.** In the side panel, the code turns off PostHog's session recording, heatmaps and dead
  click capture, which PostHog's settings could otherwise turn on remotely. The chip's title stays out of labels, which
  error reports can record.

## Current tab

A chip in the message box shows the tab beside the panel. Its title and address go with the message, so
"what's on this page?" has an answer. The chip itself never lets an agent read, click or type in that tab: for that
the agent calls `use_current_tab`, which asks about the site first (below).

- **Only what is on screen is sent.** A message can take only the tab its own conversation's chip shows
  when it is sent. App and server clean it with the same `parseCurrentTab`, so both agree: http and https only, no
  username, password or anything after `#`. The rest of the address is kept, including the query, which can
  hold private details, so the chip's tooltip shows it in full. Overlay's own pages are never offered.
- **Where.** Personal chats, and threads with one person and one agent that Overlay runs. Never shared
  rooms, temporary chats, image or video requests, automations, guided setup, or messages to outside
  agents, which would not receive it. It is hidden while a reply is running, so queued messages never
  carry a tab. The server also drops it for shared rooms, child runs and automations.
- **× lasts until a message is accepted,** even if the person switches tabs or a send fails.
- **The switch** (Settings → Browser) is saved on this device. It is on once the person agrees, unless they turned it off before. If browser storage is
  blocked, the choice lasts until the app reloads.
- **A website chooses its own title.** The tab is marked untrusted and kept out of the message: that text
  decides which tools are offered, who is mentioned, and the run's goal. `withCurrentTab` adds it as a
  separate message just before. The run's input holds it, and an agent's reply can repeat it. Retries do not
  send it again.
- **The sent message keeps the tab** (`conversationMessages.currentTab`), so the person sees what went with it.
  Convex saves it only where no one else can read the room (`conversationAudienceIsShared`). It is never part
  of the message text.

## Browser control

In Settings → Computers this browser is shown inside the computer it runs on (`local-computer.md`, "One entry per computer").

The agent calls `chrome_browser`; the server sends it over the This Mac channel (`local-computer.md`)
and the extension runs it. The extension enforces these rules itself, whatever the server sends:

- **It connects by itself.** Once the person agreed, the side panel connects this browser to the workspace on screen, and
  moves it when they work in another workspace there, unless an agent is using it. Only the focused panel may move it. Before 0.6.0 it stayed off until they
  found the switch, so agents reported a browser in use as offline. The extension decides whether the app may (`autoConnect`, `idle`): never
  without consent, or after they turned it off or removed it in Settings → Computers (`turnedOff`). Only a visible panel connects, and one
  at a time (`CONNECT_LOCK`), because connecting replaces the last connection.
- **Connecting.** The app creates a single-use code and hands it to the extension, which makes
  a key that cannot be exported. The app approves only the pending browser whose id and phrase that
  extension reported. Turning it off stops the extension first, then removes the browser on the server.
  If connecting fails after the code is used, the app turns the extension off and removes that browser; the
  server also drops one nobody approved, once its code has expired and the workspace is at its limit.
- **Only the person's own request.** An agent can use the browser only in a run started by a message that
  person sent themselves from a signed-in session (web, desktop or the side panel). Automations (agent-owned
  too), agents asked by other agents, Work tasks, Slack, API keys, outside apps, bare access tokens (the
  mobile app), and copied or imported messages are all refused, and so is anything new, because the rule is positive:
  - **Agent threads:** the message route marks the message with its own server-only mutation,
    `markSentDirectly` (`sentDirectly`). Author and turn id prove nothing: automations, tasks, Slack and
    outside apps save messages as the person, and API callers choose their turn id. Every tool step reads the mark again
    (`directRequestAt` in `src/server/agents/direct-request.ts`), so a message queued behind a busy agent
    keeps it. If it cannot be saved or read (the message is no longer in the conversation's latest 100),
    the browser is refused and the message still sends.
  - **Threads on this computer:** the turn's token must have been asked for by a signed-in session (`directRequest`).
  - **Personal chat:** the run must have been started by a session (`PersonalHarnessAuthentication`).
- **One browser per request.** A run uses the person's newest connection when they made the request, worked
  out from stored times, so heartbeats, going offline, removal and later connections never move it. Tabs,
  "Allow once" and Stop are stored per browser and would not follow. A browser connected later works from the next message.
- **Convex first, or nothing.** Web deploys before Convex, and Convex without these rules would let
  another admin approve a pending browser. Creating a code for a browser, using one and approving a browser all need
  `browserRulesReadyByServer` to answer; a missing function refuses them.
- **One workspace at a time.** Settings names the workspace the browser is connected to. Elsewhere it is not connected. When someone asks for "my browser" or Chrome in personal chat,
  `chrome_browser` is offered anyway (never in automations), so its result can say what to turn on.
  `chromeBrowserNote` tells agents not to use a Computer, a connected app or a cloud browser instead:
  without it, a preview QA agent asked the person to connect a cloud browser.
- **The person's own tab.** `use_current_tab` gives the agent the tab the side panel was opened for, even if
  another is in front by then. With several panels open, it is the one showing that conversation, then the one used last.
  With none it is refused: opening the panel is how a person points at a tab (`panels.ts`).
  - A new tab, or another of Chrome's own pages, is taken without a question, because nothing on it can be read. The
    agent can open a site in it, which is asked about then.
  - The usual site question comes first, and the tab is the agent's only after it is allowed.
  - It lasts for that one request (`borrowed` holds the `runId`). The next message has to take it again, because the
    person may have moved on.
  - While an agent works in it, the tab is in a group with the agent's name and has the same border and label as an
    agent's own tab. It leaves the group when control ends (`syncLent`). A pinned tab, or one already in the person's
    group, is not grouped.
  - Their tab is never closed, moved, brought to the front or replaced by `agent-tab.html`. Going to a new
    site from it is asked about only in the side panel.
- **Otherwise, agent tabs only.** Apart from that, an agent can use only tabs the extension opened for it. When it clicks a link that
  opens a new tab, the page hears the click but the extension opens the tab, with the usual site question
  and no opener. Chrome can't say whether the person or a page opened any other new tab, so agents never
  get one, including those a page's script opens. They sit in
  its tab group, in a separate window that does not take focus. Tabs belong to the conversation
  (`sessionId`), so "pause it" in the next message still works. Stop and "Allow once" belong to the
  run (`runId`).
- **One exact host per site**, without `www.`, plus the port. Plain http is a separate site. Hosts under
  one domain can belong to different people, so this is stricter than the planned whole domain.
- **Where it asks.** A page can draw over anything the extension draws on it, so the bar on a page can
  only allow that page's own site. Every other site is asked about on `agent-tab.html`, before it loads.
  The side panel can answer both. Every bar ignores its first 700 ms, and the one in a page ignores clicks
  the page makes. "Don't allow" is kept; no answer is not.
- **A question stays with its site.** A site that opened a tab can send it elsewhere while a question is
  showing, then disguise the redrawn question so a real click allows the first site. So an answer from a page
  counts only if Chrome reports that page's address (`sender.url`) is on the site asked about, the site is
  checked again wherever the question is drawn, and a tab leaving the site ends the question (`page_changed`).
- **Stop does not move.** In the side panel it is the same button in the same first row, with any question
  below it, so a click meant for Stop never lands on an answer.
- **After a click.** A click can load a new site before it is asked about. Nothing on it can be read or
  used until it is allowed, and the agent sees only its origin, not its full address or title.
- **Always refused.** Overlay's own pages (an agent could approve its own requests there), the Chrome Web
  Store, and anything that is not http or https. Typing, choosing and keys in password, one-time-code,
  card and bank fields are also refused; names and labels identify fields that do not declare themselves,
  so an unusual one can be missed. Snapshots, page text, names and `wait_for` leave out what is typed in
  fields and editors, including everything nested in an editor. They read around editors and never change
  the page, so they cannot take focus.
- **Page text is data.** Every result or error that quotes a page, including tab titles, addresses, labels and
  list options, tells the model it is untrusted.
- **Acting on the right thing.** The page code checks its origin again before acting. Refs live in the
  extension's isolated world, where a page cannot change them, and start with a value unique to that page.
- **Stop.** Every call has an `ended` flag, checked before each step, so a stopped call cannot act.
  `cleared` goes up whenever control is taken away. State is saved only if it has not changed, and drawing
  is checked again afterwards, so nothing brings the controls back after Stop or turning the browser off.
- **After a refusal** the tab reloads the page it was on. `goBack` does not work: Chrome skips pages nobody
  clicked in. Without the `tabs` permission it also hides the address of the extension's own page.
- **Works on plain http too.** Page code cannot use secure-context APIs such as `crypto.randomUUID`.

- **Screenshots.** `screenshot` returns a JPEG in the page's own pixels, at most 1,568 on its longest side, so a model
  reads positions in the same picture it is given. Chrome captures whatever is in front in a window, so the tab must be
  in front before and after, with no switch between, or the picture is thrown away. An agent's tab is brought to the
  front of its own window; the person's is not, and is refused while they look at another. The extension's own border and
  label are hidden, and fields it treats as private are covered, as are frames named like a payment form.
- **Positions.** `click`, `hover` and `drag` take `x` and `y` from the latest screenshot when there is no ref. If the
  page has scrolled or changed size since, they are refused (`stale_screenshot`), so a click never lands on something
  the agent has not seen. A position in a frame from another page is refused. A name that sounds like send, buy, post
  or delete still needs `confirm: true`, also for the place something is dropped.
- **Dragging.** Items that are `draggable` get Chrome's drag events with one `DataTransfer`, and a place that does not
  cancel `dragover` takes no drop, which the agent is told. Everything else gets pointer and mouse moves. Stop ends a
  drag before it drops.
- **Uploads.** `upload_file` needs approval when permissions are Ask, and names the file the person is asked about. The
  server checks that the person can read the file, that the name is its real one and that it is at most 20 MB, then
  sends a short-lived address (text kept in the file's row comes inline). The extension fetches it without cookies and
  puts it in the page's file field, or drops it on a drop area. Images pasted into chat are not saved files, so they
  can't be uploaded this way.

Known limits: events are synthetic, so some sites ignore them; a key only reaches the page's own code (except
Enter, which submits a form from an input), and the agent is told so; tabs a page's script opens can't be used; sites in frames are not read; and Chrome
can block sound that starts without the person's own click. On YouTube in a new Chromium profile, the
video opened but stayed paused, even after a synthetic click on Play. Chrome may allow it on sites
where the person often plays media (not tested). Snapshots report whether media is really playing, and
the tool tells the agent to ask the person to press Play. When testing this, do not use Playwright's
`evaluate`: it counts as a click and unlocks sound. Downloads, form fill, console and network are not built. Chrome's
PDF viewer gives the page no text, so `snapshot` and `read_text` on a PDF answer `pdf_page`: open each page with
`new_tab` at `#page=2&view=Fit` and take a screenshot. Changing only the `#page` of a PDF that is already open does not move it.

- **Approval rule.** `chromeBrowserRequiresApproval` is in `computer-tools.ts`, not `browser-tools.ts`. The admin
  app builds that source file through tools-core, and its build cannot follow another file's `./x.js` import.
  After changing what tools-core imports, run `bun run admin:build`; the typecheck does not catch this.

### Targeted observations in signed-in Chrome

For a named control, use `chrome_browser` with `action: snapshot` and `target` set to its exact name.
This is an observation, never an activation. The extension returns a matching visible ref first, then
checks page accessibility semantics (including ARIA names and open shadow roots) if no ordinary ref
matches. Multiple matches in a tier return `handoff`. This projection is **not** the platform AX tree:
there is no debugger permission, closed shadow traversal, or desktop fallback.

If neither tier matches, the same authorized tab returns a masked image. The model must identify one
unambiguous target and issue a separate action through the usual approval policy. Otherwise ask the
person. This is not automatic OCR or an automatic retry of a failed gesture. `double_click` emits a
synthetic dblclick, not two potentially consequential click activations. Trusted input still requires a person.

A new targeted lookup replaces the previous targeted ref. Clicks consume targeted refs, and successful coordinate clicks and drags consume the picture. Coordinates also expire after two minutes or a run change. The extension compares a fresh masked render
against a session digest and rechecks document, viewport, scale, tab and grant before dispatch. Animated
content can therefore invalidate otherwise useful coordinates. No image bytes are kept in session storage;
the returned image still goes to the model and can contain visible page data outside masked fields.
After a gesture inspect the new observation; on uncertain outcomes never replay. Stop, denial or lost
access ends the attempt. The synthetic statements regression lives in `apps/chrome/e2e/browser-control.mjs`.

## Building and testing

- `bun run check` in `apps/chrome` (typecheck, Vitest, Vite build to `dist/`), plus
  `bun run --cwd packages/overlay-chrome-bridge test`. CI: the `Chrome extension` workflow.
- The build frames `https://overlay.works` by default. For preview QA or local work build with
  `VITE_OVERLAY_APP_ORIGIN=https://pr-<n>.preview.overlay.works bun run build` (or
  `http://localhost:3000`), then load `apps/chrome/dist` unpacked from `chrome://extensions`.
  Any other `http:` origin is refused.
- **Store ZIP:** raise the version in `package.json` and `public/manifest.json`, then run `bun run package` in
  `apps/chrome`. It makes a fresh production build without `key`, stops if the build would use any server but
  overlay.works, and writes the ZIP to the gitignored `release/`. It never touches `dist/`. Chrome blocks
  extensions on the developer dashboard, so the owner uploads the ZIP.
- Branded Chrome no longer accepts `--load-extension`; automated checks use Playwright's
  Chromium with `launchPersistentContext` and `--load-extension=apps/chrome/dist`. An extension
  page opened as a tab (`chrome-extension://<id>/sidepanel.html`) behaves like the panel.
- Browser control in real Chromium, against a stand-in server and hostile pages (not in CI yet): see the
  commands at the top of `apps/chrome/e2e/browser-control.mjs`. Run it after any change to
  `src/background` or `src/page`. Build to another folder, so a `dist/` loaded in Chrome is not replaced.
