'use client'

import { useMemo, useState } from 'react'
import { useMutation, useQueries, type RequestForQueries } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Button, Checkbox, Popover, PopoverContent, PopoverTrigger, toast } from '@overlay/ui/primitives'
import { api } from '../../../../convex/_generated/api'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { agentAllowsLocalComputer } from '@/shared/agents/tool-groups'

type Permissions = FunctionReturnType<typeof api.mcp.localTurns.permissions>

export function LocalAgentAccess({ workspaceId, environmentId, disabled }: {
  workspaceId: string; environmentId: string; disabled: boolean
}) {
  const { agents } = useAgentDirectory()
  const save = useMutation(api.mcp.localTurns.allow)
  const [busy, setBusy] = useState(false)
  const result: unknown = useQueries(useMemo((): RequestForQueries => ({
    permissions: { query: api.mcp.localTurns.permissions, args: { workspaceId, environmentId } },
  }), [workspaceId, environmentId])).permissions
  if (!Array.isArray(result)) return null
  const grants: Permissions = result
  const count = grants.reduce((sum, grant) => sum + grant.agents.length, 0)
  const available = (agents ?? []).filter(agent => agent.harness === 'overlay' && agentAllowsLocalComputer(agent))

  async function change(grantId: Permissions[number]['id'], agentId: string, enabled: boolean) {
    setBusy(true)
    try {
      await save({ workspaceId, environmentId, grantId, agentId, enabled })
    } catch {
      toast.error('Could not change local agent access. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="-mr-1.5 h-6 px-1.5 text-xs font-normal text-(--muted)" aria-label="Manage MCP access on this computer">
          {count ? `${count} allowed` : 'None allowed'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3 text-xs">
        <p className="mb-2 leading-relaxed">Allow a connected app to start and continue its own threads here. It receives the agent’s reply. Overlay stores requests and replies for 24 hours, then removes them in hourly batches. Your provider may charge for usage. Tool approvals stay here.</p>
        {!grants.length && <p>Connect an app with Everything or Admin access first.</p>}
        <div className="max-h-64 overflow-y-auto">
          {grants.map(grant => (
            <fieldset key={grant.id} className="py-1">
              <legend className="font-medium">{grant.name} · {new Date(grant.createdAt).toLocaleDateString()} · {grant.id.slice(-6)}</legend>
              {!available.length && !grant.agents.length && <p>Enable local computer tools for an agent first.</p>}
              {[...new Set([...available.map(agent => agent.id), ...grant.agents])].map(id => {
                const checked = grant.agents.includes(id)
                return (
                  <label key={id} className="flex items-center gap-2 py-1.5">
                    <Checkbox checked={checked} disabled={busy || (!checked && disabled)}
                      onCheckedChange={value => void change(grant.id, id, value === true)} />
                    {available.find(agent => agent.id === id)?.name ?? 'Unavailable agent'}
                  </label>
                )
              })}
            </fieldset>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
