# Chrome extension

The Overlay Chrome extension (`apps/chrome`) is a side panel that frames the web app, the way
the desktop app loads it. Everything in the panel (sign-in, chats, agents, files, settings,
models) is the web app; the extension adds only what a web page cannot do on its own, over a
small `postMessage` bridge. Plan and remaining phases: `internal/plans/CHROME_EXTENSION_PARITY_PLAN.md`.

## Pieces

| Piece | Where | What it does |
| --- | --- | --- |
| Side panel page | `apps/chrome/sidepanel.html`, `src/sidepanel/main.ts` | Frames `<APP_ORIGIN>/app` full-bleed and answers bridge requests from that frame only |
| Bridge answers | `apps/chrome/src/sidepanel/bridge.ts` | Reads the tab next to the panel, only when the app asks |
| Service worker | `apps/chrome/src/background/index.ts` | Opens the panel, restarts the connection, and checks who sent each message |
| Connection | `src/background/{device,service,store}.ts` in `apps/chrome` | Device key, signed requests, heartbeat and long-poll; what is stored |
| Browser control | `src/background/{control,sites}.ts` in `apps/chrome` | Agent tabs, site permission, Stop |
| In the page | `src/page/{actions,ui}.ts` in `apps/chrome` | The action itself, and the edge, pill and approval bar |
| Approval page | `apps/chrome/agent-tab.html`, `src/control-bar.ts` | The extension's own place to ask about a site; the side panel shows the same bar |
| Server | `src/server/computers/local/BrowserService.ts`, `src/server/tools/tools/browser-executes.ts`, `packages/overlay-agent-bridge-protocol/src/browser-tools.ts` | Finds the person's browser, runs `chrome_browser`, and defines the requests both sides check |
| Settings → Browser | `ChromeBrowserSettings.tsx`, `src/components/chrome/chrome-browser-connection.ts` | Turns it on and off, lists sites; only in the side panel |
| Bridge contract | `packages/overlay-chrome-bridge` (`@overlay/chrome-bridge`) | Extension id and origin, message types and parsers, page-text limit, the attached file's format |
| Web side | `src/components/chrome/chrome-extension.ts` | `isChromeExtensionFrame`, bridge requests, `navigateToExternalFlow`, `CHROME_HOME_PATH` |
| Signed-out home | `src/app/auth/chrome/` | Sign-in opens in a normal tab; the panel polls the session and opens the app. The website's sign-in pages redirect here inside the panel |
| Add this page | `ChromePageAttachItem` in `src/features/chat/components/ChatComposerAttachMenuItems.tsx` | + menu row that attaches the current tab as a Markdown file |

## Decisions

- **Frame the web app instead of porting it.** A native side panel had to chase every web
  change (it stopped building when `MessageList` was removed). Framing gives parity for free.
- **Fixed extension id.** The manifest `key` pins the id `hcbjdhncedoncldgcodomajeogigipml`
  (`CHROME_EXTENSION_ID`, checked by `apps/chrome/tests/manifest.test.ts`). Only the public
  key is committed; unpacked builds need no private key. The Chrome Web Store id (Phase 5)
  must be added to `CHROME_EXTENSION_FRAME_ANCESTORS`.
- **Framing.** `src/proxy.ts` sends `frame-ancestors 'self' chrome-extension://<id>`. When the
  full policy is report-only (development), a separate enforced policy carries just that
  directive, because CSP `frame-ancestors` is what makes browsers ignore the static
  `X-Frame-Options: SAMEORIGIN` header from `next.config.ts`.
- **Session.** The framed app uses the normal `overlay_session` cookie. Chrome treats a frame
  inside an extension page as first-party when the extension has host permission for that
  site: the `SameSite=Lax` cookie is sent and storage is not partitioned. Without host
  permission the cookie is dropped, which is why the manifest keeps `https://*/*` and
  `http://*/*` (verified in Chromium on 2026-11-28). Sign-in cannot run framed (WorkOS
  refuses framing), so `/auth/chrome` opens it in a tab.
- **Leaving Overlay.** Stripe Checkout and the billing portal, the GitHub App and Slack install
  refuse framing. Call sites use `navigateToExternalFlow(url)`, which asks the extension for a
  new tab inside the panel (`tab.open`, web addresses only; `window.open` is blocked once a
  slow request outlasts the click) and navigates normally elsewhere. Use it for any new full-page redirect to another
  site.
- **The app asks; the extension never pushes.** The bridge only answers `page.*`, `browser.*` and
  `tab.open` requests from the framed app's exact origin and window, so the app never sees the
  person's browsing unless they open the + menu or choose "Add this page". Page text is capped
  at `PAGE_TEXT_LIMIT` (60,000 characters); Chrome's own pages are never read.
- **Icons.** `public/icons/` is scaled from the web app's `src/app/icon.png`, so the logo matches
  every other surface. Only the 16px size enlarges the mark on its tile; at the normal scale its
  two eyes blur into one bar. Regenerate all four when the web icon changes.
- **Minimal permissions.** `sidePanel`, `scripting`, `storage`, `alarms`, `tabGroups` and host
  access. No content scripts, `externally_connectable`, `web_accessible_resources`, `tabs` or
  `debugger`. Chrome 137 or later, for Ed25519 keys.

## Browser control

The agent calls `chrome_browser`; the server sends it over the This Mac channel (`local-computer.md`)
and the extension runs it. The extension enforces these rules itself, whatever the server sends:

- **Connecting.** Settings → Browser creates a single-use code and hands it to the extension, which makes
  a key that cannot be exported. The app approves only the pending browser whose id and phrase that
  extension reported. Turning it off stops the extension first, then removes the browser on the server.
- **One workspace at a time.** The browser connects to the workspace Settings is open in, and Settings names
  it. Elsewhere it is not connected. When someone asks for "my browser" or Chrome in personal chat,
  `chrome_browser` is offered anyway (never in automations), so its result can say what to turn on.
  `chromeBrowserNote` tells agents not to use a Computer, a connected app or a cloud browser instead:
  without it, a preview QA agent asked the person to connect a cloud browser.
- **Agent tabs only.** An agent can use only tabs it opened, or that its own click opened. They sit in
  its tab group, in a separate window that does not take focus. Tabs belong to the conversation
  (`sessionId`), so "pause it" in the next message still works. Stop and "Allow once" belong to the
  run (`runId`).
- **One exact host per site**, without `www.`, plus the port. Plain http is a separate site. Hosts under
  one domain can belong to different people, so this is stricter than the planned whole domain.
- **Where it asks.** A page can draw over anything the extension draws on it, so the bar on a page can
  only allow that page's own site. Every other site is asked about on `agent-tab.html`, before it loads.
  The side panel can answer both. The bar ignores clicks a page makes and its first 700 ms.
  "Don't allow" is kept; no answer is not.
- **After a click.** A click can load a new site before it is asked about. Nothing on it can be read or
  used until it is allowed, and the agent sees only its origin, not its full address or title.
- **Always refused.** Overlay's own pages (an agent could approve its own requests there), the Chrome Web
  Store, and anything that is not http or https. Typing, choosing and keys in password, one-time-code,
  card and bank fields are also refused; names and labels identify fields that do not declare themselves,
  so an unusual one can be missed. Snapshots never include what is typed in a field.
- **Acting on the right thing.** The page code checks its origin again before acting. Refs live in the
  extension's isolated world, where a page cannot change them, and start with a value unique to that page.
- **Stop.** Every call has an `ended` flag, checked before each step, so a stopped call cannot act or
  bring its controls back.
- **Works on plain http too.** Page code cannot use secure-context APIs such as `crypto.randomUUID`.

Known limits: events are synthetic, so some sites ignore them; sites in frames are not read; and Chrome
can block sound that starts without the person's own click. On YouTube in a new Chromium profile, the
video opened but stayed paused, even after a synthetic click on Play. Chrome may allow it on sites
where the person often plays media (not tested). Snapshots report whether media is really playing, and
the tool tells the agent to ask the person to press Play. When testing this, do not use Playwright's
`evaluate`: it counts as a click and unlocks sound. Screenshots, downloads, sharing a tab, form fill, console and network are not built.

- **Approval rule.** `chromeBrowserRequiresApproval` is in `computer-tools.ts`, not `browser-tools.ts`. The admin
  app builds that source file through tools-core, and its build cannot follow another file's `./x.js` import.
  After changing what tools-core imports, run `bun run admin:build`; the typecheck does not catch this.

## Building and testing

- `bun run check` in `apps/chrome` (typecheck, Vitest, Vite build to `dist/`), plus
  `bun run --cwd packages/overlay-chrome-bridge test`. CI: the `Chrome extension` workflow.
- The build frames `https://overlay.works` by default. For preview QA or local work build with
  `VITE_OVERLAY_APP_ORIGIN=https://pr-<n>.preview.overlay.works bun run build` (or
  `http://localhost:3000`), then load `apps/chrome/dist` unpacked from `chrome://extensions`.
  Any other `http:` origin is refused.
- Branded Chrome no longer accepts `--load-extension`; automated checks use Playwright's
  Chromium with `launchPersistentContext` and `--load-extension=apps/chrome/dist`. An extension
  page opened as a tab (`chrome-extension://<id>/sidepanel.html`) behaves like the panel.
- Browser control in real Chromium, against a stand-in server and hostile pages (not in CI yet): see the
  commands at the top of `apps/chrome/e2e/browser-control.mjs`. Run it after any change to
  `src/background` or `src/page`. Build to another folder, so a `dist/` loaded in Chrome is not replaced.
