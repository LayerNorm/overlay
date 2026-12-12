# Chrome Web Store submission

Status: In progress. The consent screen (PR 741) is merged and live. The owner uploaded 0.4.0 as a private draft, and Google assigned its ID. Using that ID is merged to `main` (fb4ef7238). Production allows the Store ID to frame the app (checked 2026-12-11). On 2026-12-11 the 0.4.1 Store ZIP was rebuilt from `main` (df63fe291): it passes `bun run check` and the real-Chromium browser control test (83/83), and has no `key`. The owner signs in to the dashboard, uploads it, adds the screenshots and reviewer account, and submits. Nothing has been submitted for review. On 2026-12-12 0.5.0 was built, which lets agents use the tab the person is on, take screenshots, drag and upload files. The policy text below does not cover that yet, so 0.5.0 must not be uploaded until the owner approves the new "Pages agents use" text (below) and it is published. The owner approved the privacy policy text below on 2026-12-02, and it is published as version 2026-12-02 at /privacy.

Phase 5 of `CHROME_EXTENSION_PARITY_PLAN.md`. The owner uploads each ZIP and submits it for review. Never put reviewer credentials in this repository.

## Before submitting

| Step | Who | State |
| --- | --- | --- |
| Consent before anything is read from a tab | Agent | Done (PR 741) |
| Approve and publish the privacy policy changes | Owner or lawyer | Done (version 2026-12-02) |
| Settle the unfinished notes in the live legal pages | Owner or lawyer | Open |
| Developer account: fee, 2-Step Verification, publisher name, verified email, and an address if required | Owner | Account created; organization verification was open when last checked |
| Upload an unpublished draft; get its ID and public key | Owner (Chrome blocks extensions on the dashboard) | Done |
| Use that ID and key, allow that origin to frame the app, and release the web app first | Agent | Merged to `main` |
| Upload the 0.4.1 ZIP (`bun run package`) to the same item; it adds the license file. If the item already has 0.4.1, raise the version first | Owner | ZIP rebuilt 2026-12-11; upload open |
| Reviewer test account and steps | Owner creates the account | Open |
| Two screenshots (1280x800, made-up data only) | Agent | Made (`apps/chrome/release/store-screenshots/`, not committed), not uploaded |
| A 440x280 tile (optional) | Agent | Open |
| Submit with publishing held, so the launch date is ours | Owner | Open |

**The ID.** Google assigned `ifocbjfegpmkblekhpldamegcplaklln`. The public key from the dashboard produces that ID. The
draft was uploaded without the manifest's `key`. Unpacked builds now use the Store's key, so every build has this ID.

## Rules that shaped this

Read on 2026-11-28. Check them again before submitting.

- Addresses count as web browsing activity, and local-only handling must be disclosed too. Disclosure and consent must be
  in the product, and consent must be a specific action ([user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)).
- Since August 2026, all data collection must be prominently disclosed, however closely it relates to the single
  purpose ([2026 update](https://developer.chrome.com/blog/cws-policy-updates-2026)).
- The [policies](https://developer.chrome.com/docs/webstore/program-policies/policies) require disclosure before
  installation; the [troubleshooting page](https://developer.chrome.com/docs/webstore/troubleshooting) says before
  collection. The listing covers disclosure before installation, and the screen asks for consent before collection.
- Remote content in an iframe, isolated from extension APIs, is exempt from the remote code rule, but is treated like any
  external server ([MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)).
  The rules do not mention side panels. The extension runs no code from the app: it answers a fixed list of requests.
- Broad host access, a new extension and a new developer can each make [review](https://developer.chrome.com/docs/webstore/review-process) slower.

## Listing draft

**Single purpose:** Work with your Overlay AI agents in Chrome's side panel, including on the pages you choose to share
or let them use.

**Description:**

> Use your Overlay agents, chats and files beside the page you're on.
>
> - Ask about the tab you're on. Overlay shows its title and address before they go with your message, and you can remove them.
> - Add a page to a message when you want an agent to read it.
> - Let agents use Chrome for you. This is off until you turn it on. They work in their own tabs, or in the tab you're on when you ask about it. They can read and see pages, click, type, drag and upload files you choose. They ask before using each new site, and can be stopped at any time. Overlay refuses to type in fields it recognizes as password, one-time code, card or bank fields.
>
> What Overlay reads: if you agree, Overlay and the AI and tool providers used for your requests can get the tab title and
> address you send, the content of pages you add, and the content and pictures of pages agents use on sites you allow. These can include private
> details. Overlay asks before it reads any tab. Choose Not now to keep all three off, and change this anytime in
> Settings → Browser.
>
> An Overlay account is required. Some features need a paid plan.

**Why each permission is needed:**

| Permission | Reason |
| --- | --- |
| `sidePanel` | Shows Overlay in Chrome's side panel. |
| `scripting` | Reads a page the person adds, and lets an agent read and use pages on sites they allow, including the tab the person is on when they ask. It also draws the site question and the Stop control. Only code in the package runs. |
| `storage` | Saves the consent answer, the browser connection, site choices, and which tabs belong to agents. |
| `alarms` | Restarts the connection when Chrome stops the service worker. |
| `tabGroups` | Puts agent tabs in their own labeled group. |
| Host access (`<all_urls>`) | The person chooses which page to share and which sites agents can use, so the sites are not known in advance. It also gives the current tab's title and address, and keeps the Overlay sign-in working in the side panel. Taking a picture of a page for an agent needs `<all_urls>` itself. The extension checks consent before any tab read or agent action. |

**Remote code:** No. The Overlay web app runs in an iframe without extension APIs.

**Data use (compare with the dashboard's own names):** web browsing activity, website content, user activity,
authentication information and personal communications (messages, and pages or files that contain them). Decide whether
the app's account, payment, health, location or other data also needs declaring before certifying anything.

## Privacy policy text (published 2026-12-02)

Give the policy a new version when this is approved: sign-up and checkout record which version people accepted.

> **Overlay for Chrome**
>
> The Overlay Chrome extension shows Overlay in Chrome's side panel. It asks before it reads any tab. If you choose Not
> now, tab sharing, Add this page and browser control stay off. You can change your choice in Settings → Browser.
>
> If you agree, Overlay may process:
>
> - **The tab you are on.** While tab sharing is on and the side panel is open, the extension gives the tab's title and
>   address to the Overlay app in your browser so you can see them. Overlay removes sign-in details and anything
>   after # from the address. They are sent when you send a message in your own chat or a one-to-one agent
>   thread, unless you remove them first. Addresses can contain private details.
> - **Pages you add.** When you choose Add this page, the page's title, address, visible text and any text you selected
>   are uploaded. If you send the page in a shared conversation, people there can see it.
> - **Pages agents use.** If you turn on browser control and allow a site, an agent can read and use that site in tabs it
>   opens. Overlay processes the page's content, its address and title, and what the agent does there. Overlay also
>   processes connection information such as your operating system and extension version. Your site choices are saved
>   in the extension.
>
> We use this information to carry out your requests. It goes to Overlay and to the AI, tool and infrastructure
> providers needed to do that. It may remain in your conversations, files and agent run records, as described in
> Retention.
>
> Our use of information received from Chrome APIs follows the Chrome Web Store User Data Policy, including its Limited
> Use requirements.

### Proposed for 0.5.0 (not approved, not published)

Replaces "Pages agents use":

> - **Pages agents use.** If you turn on browser control and allow a site, an agent can read and use that site in tabs it
>   opens, or in the tab you are on when you ask for help with it. Overlay processes the page's content, pictures of the
>   page, its address and title, and what the agent does there. Overlay covers fields it recognizes as password, code or
>   payment fields in those pictures. If you approve it, an agent can also upload one of your Overlay files to the page.
>   Overlay also processes connection information such as your operating system and extension version. Your site choices
>   are saved in the extension.

**Confirm each of these is true before publishing the last sentence:**

- No provider may use this information for anything Limited Use forbids, including ads, resale and credit decisions.
- Staff read it only in the cases Limited Use allows.
- Using it to improve Overlay, or letting a provider train on it, is allowed, or is ruled out.
- The retention periods are decided, including for agent run records.

The live privacy policy also has unfinished notes about advertising and analytics, retention, U.S. state rights and
legal contacts. At least four other legal pages also mention counsel (terms, DPA, refunds and DMCA). Check each for
unfinished notes.
