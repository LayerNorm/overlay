'use client'

import { useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQuery } from 'convex/react'
import { Loader2, MoreHorizontal, Search, Trash2 } from 'lucide-react'
import {
  Button, Dialog, DialogContent, DialogDescription, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, toast,
} from '@overlay/ui/primitives'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { AppScreenBody, AppScreenShell } from '@overlay/modules-react/shell'
import {
  IMPORTED_CHAT_SOURCES, IMPORTED_CHAT_SOURCE_NAMES, isComputerChatSource, type ImportedChatSource,
} from '@overlay/desktop-bridge/imported-chats'
import { api } from '../../../../convex/_generated/api'
import { ContextSidebarToggle } from '@/components/layout/AppBreadcrumbProvider'
import { FloatingBar, FLOATING_BAR_INSET, FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { useLocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { ChatSurfaceEmptyState } from '@/features/chat/components/ChatSurfaceEmptyState'
import { NearbyRows } from '@/features/chat/components/timeline/NearbyRow'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { useContinueImport } from '../hooks/useContinueImport'
import { useImportedCount, useImportedHref, useImportOverview, useLocalChatsBridge, useLocalImports, type ImportedChatRow } from '../hooks/useImports'
import { useImportedList, useImportedSearch } from '../hooks/useImportedList'
import { chatDay, chatMonth, folderBaseName, isComputerChatId } from '@/shared/chat-import/apps'
import { FilterChip } from './ChatPickerDialog'
import { ImportedAppLogo } from './ImportedAppLogo'
import { ComputerChatMessages, SavedChatMessages } from './ImportedMessages'

/** Chats → Imported (internal/develop/chat-import.md): the list, or one chat to read and continue. */
export function ImportedPages({ workspaceId }: { workspaceId: string | null | undefined }) {
  const params = useSearchParams()
  const chatId = params?.get('imported') ?? null
  const from = params?.get('from') ?? null
  const source = IMPORTED_CHAT_SOURCES.find(name => name === from) ?? null
  if (!workspaceId) return <Page title="Imported"><Loading label="Loading your chats" /></Page>
  if (!chatId) return <ImportedList key={source ?? 'all'} workspaceId={workspaceId} initialSource={source} />
  return isComputerChatId(chatId)
    ? <ComputerChat key={chatId} workspaceId={workspaceId} chatId={chatId} />
    : <SavedChat key={chatId} workspaceId={workspaceId} chatId={chatId} />
}

function Page({ title, actions, children, foot }: { title: ReactNode; actions?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  return (
    <AppScreenShell contentClassName="flex min-h-0">
      <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col">
        <FloatingBar left={<ContextSidebarToggle />} right={actions}>
          <h1 className="floating-glass flex h-[38px] min-w-0 max-w-[480px] items-center gap-2 rounded-full px-4 text-sm font-medium text-(--foreground)">{title}</h1>
        </FloatingBar>
        <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex min-h-0 flex-1 flex-col">
          <div ref={scroller} className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-4 ${FLOATING_BAR_INSET}`}>
            <NearbyRows scrollerRef={scroller}>{children}</NearbyRows>
          </div>
          {foot}
        </AppScreenBody>
      </div>
    </AppScreenShell>
  )
}

function ImportedList({ workspaceId, initialSource }: { workspaceId: string; initialSource: ImportedChatSource | null }) {
  const [words, setWords] = useState('')
  const [source, setSource] = useState(initialSource)
  const href = useImportedHref(workspaceId)
  const count = useImportedCount(workspaceId)
  const overview = useImportOverview(workspaceId)
  const local = useLocalImports(workspaceId)
  const list = useImportedList(workspaceId, source)
  const found = useImportedSearch(workspaceId, words, source)
  const searching = Boolean(words.trim())
  const rows = searching ? found : list.loading ? null : list.rows
  const apps = IMPORTED_CHAT_SOURCES.filter(name => overview?.sources.some(entry => entry.source === name) || local?.some(chat => chat.source === name))
  const months = useMemo(() => {
    const groups = new Map<string, ImportedChatRow[]>()
    for (const chat of rows ?? []) {
      const month = chatMonth(chat.updatedAt)
      groups.set(month, [...groups.get(month) ?? [], chat])
    }
    return [...groups]
  }, [rows])

  if (count === 0) return (
    <Page title="Imported">
      <ChatSurfaceEmptyState title="No imported chats" description="Bring in your chats from ChatGPT, Claude, Gemini and coding apps."
        action={<Button variant="secondary" size="sm" onClick={() => openSettings('/app/settings?section=import')}>Import chats</Button>} />
    </Page>
  )
  return (
    <Page title={<>Imported{count ? <span className="font-normal text-(--muted)">{count.toLocaleString('en-US')}</span> : null}</>}>
      <div className="mx-auto w-full max-w-3xl pb-10 pt-1">
        <div className="relative">
          <Search aria-hidden size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-(--muted)" />
          <Input value={words} onChange={event => setWords(event.target.value)} placeholder="Search imported chats" aria-label="Search imported chats"
            className="h-9 rounded-xl border-0 bg-(--soft-group) pl-9 text-sm" />
        </div>
        {apps.length > 1 ? (
          <div role="group" aria-label="App" className="mt-2.5 flex flex-wrap gap-1.5">
            <FilterChip on={!source} onClick={() => setSource(null)}>All</FilterChip>
            {apps.map(name => <FilterChip key={name} on={source === name} onClick={() => setSource(name)}>{IMPORTED_CHAT_SOURCE_NAMES[name]}</FilterChip>)}
          </div>
        ) : null}
        {rows === null ? <Loading label={searching ? 'Searching' : 'Loading your chats'} /> : null}
        {rows?.length === 0 ? <p className="p-7 text-center text-sm text-(--muted)">No imported chats match.</p> : null}
        {months.map(([month, chats]) => (
          <section key={month} className="mt-5">
            <h2 className="mb-2 px-1 text-sm font-medium text-(--foreground)">{month}</h2>
            <div className="divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)">
              {chats.map(chat => (
                <Link key={chat.id} href={href.chat(chat.id)} className="flex min-h-[46px] items-center gap-3 px-3.5 py-2 text-sm text-(--foreground) hover:bg-(--surface-subtle)">
                  <ImportedAppLogo source={chat.source} />
                  <span className="sr-only">{IMPORTED_CHAT_SOURCE_NAMES[chat.source]}:</span>
                  <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                  {chat.folder ? <span title={chat.folder} className="max-w-[40%] truncate text-[13px] text-(--muted)">{folderBaseName(chat.folder)}</span> : null}
                  <span className="shrink-0 text-[13px] text-(--muted)">{chatDay(chat.updatedAt)}</span>
                </Link>
              ))}
            </div>
          </section>
        ))}
        {!searching && list.hasMore ? (
          <div className="mt-4 flex justify-center"><Button variant="ghost" size="sm" disabled={list.loadingMore} onClick={list.loadMore}>{list.loadingMore ? 'Loading' : 'Load older chats'}</Button></div>
        ) : null}
      </div>
    </Page>
  )
}

function Loading({ label }: { label: string }) {
  return <div role="status" aria-label={label} className="flex justify-center p-8 text-(--muted)"><Loader2 size={16} className="animate-spin motion-reduce:animate-none" /></div>
}

function SavedChat({ workspaceId, chatId }: { workspaceId: string; chatId: string }) {
  const chat = useQuery(api.chat.importedChats.get, { workspaceId, chatId })
  const remove = useMutation(api.chat.importedChats.remove)
  if (chat === undefined) return <Page title="Imported"><Loading label="Loading this chat" /></Page>
  if (!chat?.listed) return <Page title="Imported"><ChatSurfaceEmptyState title="Chat not found" description="It was removed, or it belongs to someone else." /></Page>
  return (
    <ReadChat workspaceId={workspaceId} chatId={chatId} title={chat.title} source={chat.source}
      note={`Imported from ${IMPORTED_CHAT_SOURCE_NAMES[chat.source]}. Only you can see it.`}
      onRemove={async () => { await remove({ workspaceId, chatId }) }}>
      <SavedChatMessages workspaceId={workspaceId} chatId={chatId} source={chat.source} />
    </ReadChat>
  )
}

function ComputerChat({ workspaceId, chatId }: { workspaceId: string; chatId: string }) {
  const bridge = useLocalChatsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const chats = useLocalImports(workspaceId)
  const chat = chats?.find(entry => entry.id === chatId)
  if (chats === null) return <Page title="Imported"><Loading label="Loading this chat" /></Page>
  if (!chat) return (
    <Page title="Imported">
      <ChatSurfaceEmptyState title="This chat isn’t on this computer" description={bridge ? 'It was removed, or imported on another computer.' : 'Open it in the Overlay desktop app, on the computer you imported it on.'} />
    </Page>
  )
  return (
    <ReadChat workspaceId={workspaceId} chatId={chatId} title={chat.title} source={chat.source}
      note={`From ${IMPORTED_CHAT_SOURCE_NAMES[chat.source]}${chat.folder ? `, in ${chat.folder}` : ''}. Only on this computer.`}
      onRemove={async () => { if (bridge && owner) await bridge.call('localChats.remove', { owner, ids: [chatId] }) }}>
      <ComputerChatMessages workspaceId={workspaceId} chatId={chatId} />
    </ReadChat>
  )
}

function ReadChat({ workspaceId, chatId, title, source, note, onRemove, children }: {
  workspaceId: string; chatId: string; title: string; source: ImportedChatSource; note: string; onRemove(): Promise<void>; children: ReactNode
}) {
  const router = useRouter()
  const href = useImportedHref(workspaceId)
  const { start, starting, ready, needsPlan, closePlan } = useContinueImport(workspaceId)
  const [removing, setRemoving] = useState<'asked' | 'busy' | null>(null)
  const name = IMPORTED_CHAT_SOURCE_NAMES[source]
  const remove = async () => {
    setRemoving('busy')
    try {
      await onRemove()
      router.replace(href.list())
    } catch {
      toast.error('Couldn’t remove this chat. Try again.')
      setRemoving(null)
    }
  }
  return (
    <>
      <Page
        title={<><ImportedAppLogo source={source} size={16} /><span className="truncate">{title}</span></>}
        actions={(
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" aria-label="More" className={FLOATING_BUTTON}><MoreHorizontal size={16} /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => setRemoving('asked')} className="gap-2 text-xs text-destructive"><Trash2 size={14} strokeWidth={1.75} />Remove</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        foot={(
          <div className="w-full min-w-0 shrink-0 px-3 pb-5 pt-2 sm:px-4">
            <div role="note" className="mx-auto flex max-w-4xl items-center gap-3 rounded-3xl bg-(--soft-group) py-2.5 pl-[18px] pr-3">
              <p className="min-w-0 flex-1 text-[13px] text-(--muted) wrap-anywhere">{note}</p>
              <Button variant="primary" size="sm" disabled={starting || !ready} onClick={() => void start(chatId)} className="rounded-full px-4">
                {starting ? 'Starting' : 'Continue'}
              </Button>
            </div>
          </div>
        )}
      >
        <div className="mx-auto w-full max-w-4xl pb-6 pt-2">{children}</div>
      </Page>
      <ConfirmDialog
        isOpen={removing !== null}
        title="Remove this chat?"
        description={`The imported copy is deleted from Overlay. The original stays in ${isComputerChatSource(source) ? `${name}, on this computer` : name}, and threads you continued stay too.`}
        confirmLabel="Remove"
        busy={removing === 'busy'}
        busyLabel="Removing"
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
      />
      <Dialog open={needsPlan} onOpenChange={open => { if (!open) closePlan() }}>
        <DialogContent>
          <DialogTitle className="pr-8 text-base font-semibold">Continue in the cloud with a plan</DialogTitle>
          <DialogDescription className="text-sm text-(--muted)">
            Free threads run on your computer. You can continue this chat there with the desktop app, or choose a plan to continue here.
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={closePlan}>Not now</Button>
            <Button variant="primary" size="sm" onClick={() => { closePlan(); openSettings(UPGRADE_SETTINGS) }}>Choose a plan</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
