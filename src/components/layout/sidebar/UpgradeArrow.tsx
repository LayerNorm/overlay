'use client'

import { useState } from 'react'
import { ArrowUp, Cloud, Sparkles, Users } from 'lucide-react'
import { canManageWorkspace } from '@overlay/workspace-contracts'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@overlay/ui/primitives'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { useWorkspacePlanTier } from '@/hooks/use-workspace-scope'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import styles from './UpgradeArrow.module.css'

const REASONS = [
  { Icon: Sparkles, text: 'Every Overlay model, with no keys to manage' },
  { Icon: Cloud, text: 'Cloud computers for your agents' },
  { Icon: Users, text: 'Work with your team' },
]

/**
 * The way to a plan, at the bottom of the sidebar. Only a workspace without a subscription has it, and only for the
 * people who can choose one; it waits until the workspace has been set up, which asks for a plan itself.
 */
export function UpgradeArrow({ expanded }: { expanded: boolean }) {
  const workspace = useOptionalWorkspace()?.activeWorkspace
  const tier = useWorkspacePlanTier()
  const [open, setOpen] = useState(false)
  if (tier !== 'free' || !workspace || workspace.setup || !canManageWorkspace(workspace.role)) return null
  const circle = <span className={styles.circle}><ArrowUp size={16} strokeWidth={2.25} aria-hidden /></span>
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Upgrade ${workspace.name}`}
          className={expanded ? 'h-auto w-full justify-start gap-2 rounded-lg px-1 py-1 text-left text-[13px] font-normal' : 'size-10 rounded-lg p-0'}>
          {circle}{expanded ? 'Upgrade' : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" className="w-72 p-4">
        <p className="truncate text-sm font-medium">Upgrade {workspace.name}</p>
        <ul className="mt-3 flex flex-col gap-2.5">
          {REASONS.map(({ Icon, text }) => <li key={text} className="flex items-center gap-2.5 text-[13px] text-(--muted)"><Icon size={15} strokeWidth={1.75} aria-hidden className="shrink-0" />{text}</li>)}
        </ul>
        <Button variant="primary" size="sm" className="mt-4 w-full rounded-full" onClick={() => { setOpen(false); openSettings(UPGRADE_SETTINGS) }}>See plans</Button>
      </PopoverContent>
    </Popover>
  )
}
