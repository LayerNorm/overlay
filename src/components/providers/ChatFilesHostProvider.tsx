'use client'

import { useMemo, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { ChatFilesProvider, DraftCardProvider, type ChatFilesHost, type DraftCardProps } from '@overlay/chat-react'
import { useFileSummaries } from '@/hooks/use-file-tree'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'

/** Loaded with the first draft a reply shows. */
const DraftCard = dynamic(() => import('@/features/automations/components/DraftCards').then((module) => ({ default: module.DraftCard })))
const renderDraftCard = (props: DraftCardProps) => <DraftCard {...props} />

/**
 * File cards and tool rows in every chat surface read file metadata from Convex and open files on the Files page.
 * The app's cards for drafted automations and skills come from here too. Agent threads nest their own provider that opens files in the Library panel instead.
 */
export function ChatFilesHostProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const buildWorkspaceHref = useWorkspaceHref()
  const host = useMemo<ChatFilesHost>(() => ({
    useFileSummaries,
    openFile: ({ id }) => router.push(buildWorkspaceHref(null, `/app/files?file=${encodeURIComponent(id)}`)),
  }), [buildWorkspaceHref, router])
  return <ChatFilesProvider value={host}><DraftCardProvider value={renderDraftCard}>{children}</DraftCardProvider></ChatFilesProvider>
}
