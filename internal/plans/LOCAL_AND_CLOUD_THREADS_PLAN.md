# Local and cloud threads

Status: planned. Mockup approved (`mockups/local-and-cloud-threads.html`); nothing built.

## The model

- A thread runs in one of two places: **This computer** or **Cloud**. Both get the same models, tools, memory, Files and + menu.
- A local thread has one **Sync** switch. Off: the transcript stays on this computer. On: the transcript is copied to the cloud after each turn, so it can be read anywhere.
- When Sync is turned on in a folder on this computer, Overlay asks **Thread and folder** or **Thread only**. "Thread and folder" keeps working in the real folder and mirrors it to Files after each turn.
- Turning Sync off asks for confirmation, then deletes the cloud copy.
- **Computers** (Settings → Computers) lists every device with Overlay, the Chrome extension and the cloud computer. Any thread, chat or automation can use one.
- A cloud thread asks before using a device: **Allow in this thread**, **Allow once** or **Don't allow**. The card also shows on that device. Automations need standing permission per agent and device.

## Phases

1. **Local parity.**
   - Give unsynced threads the full Overlay tool set: drop the outside-app withheld list for the private host's own token.
   - Turn on memory.
   - Let `localThreads.send` take attachments, and remove `textOnly` from the private composer so it shows the + menu.
2. **Sync switch.**
   - Add the Sync switch to the thread footer.
   - On: upload the SQLite transcript to Convex and append each turn.
   - Off: delete the cloud copy.
   - On another device, show the synced thread read-only with **Continue in the cloud**, which copies it into a new cloud thread.
3. **Folder choice.**
   - Add the Sync dialog.
   - "Thread and folder" mirrors the folder into Files after each turn. It reuses the `copyMacFolderToFiles` limits but updates one folder instead of making a new one.
   - Remove **Copy to Overlay Files**.
4. **Computers.**
   - Add the Settings → Computers page: devices, online state, an on/off switch, folders, and which agents' automations may use each device.
   - Add **Computers** to the Runs on menu in place of Computer settings.
5. **Asking to use a computer.**
   - Cloud threads request a device through the existing local-tool-calls path.
   - Show the request card in the thread and on the device, and store the per-thread grant.
   - Automations without standing permission stop and show **Needs you**.
6. **Migration and cleanup.**
   - Today's synced local threads become cloud threads with their Mac attached and allowed for the thread.
   - Delete the old three-way code paths and the private-thread tool tiers that no longer apply.
   - Delete the mockup.

## Risks

- Mirroring the folder must never upload `.env`, keys or `node_modules`. Keep the exclusions and size cap.
- Tool access for unsynced threads changes billing for free users. Keep the paid, free and none tiers until phase 6 decides them.

## Docs

In each phase, update `private-threads.md`, `local-computer.md`, `thread-folders.md`, `surfaces.md`, `tool-catalog.md`, `interface-design.md` and `CHANGELOG.md`.
