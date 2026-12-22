'use client'

import { useSyncExternalStore } from 'react'
import { FileListSkeleton } from '@overlay/ui/feedback'
import { AppScreenBody, AppScreenShell } from '@overlay/modules-react/shell'
import { ExtensionCatalogPageSkeleton } from '@overlay/modules-react/extensions'
import { KnowledgeFileCardsSkeleton } from '@overlay/modules-react/knowledge'
import { NotebookEmptyState, NotePageSkeleton } from '@overlay/modules-react/notes'
import { RouteSkeletonHeader } from './AppRouteSkeletons'

export type FilesRouteSkeletonLayout = 'list' | 'cards'

export function FilesRouteSkeleton({ layout = 'list' }: { layout?: FilesRouteSkeletonLayout }) {
  return (
    <div className="flex h-full flex-col bg-(--background)">
      <RouteSkeletonHeader title="Files" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {layout === 'cards' ? <KnowledgeFileCardsSkeleton /> : <FileListSkeleton />}
      </div>
    </div>
  )
}

/**
 * Extensions (Connectors, Skills, MCPs, Apps): the `ExtensionsScreen` frame around the catalog page skeleton. Views that
 * know their page pass its title, noun and tab label; the route-level fallback leaves them as placeholders.
 */
export function ExtensionsRouteSkeleton(props: Parameters<typeof ExtensionCatalogPageSkeleton>[0]) {
  return (
    <AppScreenShell header={<RouteSkeletonHeader title={props.title} views />}>
      <AppScreenBody padding="none" maxWidth="none" className="h-full">
        <ExtensionCatalogPageSkeleton {...props} />
      </AppScreenBody>
    </AppScreenShell>
  )
}

/** Notes: the editor's header row (`px-6`) over the `.overlay-note-page` document column. */
const noUpdates = () => () => undefined
const urlNamesNote = () => new URLSearchParams(window.location.search).has('id')

export function NoteRouteSkeleton() {
  // Notes without a note open loads to the empty "notes" screen, not a document. The server assumes a note.
  const namesNote = useSyncExternalStore(noUpdates, urlNamesNote, () => true)
  return (
    <AppScreenShell header={<RouteSkeletonHeader className="px-6" />}>
      <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="h-full">
        {namesNote ? <NotePageSkeleton /> : <div className="flex h-full"><NotebookEmptyState disabled onCreateNote={() => undefined} /></div>}
      </AppScreenBody>
    </AppScreenShell>
  )
}
