'use client'

import { useState } from 'react'
import { SegmentedControl } from '@overlay/ui/primitives'
import { MCP_GUIDE_APPS, mcpGuide, type McpGuideApp } from '@/shared/mcp/connect-guide'
import { McpCopyField } from './McpCopyField'

/** The address of Overlay's MCP server and how to add it to each app. */
export function ConnectAppGuide({ endpoint }: { endpoint: string }) {
  const [app, setApp] = useState<McpGuideApp>('chatgpt')
  const guide = mcpGuide(app, endpoint)
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-xs font-medium text-(--foreground)">Overlay address</p>
        <McpCopyField value={endpoint} label="Overlay MCP address" />
      </div>
      <SegmentedControl ariaLabel="App" layout="stretch" value={app} options={[...MCP_GUIDE_APPS]} onChange={setApp} />
      <p className="text-xs leading-5 text-(--muted)">{guide.text}</p>
      {guide.snippet ? <McpCopyField value={guide.snippet.value} label={guide.snippet.label} multiline={guide.snippet.multiline} /> : null}
    </div>
  )
}
