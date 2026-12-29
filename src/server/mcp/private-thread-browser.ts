import 'server-only'

import { chromeBrowserRequiresApproval, type ChromeBrowserAction } from '@layernorm/overlay-agent-bridge-protocol'
import type { ToolSet } from '@/server/ai/sdk'
import { executeChromeBrowser } from '@/server/tools/tools/browser-executes'
import type { McpPrincipal } from './McpAccessService'

/**
 * The person's own Chrome in a thread on their computer (internal/develop/chrome-extension.md): the same tool and the
 * same channel as in a cloud thread, so it works with any extension that connects to Overlay, and says what to turn on
 * when none does. Only a turn the person started from a signed-in session gets it (`directRequest`).
 */

/** An Agent Host from before 0.16.0 has no way to ask before these, so they never run unasked. */
export const BROWSER_NEEDS_NEWER_DESKTOP =
  'This version of Overlay Desktop cannot ask the person to approve typing, choosing, key presses, uploads or confirmed clicks in their Chrome. ' +
  'Do not retry, and do not use another browser or the screen instead. Tell them to update Overlay Desktop, or to do this step themselves in the tab you opened.'

export const PRIVATE_THREAD_BROWSER_NOTE =
  'For the person\'s own Chrome use chrome_browser, never computer_browser, computer_ui or computer_input: those open a separate browser without their sign-ins, or take over their screen. ' +
  'If chrome_browser says it is unavailable, tell them what its result says and stop there. ' +
  'If you also have OverlayChrome__chrome_browser, use that one: it is the same browser, reached directly.'

type Execute = typeof executeChromeBrowser

export function privateThreadBrowserTool(
  definition: ToolSet[string],
  principal: Pick<McpPrincipal, 'userId' | 'workspaceId' | 'agentId' | 'asksBrowser'> & { directRequest: NonNullable<McpPrincipal['directRequest']> },
  execute: Execute = executeChromeBrowser,
): ToolSet[string] {
  const { needsApproval: _needsApproval, toModelOutput: _toModelOutput, ...rest } = definition as ToolSet[string] & { needsApproval?: unknown; toModelOutput?: unknown }
  void _needsApproval
  void _toModelOutput
  return {
    ...rest,
    execute: async (input: ChromeBrowserAction) => {
      if (!principal.asksBrowser && chromeBrowserRequiresApproval(input)) return { success: false, error: BROWSER_NEEDS_NEWER_DESKTOP }
      const output = await execute({
        userId: principal.userId, workspaceId: principal.workspaceId, agentId: principal.agentId,
        // The host has already asked the person about anything that needs it.
        computerApprovalContext: 'work',
        directRequestAt: principal.directRequest.at,
        // Stop and "Allow once" last for one turn. The thread's id never leaves the computer, so its tabs are kept per agent.
        turnId: principal.directRequest.runId, conversationId: `private:${principal.agentId}`,
      } as Parameters<Execute>[0], input)
      if (!output.success || !('text' in output)) return output
      return { success: true, action: output.action, text: output.text, ...('image' in output && output.image ? { image: output.image } : {}) }
    },
  } as unknown as ToolSet[string]
}
