import React from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { api } from '../../services/convexClient'
import { CardButton } from '../chat/cards'
import { NoticeBar } from './ComputerThreadScreen'

/** Under a cloud thread that now runs on a computer: where it went, and the way there. */
export function MovedToComputerBar({ workspaceId, moved }: {
  workspaceId: string
  moved: { computerName: string | null; localThreadId: string | null; conversationId: string | null }
}) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const copy = useLiveResource(api.agents.localThreadCopies.forThread, moved.localThreadId ? { workspaceId, localThreadId: moved.localThreadId } : null)
  const open = moved.conversationId ? () => router.replace({ pathname: '/dm/[id]', params: { id: moved.conversationId! } })
    : copy.data ? () => router.replace({ pathname: '/computer-thread/[id]', params: { id: copy.data!.copyId } }) : null
  return (
    <NoticeBar title={moved.conversationId ? 'This thread moved to a newer one' : `This thread moved to ${moved.computerName ?? 'your computer'}`}
      note={open ? 'Continue it there' : 'Open Overlay on that computer to continue it'}>
      {open ? <View style={{ flex: 1 }}><CardButton primary label="Open it" onPress={open} dark={isDark} theme={theme} /></View> : null}
    </NoticeBar>
  )
}
