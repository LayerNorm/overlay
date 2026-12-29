'use client'

import { useEffect, useState } from 'react'
import { Brain, Laptop, RefreshCw } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import type { ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'
import type { UpdateStatus } from '@overlay/desktop-bridge'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useSettingsNavigate } from '@/components/settings/settings-location-context'
import { DesktopImportSettings } from '@/features/settings/components/DesktopImportSettings'
import { DesktopSection } from '@/features/settings/components/DesktopSettingsParts'
import { formatBytes } from '@/shared/storage/storage-limits'
import { useAuthorization } from '@/components/providers/AuthorizationProvider'
import { useEnsurePersonalChief } from '@/hooks/use-agent-directory'
import { DESKTOP_DOWNLOAD_PATH } from '@/shared/web/latest-release'
import { useExportImport } from '../hooks/useExportImport'
import { useImportedHref, useLocalChatsBridge } from '../hooks/useImports'
import { ComputerChats } from './ComputerChats'
import { ExportFiles, ImportRow } from './ExportFiles'
import { LearnFromChats } from './LearnFromChats'

const GROUP = 'divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)'
const SUGGESTIONS_NEED = { all: ['memory.use', 'models.use'] } as const

/**
 * Settings → Import (internal/develop/chat-import.md): chats from other AI apps' export files on every surface; coding
 * chats and other AI tools' settings from this computer in the desktop app.
 */
export function ImportSettings() {
  const { activeWorkspaceId } = useWorkspace()
  const navigate = useSettingsNavigate()
  const href = useImportedHref(activeWorkspaceId)
  const localChats = useLocalChatsBridge() !== null
  const inApp = useDesktopBridge() !== null || isDesktopShell()
  const imports = useExportImport(activeWorkspaceId)
  const { allows } = useAuthorization()
  // Suggested memories run on the person's own agent.
  useEnsurePersonalChief(true)
  if (!activeWorkspaceId) return null
  const view = (source: ImportedChatSource) => navigate(href.list(source))
  const sizeBytes = (imports.overview?.sources ?? []).reduce((sum, source) => sum + source.sizeBytes, 0)
  const coding = (
    <DesktopSection key="coding" title={inApp ? 'Coding chats on this computer' : 'Coding chats on your computer'}
      description={localChats ? 'They stay on this computer. Continuing one sends it to the AI model you use.' : undefined}>
      {localChats ? <ComputerChats workspaceId={activeWorkspaceId} onView={view} /> : inApp ? <UpdateForChats /> : (
        <div className={GROUP}>
          <ImportRow icon={<Laptop size={16} strokeWidth={1.75} />} title="Codex and Claude Code" detail="Import these chats with the desktop app"
            end={<Button variant="outline" size="sm" asChild><a href={DESKTOP_DOWNLOAD_PATH} target="_blank" rel="noreferrer">Get the app</a></Button>} />
        </div>
      )}
    </DesktopSection>
  )
  const memories = (
    <DesktopSection key="memories" title="Memories">
      <div className={GROUP}>
        <ImportRow icon={<Brain size={16} strokeWidth={1.75} />} title="What other AIs know about you" detail="Paste it all or add a file, any length"
          end={<Button variant="outline" size="sm" onClick={() => navigate('/app/settings?section=memories')}>Add memories</Button>} />
        {/* Coding chats stay on this computer, so memories come only from export files. */}
        {imports.overview?.sources.some(source => source.chats > 0) && allows(SUGGESTIONS_NEED) ? <LearnFromChats /> : null}
      </div>
    </DesktopSection>
  )
  const chats = (
    <DesktopSection key="chats" title="Chats from other AI apps" description="Bring them in from an export file. Only you can see them.">
      <ExportFiles imports={imports} onView={view} />
    </DesktopSection>
  )
  return (
    <div className="flex flex-col gap-[22px]">
      {/* What is already on this computer needs no export, so it comes first in the app. */}
      {inApp ? [coding, <DesktopImportSettings key="setup" />, memories, chats] : [memories, chats, coding]}
      {sizeBytes > 0 && imports.overview ? (
        <p className="px-1 text-xs text-(--muted-light)">
          Imported chats use {formatBytes(sizeBytes)} of your {formatBytes(imports.overview.storageLimitBytes)} storage.
        </p>
      ) : null}
    </div>
  )
}

/** In a desktop app from before it could read coding chats: updating it, instead of getting an app the person has. */
function UpdateForChats() {
  const desktop = useDesktopBridge()
  const bridge = desktop?.info.capabilities.includes('updates') ? desktop.bridge : null
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [asked, setAsked] = useState(false)
  useEffect(() => bridge?.on('updates.status', setStatus), [bridge])
  useEffect(() => { if (asked && status?.state === 'downloaded') void bridge?.call('updates.install', undefined).catch(() => setAsked(false)) }, [asked, bridge, status])
  const update = () => {
    setAsked(true)
    void bridge?.call('updates.check', undefined).then(setStatus, () => setStatus({ state: 'error' }))
  }
  const working = asked && (status === null || ['checking', 'available', 'downloading', 'downloaded'].includes(status.state))
  const none = asked && !working
  return (
    <div className={GROUP}>
      <ImportRow icon={<RefreshCw size={16} strokeWidth={1.75} className={working ? 'animate-spin motion-reduce:animate-none' : undefined} />}
        title={working ? 'Updating Overlay' : 'Update Overlay to import these chats'}
        detail={working ? 'It opens again when it’s ready.' : none ? status?.state === 'error' ? 'Couldn’t check for updates. Try again.' : 'The update isn’t out yet. Try again later.' : 'This version can’t read them yet.'}
        end={working ? null : bridge ? <Button variant="primary" size="sm" onClick={update}>{none ? 'Try again' : 'Update'}</Button>
          : <Button variant="outline" size="sm" asChild><a href={DESKTOP_DOWNLOAD_PATH} target="_blank" rel="noreferrer">Get the update</a></Button>} />
    </div>
  )
}
