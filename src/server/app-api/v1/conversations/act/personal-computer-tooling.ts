import { logger } from '@/server/observability/logger'
import { CHROME_BROWSER_TOOL_ID } from '@overlay/tools-core/policy'
import { COMPUTER_TOOL_IDS } from '@/shared/agents/tool-groups'
import { summarizeErrorForLog } from '@/shared/security/safe-log'

type ActMode = 'chat' | 'automate'

export async function withPersonalComputerToolIds(
  toolIds: readonly string[],
  params: {
    userId: string
    workspaceId?: string
    agentId?: string
    computerApprovalContext?: 'work' | 'automation'
    automationExecution?: boolean
    automationMode?: boolean
    mode?: ActMode
    findPersonalComputer: (workspaceId: string, userId: string) => Promise<unknown | null>
    /** The person's own Chrome, when it is online. */
    findPersonalBrowser?: (workspaceId: string, userId: string) => Promise<unknown | null>
  },
): Promise<string[]> {
  if (
    !params.workspaceId
    || params.agentId !== undefined
    || params.computerApprovalContext !== 'work'
    || params.automationExecution
    || params.automationMode
    || params.mode === 'automate'
  ) {
    return [...toolIds]
  }
  try {
    const [computer, browser] = await Promise.all([
      params.findPersonalComputer(params.workspaceId, params.userId),
      params.findPersonalBrowser?.(params.workspaceId, params.userId),
    ])
    return [...new Set([
      ...toolIds,
      ...(computer ? COMPUTER_TOOL_IDS : []),
      ...(browser ? [CHROME_BROWSER_TOOL_ID] : []),
    ])]
  } catch (error) {
    logger.warn(
      '[conversations/act] personal Computer lookup failed:',
      summarizeErrorForLog(error),
    )
    return [...toolIds]
  }
}
