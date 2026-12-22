'use client'

import { FileText, Files, FolderOpen, Images } from '@overlay/ui/icons'
import type { InlineNavItem } from './AppSidebarInlinePanels'

export type FilesCategory = 'all' | 'notes' | 'files' | 'outputs'

/** Subnavigation for the Files secondary panel, mirroring `chatsInlineItems`. */
export const filesInlineItems: ReadonlyArray<InlineNavItem> = [
  { id: 'all', label: 'All', icon: Files },
  { id: 'notes', label: 'Notes', icon: FileText },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'outputs', label: 'Outputs', icon: Images },
]

export function resolveFilesCategory(view: string | null | undefined): FilesCategory {
  if (view === 'notes' || view === 'files' || view === 'outputs') return view
  return 'all'
}
