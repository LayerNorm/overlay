'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Archive } from '@overlay/ui/icons'
import { SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '@overlay/ui/primitives'
import { useImportedHref } from '../hooks/useImports'
import { useImportedList } from '../hooks/useImportedList'
import { ImportedAppLogo } from './ImportedAppLogo'

const NEWEST = 5

/** Chats → Personal → Imported: the newest few, and the way to all of them. */
export function ImportedSidebarSection({ workspaceId, onNavigate }: { workspaceId: string; onNavigate?: () => void }) {
  return <Suspense fallback={null}><Section workspaceId={workspaceId} onNavigate={onNavigate} /></Suspense>
}

function Section({ workspaceId, onNavigate }: { workspaceId: string; onNavigate?: () => void }) {
  const params = useSearchParams()
  const href = useImportedHref(workspaceId)
  const { rows } = useImportedList(workspaceId, null, NEWEST)
  const shown = params?.get('view') === 'imported'
  const chatId = shown ? params?.get('imported') ?? null : null
  return (
    <SidebarMenuSub className="ml-0 mr-0 border-l-0 px-0">
      {rows.slice(0, NEWEST).map(chat => (
        <SidebarMenuSubItem key={chat.id}>
          <SidebarMenuSubButton asChild isActive={chatId === chat.id} className="h-8 gap-2.5 text-sm">
            <Link href={href.chat(chat.id)} onClick={onNavigate} aria-current={chatId === chat.id ? 'page' : undefined}>
              <ImportedAppLogo source={chat.source} size={16} />
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
            </Link>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      ))}
      <SidebarMenuSubItem>
        <SidebarMenuSubButton asChild isActive={shown && !chatId} className="h-8 gap-2.5 text-sm">
          <Link href={href.list()} onClick={onNavigate} aria-current={shown && !chatId ? 'page' : undefined}>
            <Archive aria-hidden /><span className="text-(--muted)">All imported</span>
          </Link>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    </SidebarMenuSub>
  )
}
