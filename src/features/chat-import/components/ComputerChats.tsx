'use client'

import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { IMPORTED_CHAT_SOURCE_NAMES, type ComputerChatSource } from '@overlay/desktop-bridge/imported-chats'
import { useComputerImport } from '../hooks/useComputerImport'
import { COMPUTER_APPS, plural } from '@/shared/chat-import/apps'
import { ChatPickerDialog } from './ChatPickerDialog'
import { ImportRow } from './ExportFiles'
import { ImportedAppLogo } from './ImportedAppLogo'

/** Settings → Import, in the desktop app: Codex and Claude Code chats on this computer. */
export function ComputerChats({ workspaceId, onView }: { workspaceId: string; onView(source: ComputerChatSource): void }) {
  const { found, saving, importChats } = useComputerImport(workspaceId)
  const [choosing, setChoosing] = useState<ComputerChatSource | null>(null)
  const offered = useMemo(() => (found ?? []).filter(chat => chat.source === choosing && (!chat.imported || chat.changed)), [choosing, found])
  if (!found) return (
    <div className="rounded-[18px] bg-(--soft-group) px-4 py-4 text-sm text-(--muted)" role="status">
      <Loader2 size={14} className="mr-2 inline animate-spin motion-reduce:animate-none" />Looking for your chats
    </div>
  )
  return (
    <>
      <div className="divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)">
        {COMPUTER_APPS.map(source => {
          const chats = found.filter(chat => chat.source === source)
          const imported = chats.filter(chat => chat.imported).length
          const left = chats.some(chat => !chat.imported || chat.changed)
          return (
            <ImportRow key={source} icon={<ImportedAppLogo source={source} />} title={IMPORTED_CHAT_SOURCE_NAMES[source]}
              detail={!chats.length ? 'No chats found' : imported ? `${imported.toLocaleString('en-US')} of ${plural(chats.length, 'chat')} imported` : `${plural(chats.length, 'chat')} found`}
              end={chats.length ? <>
                {imported ? <Button variant="outline" size="sm" onClick={() => onView(source)}>View</Button> : null}
                <Button variant="outline" size="sm" disabled={!left || Boolean(saving)} onClick={() => setChoosing(source)}>{left ? 'Choose chats' : 'All imported'}</Button>
              </> : null} />
          )
        })}
      </div>
      {choosing && (offered.length || saving) ? (
        <ChatPickerDialog title={`Choose ${IMPORTED_CHAT_SOURCE_NAMES[choosing]} chats`} note="Imported to this computer only." chats={offered} saving={saving}
          onClose={() => setChoosing(null)}
          onImport={ids => void importChats(ids).then(() => setChoosing(null))} />
      ) : null}
    </>
  )
}
