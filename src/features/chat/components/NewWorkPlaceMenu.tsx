'use client'

import { Cloud, Laptop } from 'lucide-react'
import { useNewWorkPlace } from '@/components/desktop/useNewAgentThread'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { ComposerMenu, ComposerMenuChip, ComposerMenuRow } from './ComposerMenus'

/** Under the message box of a new chat or automation in the desktop app: this computer or the cloud. */
export function NewWorkPlaceMenu({ place, onPlace }: { place: 'computer' | 'cloud'; onPlace(place: 'computer' | 'cloud'): void }) {
  const { activeWorkspaceId } = useWorkspace()
  const free = useNewWorkPlace(activeWorkspaceId) === 'computer'
  const local = place === 'computer'
  return (
    <ComposerMenu width="w-64" trigger={<ComposerMenuChip Icon={local ? Laptop : Cloud} label={local ? 'This computer' : 'Cloud'} name="Where this runs" />}>
      <ComposerMenuRow Icon={Laptop} label="This computer" note={free ? 'Free' : undefined} selected={local} onSelect={() => onPlace('computer')} />
      <ComposerMenuRow Icon={Cloud} label="Cloud" note={free ? 'Needs a paid plan' : undefined} selected={!local}
        onSelect={() => { if (free) openSettings(UPGRADE_SETTINGS); else onPlace('cloud') }} />
    </ComposerMenu>
  )
}
