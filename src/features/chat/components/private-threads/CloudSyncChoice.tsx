'use client'

import { Cloud, CloudOff } from 'lucide-react'
import { ComposerMenu, ComposerMenuChip, ComposerMenuRow } from '../ComposerMenus'

/**
 * Cloud sync for a thread on this computer (internal/develop/private-threads.md): chosen before the first message,
 * fixed after it. "Not synced" runs the agent here and keeps the transcript only on this computer. It is always last
 * on the right of the row under the message box.
 */

const NOT_SYNCED = 'Saved only on this computer. With your own key, messages go straight to the model’s provider. '
  + 'Otherwise they pass through Overlay without being stored.'

export function CloudSyncChoice({ synced, disabled, onChoose }: { synced: boolean; disabled?: boolean; onChoose(synced: boolean): void }) {
  return (
    <ComposerMenu align="end" trigger={<ComposerMenuChip last Icon={synced ? Cloud : CloudOff} label={synced ? 'Synced' : 'Not synced'} name="Cloud sync" disabled={disabled} />}>
      <ComposerMenuRow Icon={Cloud} label="Synced" selected={synced} onSelect={() => { if (!synced) onChoose(true) }}
        info="Saved to your workspace. You can read it on any device." tipAboveRow={0} />
      <ComposerMenuRow Icon={CloudOff} label="Not synced" selected={!synced} onSelect={() => { if (synced) onChoose(false) }} info={NOT_SYNCED} tipAboveRow={1} />
    </ComposerMenu>
  )
}

/** After the first message the choice is fixed; only a thread that is not synced says so. */
export function NotSyncedLabel() {
  return (
    <span title="Set when the thread started" className="order-last inline-flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-[11px] text-(--muted-light)">
      <CloudOff size={12} strokeWidth={1.75} className="shrink-0" />
      <span className="truncate">Not synced</span>
    </span>
  )
}

export function NotSyncedMark() {
  return <CloudOff size={12} strokeWidth={1.75} aria-label="Not synced" className="shrink-0 text-(--muted-light)" />
}
