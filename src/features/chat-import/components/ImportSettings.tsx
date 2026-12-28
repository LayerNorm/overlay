'use client'

import { Laptop } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import type { ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'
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

const SUGGESTIONS_NEED = { all: ['memory.use', 'models.use'] } as const

/**
 * Settings → Import (internal/develop/chat-import.md): chats from other AI apps' export files on every surface; coding
 * chats and other AI tools' settings from this computer in the desktop app.
 */
export function ImportSettings() {
  const { activeWorkspaceId } = useWorkspace()
  const navigate = useSettingsNavigate()
  const href = useImportedHref(activeWorkspaceId)
  const desktop = useLocalChatsBridge() !== null
  const imports = useExportImport(activeWorkspaceId)
  const { allows } = useAuthorization()
  // Suggested memories run on the person's own agent.
  useEnsurePersonalChief(true)
  if (!activeWorkspaceId) return null
  const view = (source: ImportedChatSource) => navigate(href.list(source))
  const sizeBytes = (imports.overview?.sources ?? []).reduce((sum, source) => sum + source.sizeBytes, 0)
  return (
    <div className="flex flex-col gap-5">
      <DesktopSection title="Chats from other AI apps" description="Bring them in from an export file. Imported chats are private to you.">
        <ExportFiles imports={imports} onView={view} />
      </DesktopSection>
      <DesktopSection title="Coding chats on this computer"
        description={desktop ? 'They stay on this computer. Continuing one sends it to the AI model you use.' : 'Overlay on the web can’t read them.'}>
        {desktop ? <ComputerChats workspaceId={activeWorkspaceId} onView={view} /> : (
          <div className="overflow-hidden rounded-[18px] bg-(--soft-group)">
            <ImportRow icon={<Laptop size={16} strokeWidth={1.75} />} title="Codex and Claude Code chats are on your computer" detail="Import them with the Overlay desktop app"
              end={<Button variant="outline" size="sm" asChild><a href={DESKTOP_DOWNLOAD_PATH} target="_blank" rel="noreferrer">Get the app</a></Button>} />
          </div>
        )}
      </DesktopSection>
      {/* Coding chats stay on this computer, so memories come only from export files. */}
      {imports.overview?.sources.some(source => source.chats > 0) && allows(SUGGESTIONS_NEED) ? <DesktopSection title="Memories"><LearnFromChats /></DesktopSection> : null}
      <DesktopImportSettings />
      {sizeBytes > 0 && imports.overview ? (
        <p className="px-1 text-xs text-(--muted-light)">
          Imported chats use {formatBytes(sizeBytes)} of your {formatBytes(imports.overview.storageLimitBytes)} storage.
        </p>
      ) : null}
    </div>
  )
}
