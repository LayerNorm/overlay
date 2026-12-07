import { agentSetupGuideResponse } from '@/server/mcp/agent-setup-guide'

/** The same setup guide as `/agents`, at the address agents look for Markdown. */
export function GET(request: Request) {
  return agentSetupGuideResponse(request)
}
