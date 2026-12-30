'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { usePaginatedQuery } from 'convex/react'
import { ChevronRight, FileText } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button } from '@overlay/ui/primitives'
import { MarkdownMessage, UserMessageBubble } from '@overlay/chat-react'
import { UserMessageActions, AssistantVisualBlocks } from '@overlay/chat-react/transcript'
import { IMPORTED_CHAT_SOURCE_NAMES, type ImportedChatSource, type ImportedMessage } from '@overlay/desktop-bridge/imported-chats'
import { api } from '../../../../convex/_generated/api'
import { useLocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { LoadMessages } from '@/features/chat/components/private-threads/PrivateThreadRows'
import { NearbyRow, ROW_LABEL_CHARS } from '@/features/chat/components/timeline/NearbyRow'
import { useLocalChatsBridge } from '../hooks/useImports'
import { chatDay, plural } from '@/shared/chat-import/apps'
import { ImportedAppLogo } from './ImportedAppLogo'

/** The messages of an imported chat, read-only: each reply carries the app it came from and its date. */

const PAGE = 100
type Shown = ImportedMessage & { id: string }

function Actions({ actions }: { actions: readonly string[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="my-1">
      <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => setOpen(!open)}
        className="-ml-2 max-w-full gap-1 text-[13px] font-normal text-(--muted)">
        <span className="truncate">{actions.length === 1 ? actions[0] : plural(actions.length, 'step')}</span>
        <ChevronRight aria-hidden size={13} className={cn('shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
      </Button>
      {open ? (
        <ul className="mt-1 rounded-xl bg-(--soft-group) px-3 py-2 font-mono text-xs leading-[18px] text-(--muted)">
          {actions.map((action, index) => <li key={index} className="wrap-anywhere">{action}</li>)}
        </ul>
      ) : null}
    </div>
  )
}

function Files({ files, end = false }: { files: readonly string[]; end?: boolean }) {
  return (
    <div className={cn('mb-1.5 flex flex-wrap gap-1.5', end && 'justify-end')}>
      {files.map((name, index) => (
        <span key={index} title="The file itself wasn’t imported" className="flex max-w-[220px] items-center gap-1.5 rounded-xl bg-(--surface-elevated) px-2.5 py-1.5 text-xs">
          <FileText aria-hidden size={13} className="shrink-0 text-(--muted)" /><span className="truncate font-medium text-(--foreground)">{name}</span>
        </span>
      ))}
    </div>
  )
}

function Row({ message, source, first }: { message: Shown; source: ImportedChatSource; first: boolean }) {
  if (message.role === 'user') return (
    <div className="group/exchange flex justify-end">
      <div className="flex min-w-0 max-w-[min(92%,36rem)] flex-col items-end sm:max-w-[75%]">
        {message.files?.length ? <Files files={message.files} end /> : null}
        {message.text ? <UserMessageBubble className="ml-auto max-w-full" contentClassName="whitespace-normal"><MarkdownMessage text={message.text} isStreaming={false} /></UserMessageBubble> : null}
        <UserMessageActions markdown={message.text} />
      </div>
    </div>
  )
  return (
    <div className={cn('group/exchange flex gap-2.5', !first && '-mt-2')}>
      <span aria-hidden className="flex w-9 shrink-0 items-start justify-center pt-0.5">{first ? <ImportedAppLogo source={source} size={20} /> : null}</span>
      <div className="reply-column min-w-0 flex-1">
        {first ? (
          <p className="mb-0.5 text-[13px] font-medium text-(--foreground)">
            {IMPORTED_CHAT_SOURCE_NAMES[source]}{message.at ? <span className="ml-1.5 text-xs font-normal text-(--muted-light)">{chatDay(message.at)}</span> : null}
          </p>
        ) : null}
        {message.files?.length ? <Files files={message.files} /> : null}
        {message.text ? (
          <AssistantVisualBlocks blocks={[{ kind: 'text', text: message.text }]} blockKeyPrefix={message.id} markdownKeyPrefix={message.id}
            isStreaming={false} isTextStreaming={false} suppressTypingIndicator />
        ) : null}
        {message.actions?.length ? <Actions actions={message.actions} /> : null}
      </div>
    </div>
  )
}

function Rows({ source, messages, more, loading, onLoad }: {
  source: ImportedChatSource; messages: readonly Shown[]; more: boolean; loading: boolean; onLoad(): void
}) {
  return (
    <div data-imported-chat="" className="flex flex-col gap-4">
      {messages.map((message, index) => (
        <NearbyRow key={message.id} rowProps={{ 'data-imported-message': message.id }} label={message.text.slice(0, ROW_LABEL_CHARS) || 'Message'}>
          <Row message={message} source={source} first={messages[index - 1]?.role !== 'assistant'} />
        </NearbyRow>
      ))}
      {more ? <LoadWhenNear loading={loading} onLoad={onLoad} /> : null}
    </div>
  )
}

/** Loads the next page as the reader gets near; the button is for the keyboard. */
function LoadWhenNear({ loading, onLoad }: { loading: boolean; onLoad(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const load = useRef(onLoad)
  useEffect(() => { load.current = onLoad })
  useEffect(() => {
    if (loading || !ref.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) load.current() }, { rootMargin: '600px 0px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [loading])
  return <div ref={ref}><LoadMessages label="newer" loading={loading} onLoad={onLoad} /></div>
}

/** A chat from an export file. */
export function SavedChatMessages({ workspaceId, chatId, source }: { workspaceId: string; chatId: string; source: ImportedChatSource }) {
  const { results, status, loadMore } = usePaginatedQuery(api.chat.importedChats.messages, { workspaceId, chatId }, { initialNumItems: PAGE })
  return <Rows source={source} messages={results} more={status === 'CanLoadMore' || status === 'LoadingMore'} loading={status === 'LoadingMore'} onLoad={() => loadMore(PAGE)} />
}

type LocalPages = { key: string; source: ImportedChatSource; messages: Shown[]; next: number | null }

/** A coding chat on this computer; nothing when it isn't here. */
export function ComputerChatMessages({ workspaceId, chatId }: { workspaceId: string; chatId: string }) {
  const bridge = useLocalChatsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const key = `${workspaceId}:${chatId}`
  const [pages, setPages] = useState<LocalPages | null>(null)
  const [loading, setLoading] = useState(false)
  const read = useMemo(() => async (from: number): Promise<Omit<LocalPages, 'key'> | null> => {
    const page = bridge && owner ? await bridge.call('localChats.get', { owner, id: chatId, from }).catch(() => null) : null
    return page && { source: page.chat.source, next: page.next, messages: page.messages.map((message, index) => ({ ...message, id: `${chatId}:${from + index}` })) }
  }, [bridge, chatId, owner])
  useEffect(() => {
    let live = true
    void read(0).then(page => { if (live && page) setPages({ key, ...page }) })
    return () => { live = false }
  }, [key, read])
  if (!pages || pages.key !== key) return null
  const more = async () => {
    if (pages.next === null || loading) return
    setLoading(true)
    const page = await read(pages.next)
    setPages(current => page && current?.key === key ? { ...current, next: page.next, messages: [...current.messages, ...page.messages] } : current)
    setLoading(false)
  }
  return <Rows source={pages.source} messages={pages.messages} more={pages.next !== null} loading={loading} onLoad={() => void more()} />
}
