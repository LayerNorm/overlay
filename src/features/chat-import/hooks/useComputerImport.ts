'use client'

import { useCallback, useState } from 'react'
import { toast } from '@overlay/ui/primitives'
import { MAX_LOCAL_CHATS_PER_IMPORT } from '@overlay/desktop-bridge'
import { plural } from '@/shared/chat-import/apps'
import { importedToast } from './useExportImport'
import { useLocalChatScan } from './useImports'

/** Finding and importing the Codex and Claude Code chats on this computer. Nothing leaves it. */
export function useComputerImport(workspaceId: string | null | undefined) {
  const scan = useLocalChatScan(workspaceId)
  const { bridge, owner } = scan
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)

  /** True when every chat came over. */
  const importChats = useCallback(async (ids: readonly string[], options: { quiet?: boolean } = {}): Promise<boolean> => {
    if (!bridge || !owner || !ids.length) return true
    let imported = 0, failed = 0
    setSaving({ done: 0, total: ids.length })
    try {
      for (let from = 0; from < ids.length; from += MAX_LOCAL_CHATS_PER_IMPORT) {
        const result = await bridge.call('localChats.import', { owner, ids: ids.slice(from, from + MAX_LOCAL_CHATS_PER_IMPORT) })
        imported += result.imported
        failed += result.failed
        setSaving({ done: imported + failed, total: ids.length })
      }
    } catch {
      failed = ids.length - imported
    } finally {
      setSaving(null)
    }
    if (failed) toast.error(`${plural(failed, 'chat')} couldn’t be read, so ${failed === 1 ? 'it wasn’t' : 'they weren’t'} imported.`)
    if (imported && !options.quiet) importedToast(imported)
    return !failed
  }, [bridge, owner])

  return { ...scan, saving, importChats }
}
