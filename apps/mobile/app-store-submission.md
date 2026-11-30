# App Store submission

The one guide for submitting Overlay for iOS. This repository is public, so keep the reviewer's
contact details and the demo login in App Store Connect only.

## Before submitting

- [ ] **Decide about in-app purchases.** Overlay is sold to individuals and organizations. App Review
  Guideline 3.1.3(b) lets people use a plan bought elsewhere only if it is also sold in the app.
  3.1.3(c) covers apps sold only to organizations, and 3.1.3(f) covers only companions to VoIP, cloud
  storage, email and web hosting tools. Hiding purchases and workspace creation doesn't meet these
  rules, so Apple may reject a version without in-app purchases.
- [ ] **Finish the legal pages.** Privacy, Terms and Subprocessors still say they are drafts for counsel.
  Reviewers read them, and the AI data-sharing screen links to Privacy and Subprocessors. Check its
  provider list against production.
- [ ] **Decide how to filter messages between people.** Guideline 1.2 asks for a way to filter
  objectionable material. People can report messages and block each other, but nothing filters messages.
- [ ] **Decide about iPad.** The app supports it, so it needs testing and screenshots there. Otherwise
  set `supportsTablet` to false.
- [ ] Deploy the web and Convex changes the build needs before anyone tests it.
- [ ] Make a new production build from this repository. Build 23 came from the old mobile repository.
- [ ] Test on a real iPhone (see below).
- [ ] Prepare the demo workspace, then add its login and the contact details in App Store Connect.

## App information

| Field | Value |
| --- | --- |
| Name | Overlay |
| Subtitle | AI agents for your work |
| Bundle ID / SKU | `com.layernorm.overlay-mobile` / `overlay-mobile-001` |
| App Store Connect ID | `6765998182` |
| Categories | Productivity, Business |
| Price | Free download, with no purchases in this version |
| Marketing URL | `https://overlay.works` |
| Support URL | `https://overlay.works/support` |
| Privacy Policy URL | `https://overlay.works/privacy` |

Answer the age rating and content rights questions in App Store Connect from what the app does. It has
AI-generated content, messages between people, and links and files people add. Don't reuse old answers.

### Description

```
Overlay brings your AI agents, conversations and work to your iPhone.

An existing Overlay workspace is required. You can't create a workspace in this app.

• Ask an agent to do a task, and check its progress
• Chat with agents and teammates in direct messages and channels
• Create tasks and keep track of them
• Open and edit your files and notes
• Use the apps, skills and automations in your workspace
• Get notified when someone mentions you or an agent needs approval

To answer you and do tasks, Overlay sends your content to AI providers. The app explains what it sends
and asks for your permission first. You can stop sharing in Settings.

You can report messages and block people. You can also delete your account in the app.
```

Keywords: `ai,agents,assistant,tasks,work,notes,files,automation,team,chat,workspace`

What's new: `The first release of Overlay for iPhone.`

## App privacy

The owner must check every answer against production before submitting. Count what the backend keeps,
not only what the app code collects. The app has no ads or tracking SDK. Start with:

| Data | Linked to the person | Why |
| --- | --- | --- |
| Name, email and user ID | Yes | Account and app features |
| Photos, audio, messages, files and other content | Yes | App features, including AI providers |
| Device push token | Yes | Notifications |
| Usage, diagnostics and purchase history | Check the backend | Check the backend |

`NSPrivacyCollectedDataTypes` is empty in `app.json` and `PrivacyInfo.xcprivacy`. Fill in both to match
the final answers.

## Review notes

```
Overlay is the mobile app for people with an existing Overlay workspace. You can't create a workspace or
buy anything in the app. Please sign in with the demo account, which already has a workspace.

AI DATA: After sign-in, the app explains what it shares with AI providers and asks for permission. To
stop sharing, open Settings > Help and feedback.

REPORT AND BLOCK: Open the demo direct message, then touch and hold a message from the other person.
Choose Report or Block person. To unblock someone, open Settings > Account > Blocked people. Reports are
emailed to workspace owners and admins. People can also contact us at https://overlay.works/support.

DELETE ACCOUNT: Open Settings > Account > Delete account, type DELETE, and sign in again. The account is
deleted from the app. Someone with no workspace can delete their account from the first screen.

PERMISSIONS: We ask for the camera, photos or microphone only when someone uses a feature that needs it.
```

The demo workspace needs enough credit for agents to reply, plus an agent chat, a few tasks, a note, and
a direct message from a second member. Make the demo account an ordinary member and add another admin, so
report emails have somewhere to go. Use made-up content. Sign-in must not need a code the reviewer
can't get.

## Screenshots

Check the [current sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications)
first. Take iPhone screenshots, plus 13-inch iPad ones if the app supports iPad. Use the demo workspace
and show only what's in the build: an agent chat, Work, a channel, a note and Automations.

## Test on a real iPhone

1. Sign in with email, Google and Apple, with the app already open and fully closed.
2. Choose Don't allow on the AI screen and check that you're signed out. Sign in again, choose Allow, and
   send a message. Stop sharing in Settings and check that the app asks again.
3. Sign in with a new account that has no workspace. Check that none is created, and that Check again, Use
   another account and Delete account all work.
4. Accept an invitation as someone with no workspace, opening its link with the app open and closed.
5. Report a message. Check that other owners and admins get the email, and that the reporter and the
   person reported don't.
6. Block someone. Check that their messages are hidden in rooms, that they can't notify you, and that
   neither of you can send a one-to-one message. Then unblock them.
7. Delete a throwaway account that isn't the only owner of an organization workspace, then check that it
   can't sign in to the old data. Also cancel a deletion and check that nothing is deleted. The only
   owner of an organization workspace must transfer it first, so check that message too.
8. Get a push notification with the app closed, and check that it opens the right conversation.
9. Check both themes, large text, VoiceOver and poor network.

## Build and upload

After the checks above, run these from `apps/mobile`. The second command uploads the build to App Store
Connect, where you can give it to internal TestFlight testers. It doesn't submit the app for review.

```bash
eas build --platform ios --profile production
```

```bash
eas submit --platform ios --profile production --id <build-id>
```

Check the uploaded build's commit, version and build number before testing it. Submit for review only
after the owner approves.
