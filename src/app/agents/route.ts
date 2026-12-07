import { agentSetupGuideResponse } from '@/server/mcp/agent-setup-guide'

/** The setup guide an AI agent reads when its person says "Set up Overlay for me: overlay.works/agents". */
export function GET(request: Request) {
  return agentSetupGuideResponse(request)
}
