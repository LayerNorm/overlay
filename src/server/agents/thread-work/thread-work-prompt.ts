import 'server-only'

import { folderLabel, localWorkBase, type ChosenThreadWork } from '@/shared/agents/thread-work'
import { getOverlayServerContext } from '@/server/bootstrap'
import { directoryNames, folderLocation } from './thread-work-service'

const WINDOWS_SHELL = 'It runs Windows: commands run in Windows PowerShell 5.1, not bash. Join commands with `;` or new lines, because `&&` and `||` don’t work there.'

/**
 * Tells the agent where its thread runs and where each chosen folder is (internal/develop/thread-folders.md).
 * Returns an empty string for a thread that chose neither a computer nor folders.
 */
export async function threadWorkInstructions(args: { work: ChosenThreadWork | undefined; workspaceId: string; actorUserId: string }): Promise<string> {
  const work = args.work
  if (!work || (!work.computer && work.folders.length === 0 && !work.folderChanged && !work.computerChanged)) return ''
  const computer = work.computer ?? { kind: 'cloud' as const }
  let computerLine = 'This thread runs on your cloud Computer. Computer tools run there unless you name another target.'
  let macBase: string | undefined
  if (computer.kind === 'mac') {
    const mac = await getOverlayServerContext().localComputerService.findForUser({
      workspaceId: args.workspaceId, userId: args.actorUserId, environmentId: computer.environmentId, includeOffline: true,
    }).catch((_error) => null)
    computerLine = mac
      ? `This thread runs on the user's own computer “${mac.name}”. Computer tools run there by default.${mac.capability.os === 'win32' ? ` ${WINDOWS_SHELL}` : ''}`
      : 'This thread runs on a computer that only the person who connected it can use. If computer tools fail, tell the user to open Overlay on that computer.'
    if (mac) macBase = localWorkBase(mac.roots?.[0], mac.capability.homeDirectory)
  }
  const names = directoryNames(work.folders)
  const lines = work.folders.map((folder) => {
    const path = folderLocation(folder, computer, names, macBase)
    if (folder.source === 'overlay') {
      return `- **${folderLabel(folder)}** (Overlay Files): a copy is at \`${path}\`. Work on the files there. When this run ends, Overlay saves new, changed and deleted files back to Files on its own; notes are \`.md\` files and stay notes. Don't upload these files yourself, and don't copy them elsewhere to save them. Folders like node_modules, .git and .env files are never saved back.`
    }
    if (folder.source === 'github') {
      return `- **${folder.repository}** (GitHub): cloned at \`${path}\`. Make a new branch, commit, push it, then open a pull request. Never push to the default branch.`
    }
    return `- **${folderLabel(folder)}** (on the user's computer): \`${path}\`, edited in place.`
  })
  const moved = work.computerChanged
    ? ['The person changed which computer this thread uses during the conversation. Files and programs from before the change may be on the other computer; check what is here instead of assuming.']
    : []
  const changed = work.folderChanged
    ? [`The person changed this thread's folder during the conversation. ${lines.length
      ? 'Work in the folder below from now on; a folder named in earlier messages is no longer this thread’s.'
      : 'It has no folder now; a folder named in earlier messages is no longer this thread’s.'}`]
    : []
  return ['## Where you work', computerLine, ...moved, ...changed, ...(lines.length ? ['Folders chosen for this thread:', ...lines] : [])].join('\n')
}
