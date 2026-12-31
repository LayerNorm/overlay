import React, { useState } from 'react'
import { Alert, TextInput } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { memoryDetails } from '../../../../src/shared/knowledge/memory-list'
import { useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { askToShare, forgetMemories } from '../../lib/memoryActions'
import { api } from '../../services/convexClient'
import { editMemory, type MemoryItem } from '../../services/memoryService'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { Group, GroupRow } from '../ui/Grouped'
import { PageLoading, SettingsPage } from '../ui/SettingsPage'

/** One memory: its words, where it came from and who can see it. */
export function MemoryPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const workspaceId = useLiveWorkspaceId()
  const memory = useLiveResource(api.knowledge.memoryBrowse.one, workspaceId && id ? { workspaceId, memoryId: id } : null)
  // It stays on the page while it is being forgotten.
  const [last, setLast] = useState<MemoryItem | null>(null)
  if (memory.data && memory.data !== last) setLast(memory.data)
  const shown = memory.data ?? last
  return (
    <SettingsPage title="Memory" fill={!shown}>
      {shown && workspaceId ? <Memory key={shown.memoryId} workspaceId={workspaceId} memory={shown} />
        : memory.error ? <CreatureEmpty title="Can’t show this memory" detail="Check your connection and try again." shape="cloud" color="#2563eb" action="Try again" onAction={memory.retry} />
          : memory.data === null ? <CreatureEmpty title="This memory is gone" detail="It was forgotten, or it isn’t shared with you." shape="cloud" color="#2563eb" />
            : <PageLoading />}
    </SettingsPage>
  )
}

function Memory({ workspaceId, memory }: { workspaceId: string; memory: MemoryItem }) {
  const { theme } = useTheme()
  const router = useRouter()
  const { mode } = useMode()
  const { activeWorkspace } = useWorkspace()
  const workspaceName = activeWorkspace?.name ?? 'the workspace'
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [now] = useState(() => Date.now())
  const text = draft ?? memory.content
  const changed = Boolean(text.trim()) && text.trim() !== memory.content
  const save = async () => {
    setBusy(true)
    try {
      await editMemory(workspaceId, memory.memoryId, text.trim())
      hapticNotify()
      router.back()
    } catch (reason) {
      Alert.alert('Not saved', errorText(reason, 'Check your connection and try again.'))
      setBusy(false)
    }
  }
  const forget = async () => {
    setBusy(true)
    if (await forgetMemories(workspaceId, [memory])) router.back()
    else setBusy(false)
  }
  return (
    <>
      <Group hint={memoryDetails(memory, workspaceName, now)}>
        <TextInput
          accessibilityLabel="Memory"
          multiline
          scrollEnabled={false}
          editable={memory.mine && !busy}
          defaultValue={memory.content}
          onChangeText={setDraft}
          style={{ minHeight: 96, paddingHorizontal: 16, paddingVertical: 14, fontFamily: 'Geist', fontSize: 17, lineHeight: 24, color: theme.foreground, textAlignVertical: 'top' }}
        />
      </Group>
      {changed ? <PillButton label="Save" busy={busy} onPress={() => void save()} /> : null}
      {memory.canDelete || (memory.mine && memory.isPrivate) ? (
        <Group>
          {memory.mine && memory.isPrivate && mode === 'workspace' ? <GroupRow symbol="person.2" title={`Share with ${workspaceName}`} chevron={false} disabled={busy} onPress={() => askToShare(workspaceId, workspaceName, [memory])} /> : null}
          {memory.canDelete ? <GroupRow symbol="trash" title="Forget this" destructive disabled={busy} onPress={() => void forget()} /> : null}
        </Group>
      ) : null}
    </>
  )
}
