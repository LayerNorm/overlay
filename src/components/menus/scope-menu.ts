'use client'

import { useCallback } from 'react'
import { Archive, Building2 } from 'lucide-react'
import { toast, type MenuAction } from '@overlay/ui/primitives'
import type { ScopedResourceKind } from '@overlay/app-core'
import { moveItemToWorkspace } from '@/components/dialogs/item-dialogs'
import { useScopeItemActions, type ScopedItem } from '@/hooks/use-scope-item-actions'
import { announceArchived } from '@/shared/app/archive-toast'

/** "Move to Workspace…" and "Archive" as menu rows, only where the server would allow them. */
export function useScopeMenu(resource: ScopedResourceKind) {
  const { optionsFor, archive, restore } = useScopeItemActions('content', resource)
  return useCallback((item: ScopedItem, name: string): { move: MenuAction | null; archive: MenuAction | null } => {
    const options = optionsFor(item)
    return {
      move: options.moveTo ? {
        id: 'move-workspace', label: 'Move to Workspace…', icon: Building2,
        onSelect: () => moveItemToWorkspace(resource, { ...item, ...(resource === 'work' ? { title: name } : { name }) }),
      } : null,
      archive: options.canArchive ? {
        id: 'archive', label: 'Archive', icon: Archive,
        onSelect: () => void archive(item._id).then(
          () => announceArchived({ name, undo: async () => { await restore(item._id) } }),
          (error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not archive this.'),
        ),
      } : null,
    }
  }, [archive, optionsFor, resource, restore])
}
