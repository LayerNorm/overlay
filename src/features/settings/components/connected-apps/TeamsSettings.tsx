'use client'

import { useState } from 'react'
import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import { Button, Input, toast } from '@overlay/ui/primitives'
import { SettingsGroup } from '@overlay/modules-react/settings'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { api } from '../../../../../convex/_generated/api'

export function TeamsSettings() {
  const { activeWorkspaceId: workspaceId } = useWorkspace()
  const { isAuthenticated } = useConvexAuth()
  const status = useQuery(api.integrations.teams.status, workspaceId && isAuthenticated ? { workspaceId } : 'skip')
  const link = useMutation(api.integrations.teams.link)
  const unlink = useMutation(api.integrations.teams.unlink)
  const block = useMutation(api.integrations.teams.setBlocked)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  if (!workspaceId || !status) return null
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
      setCode('')
    } catch {
      toast.error('Couldn’t update Teams. Check your workspace and try again with a fresh code.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsGroup>
      <div className="space-y-3 px-4 py-4 text-sm">
        <p className="font-medium">{status.linked ? 'Microsoft Teams linked' : 'Link your Teams account'}</p>
        <p className="text-(--muted)">{status.blocked ? 'Your workspace admin has disabled Teams access.' : status.linked
          ? 'Mention @Overlay in a channel or send a direct message. Replies you send here in Teams threads also appear in Teams.'
          : 'Once your admin installs Overlay, send “link” in a private Teams chat with Overlay. Enter your own code here within 10 minutes.'}</p>
        {!status.linked ? <div className="flex gap-2">
          <Input aria-label="One-time code" placeholder="One-time code" autoComplete="off" value={code} onChange={event => setCode(event.target.value.trim())} />
          <Button disabled={busy || !code} onClick={() => run(() => link({ workspaceId, code }))}>Link account</Button>
        </div> : !status.blocked && <Button variant="ghost" disabled={busy} onClick={() => run(() => unlink({ workspaceId }))}>Unlink account</Button>}
        {status.people.map(person => <div key={person.userId} className="flex items-center justify-between gap-2">
          {person.name}
          <Button variant="ghost" disabled={busy} onClick={() => run(() => block({ workspaceId, userId: person.userId, blocked: !person.blocked }))}>
            {person.blocked ? 'Allow' : 'Block'}
          </Button>
        </div>)}
      </div>
    </SettingsGroup>
  )
}
