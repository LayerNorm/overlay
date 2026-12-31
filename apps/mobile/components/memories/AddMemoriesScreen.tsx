import React, { useState } from 'react'
import { Alert, Linking, TextInput, View } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { MEMORY_APPS, memoryImportStatus, type MemoryApp } from '../../../../src/shared/knowledge/memory-list'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { api } from '../../services/convexClient'
import { addMemories, copyMemoryPrompt, dismissImport, readMemoryFile, undoImport } from '../../services/memoryService'
import { useOpenPlans } from '../billing/AppStorePlans'
import { PillButton } from '../creatures/PillButton'
import { showToast } from '../motion/Toast'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { T } from '../shell/primitives'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { Hero, PageLoading, SettingsPage } from '../ui/SettingsPage'
import { announceImport } from './MemoriesScreen'

type Attached = { name: string; text: string }

/** `/memory-add`: something to remember, in your own words. `?from=chatgpt` brings over what another AI knows. */
export function AddMemoriesScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>()
  const router = useRouter()
  const { theme } = useTheme()
  const workspaceId = useLiveWorkspaceId()
  const bringing = Boolean(from)
  const [app, setApp] = useState<MemoryApp>(MEMORY_APPS.find(({ id }) => id === from)?.id ?? 'chatgpt')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attached[]>([])
  const [busy, setBusy] = useState<'file' | 'save' | null>(null)
  const [requestId, setRequestId] = useState<string | null>(null)
  const { name, url } = MEMORY_APPS.find(({ id }) => id === app)!
  const all = [text.trim(), ...files.map(file => file.text)].filter(Boolean).join('\n\n')

  const copy = async () => {
    await copyMemoryPrompt()
    showToast({ text: 'Prompt copied' })
  }
  const attach = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true })
      if (picked.canceled) return
      setBusy('file')
      for (const file of picked.assets) {
        const read = await readMemoryFile(file)
        setFiles(current => [...current, { name: file.name, text: read }])
      }
    } catch (reason) {
      Alert.alert('Could not read that file', errorText(reason, 'Choose another file.'))
    } finally {
      setBusy(null)
    }
  }
  const save = async () => {
    if (!workspaceId || !all) return
    setBusy('save')
    try {
      const id = await addMemories(workspaceId, all, bringing && text.trim() ? app : files.length && !text.trim() ? 'file' : undefined)
      if (bringing) setRequestId(id)
      else {
        announceImport(id)
        hapticNotify()
        router.back()
      }
    } catch (reason) {
      Alert.alert('Not saved', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(null)
    }
  }
  if (requestId && workspaceId) return <Progress workspaceId={workspaceId} requestId={requestId} onUndone={() => setRequestId(null)} />
  return (
    <SettingsPage title={bringing ? 'Bring in memories' : 'Add a memory'}>
      {bringing ? (
        <>
          <NativeSegmented value={app} options={MEMORY_APPS.map(({ id, name: label }) => ({ value: id, label }))} onChange={setApp} />
          <Group hint={`Send the prompt to ${name}, then paste its reply below.`}>
            <GroupRow symbol="doc.on.doc" title="Copy the prompt" chevron={false} onPress={() => void copy()} />
            <GroupRow symbol="arrow.up.right.square" title={`Open ${name}`} chevron={false} onPress={() => void Linking.openURL(url)} />
          </Group>
        </>
      ) : null}
      <Group>
        <TextInput
          accessibilityLabel={bringing ? `${name}’s reply` : 'Memory'}
          autoFocus={!bringing}
          multiline
          editable={busy !== 'save'}
          value={text}
          onChangeText={setText}
          placeholder={bringing ? `Paste ${name}’s reply here` : 'Something to remember, or everything at once'}
          placeholderTextColor={theme.muted}
          style={{ minHeight: 150, maxHeight: 260, paddingHorizontal: 16, paddingVertical: 14, fontFamily: 'Geist', fontSize: 17, lineHeight: 24, color: theme.foreground, textAlignVertical: 'top' }}
        />
      </Group>
      <Group>
        {files.map((file, index) => <GroupRow key={`${file.name}:${index}`} symbol="doc.text" title={file.name} value="Remove" chevron={false} onPress={() => setFiles(current => current.filter((_, at) => at !== index))} />)}
        <GroupRow symbol="paperclip" title={busy === 'file' ? 'Reading' : 'Add a file'} detail="Text, Markdown, PDF, Word or JSON" chevron={false} disabled={busy !== null} onPress={() => void attach()} />
      </Group>
      <View>
        <PillButton label={bringing ? 'Add memories' : 'Save'} disabled={!all || !workspaceId || busy !== null} busy={busy === 'save'} onPress={() => void save()} />
        <Hint>Only you can see them until you share them.</Hint>
      </View>
    </SettingsPage>
  )
}

/** What the import has found so far, and what it added in the end. */
function Progress({ workspaceId, requestId, onUndone }: { workspaceId: string; requestId: string; onUndone: () => void }) {
  const { theme } = useTheme()
  const router = useRouter()
  const openPlans = useOpenPlans()
  const { activeWorkspace } = useWorkspace()
  const [now] = useState(() => Date.now())
  const row = useLiveResource(api.knowledge.memoryImports.recent, { workspaceId }).data?.find(item => item.requestId === requestId)
  const over = row?.state === 'done' || row?.state === 'full'
  const status = row && row.state !== 'receiving' ? memoryImportStatus(row, now) : { title: 'Reading what you added', detail: 'You can leave this page. It keeps going.' }
  const act = (failed: string, run: () => Promise<unknown>, after: () => void) => void run().then(after, (reason: unknown) => Alert.alert(failed, errorText(reason, 'Check your connection and try again.')))
  return (
    <SettingsPage title="Bring in memories">
      <Hero symbol={over && row.added ? 'checkmark' : 'brain'} title={status.title} detail={status.detail ?? (row?.added ? 'Agents can use them from now on.' : undefined)} />
      {over ? (
        <View style={{ gap: 10 }}>
          {row.state === 'full' ? <PillButton label="See plans" onPress={() => openPlans(workspaceId, activeWorkspace?.name)} /> : null}
          {/* One waiting for room keeps its card on the Memories page. */}
          <PillButton label="Done" variant={row.state === 'full' ? 'secondary' : 'primary'} onPress={() => row.state === 'full' ? router.back() : act('Not finished', () => dismissImport(row.importId), router.back)} />
          {row.added ? <PillButton label="Undo" variant="plain" onPress={() => act('Not undone', () => undoImport(row.importId), onUndone)} /> : null}
        </View>
      ) : (
        <>
          <PageLoading />
          {row?.pieces && row.pieces > 1 ? <T style={{ color: theme.muted, fontSize: 15, textAlign: 'center' }}>{`Part ${Math.min(row.piecesDone + 1, row.pieces)} of ${row.pieces}`}</T> : null}
        </>
      )}
    </SettingsPage>
  )
}
