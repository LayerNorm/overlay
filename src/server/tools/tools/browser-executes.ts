import 'server-only'

import { MAX_BROWSER_UPLOAD_BYTES, chromeBrowserErrorText, type BrowserUploadFile, type ChromeBrowserAction } from '@layernorm/overlay-agent-bridge-protocol'
import { getOverlayServerContext } from '@/server/bootstrap'
import { LocalComputerError } from '@/server/computers/local/LocalComputerService'
import type { BrowserUnavailableReason } from '@/server/computers/local/BrowserService'
import { executeComputerActionWithApproval, timeAgo } from './overlay-executes'
import type { OverlayToolsOptions } from './types'

const TURN_ON = 'open Overlay from its button in Chrome\'s toolbar and agree to what it asks, which connects this browser in a few seconds. '
  + 'If they turned it off before, turn on "Let agents use this browser" in Settings → Browser there.'

const NOT_ANOTHER_WAY = 'Do not use another browser or the screen instead. '

/** The agent-facing reason no browser can take this call, with the one thing the person should change. */
export function browserUnavailableMessage(reason: BrowserUnavailableReason, now = Date.now()): string {
  if (reason.kind === 'connected_later') {
    return 'The user connected this browser after they sent this request, and a request never moves to another browser. '
      + 'Do not retry. ' + NOT_ANOTHER_WAY + 'Ask them to send it again.'
  }
  if (reason.kind === 'paused') {
    return `The user turned off "${reason.name}" in Settings → Computers, so no agent may use it. Do not retry. ${NOT_ANOTHER_WAY}`
      + 'Tell the user: turn it on in Settings → Computers.'
  }
  if (reason.kind === 'offline') {
    return `The user's browser "${reason.name}" is offline: it last checked in ${reason.lastSeenAt ? timeAgo(reason.lastSeenAt, now) : 'never'}. `
      + `Do not retry. ${NOT_ANOTHER_WAY}Tell the user to ${TURN_ON} Then ask them to send the request again.`
  }
  return `The user has not let agents use their browser in this workspace. Do not retry. ${NOT_ANOTHER_WAY}Tell the user to install the Overlay Chrome extension if they have not, then ${TURN_ON} Then ask them to send the request again.`
}

/** Why this turn may never use a person's browser, whatever its tool list says. */
export function browserRefusal(options: Pick<OverlayToolsOptions, 'workspaceId' | 'sharedRoom' | 'automationId' | 'computerApprovalContext' | 'directRequestAt'>): string | null {
  if (!options.workspaceId) return 'The browser needs a workspace context.'
  if (options.sharedRoom) return "In a room others can read, agents can never use a person's own browser. Do not retry. Ask the person to do this from a personal chat."
  if (options.automationId || options.computerApprovalContext === 'automation') {
    return "Automations cannot use a person's browser, because nobody is there to allow it. Do not retry."
  }
  // The rule itself: the cases above only explain it better.
  if (options.directRequestAt === undefined) {
    return "Agents can use a person's browser only for a request that person sent themselves, signed in to Overlay. "
      + 'Do not retry or ask another agent. Tell the person to ask for this in Overlay.'
  }
  return null
}

/** The file for `upload_file`. Its name must be the one the person saw when they approved it, so a wrong name is refused. */
async function uploadFile(userId: string, action: Extract<ChromeBrowserAction, { action: 'upload_file' }>): Promise<BrowserUploadFile | { error: string }> {
  const { fileService } = await import('@/server/files/http')
  const source = await fileService.getUploadSource({ fileId: action.fileId, userId, maximumBytes: MAX_BROWSER_UPLOAD_BYTES })
  if ('error' in source) return source
  return source.name === action.fileName ? source : { error: `That file is named ${JSON.stringify(source.name)}. Call upload_file again with that fileName.` }
}

export async function executeChromeBrowser(options: OverlayToolsOptions, action: ChromeBrowserAction) {
  const refusal = browserRefusal(options)
  if (refusal) return { success: false as const, error: refusal }
  // Stop ends one run, so a call that belongs to no run cannot be allowed.
  const runId = options.turnId ?? options.conversationId
  if (!runId) return { success: false as const, error: 'The browser can only be used from a chat or an agent thread.' }
  return await executeComputerActionWithApproval(options, 'chrome_browser', action, async () => {
    const workspaceId = options.workspaceId!
    const service = getOverlayServerContext().browserService
    const request = { workspaceId, userId: options.userId, requestedAt: options.directRequestAt! }
    try {
      const browser = await service.findForUser(request)
      if (!browser) {
        const reason = await service.unavailableReason(request)
        return { success: false as const, error: browserUnavailableMessage(reason) }
      }
      const file = action.action === 'upload_file' ? await uploadFile(options.userId, action) : undefined
      if (file && 'error' in file) return { success: false as const, error: file.error }
      const { result: { imageBase64, ...result }, text } = await service.execute({
        ...(file ? { file } : {}), browser, userId: options.userId, runId, sessionId: options.conversationId ?? runId, action, ...(options.agentId ? { agentId: options.agentId } : {}),
      })
      return { success: true as const, action: action.action, result, text,
        ...(typeof imageBase64 === 'string' ? { image: new Uint8Array(Buffer.from(imageBase64, 'base64')) } : {}) }
    } catch (error) {
      if (error instanceof LocalComputerError) return { success: false as const, error: chromeBrowserErrorText(error.code, error.message), code: error.code }
      return { success: false as const, error: error instanceof Error ? error.message : 'Browser action failed' }
    }
  })
}
