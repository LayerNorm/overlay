import React, { useState } from 'react'
import { Alert, Linking, StyleSheet, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { EXPORT_FILE_SOURCES, IMPORTED_CHAT_SOURCE_NAMES, type ExportFileSource } from '@overlay/desktop-bridge/imported-chats'
import { EXPORT_APPS, plural, requestedText } from '../../../../src/shared/chat-import/apps'
import { useChatImport } from '../../hooks/useChatImport'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { api, mutateConvex } from '../../services/convexClient'
import { PillButton } from '../creatures/PillButton'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { ProgressLine } from '../ui/ProgressLine'
import { confirmRemoval, Hero, SettingsPage } from '../ui/SettingsPage'
import ChatExportReader from './ChatExportReader.dom'
import { ChatPickerSheet } from './ChatPickerSheet'
import { ImportedAppLogo } from './ImportedAppLogo'

/** `/import-chats`: the other AI apps chats can come from. `?from=chatgpt` is one of them. */
export function ImportChatsScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>()
  const source = EXPORT_FILE_SOURCES.find(name => name === from)
  return source ? <ImportApp key={source} source={source} /> : <ImportApps />
}

function useImports() {
  const workspaceId = useLiveWorkspaceId()
  const overview = useLiveResource(api.chat.importedChats.overview, workspaceId ? { workspaceId } : null).data
  const [now] = useState(() => Date.now())
  const requested = (source: ExportFileSource) => overview?.requests.find(entry => entry.source === source)
  return {
    workspaceId, requested, all: overview?.sources.reduce((sum, entry) => sum + entry.chats, 0) ?? 0,
    chats: (source: ExportFileSource) => overview?.sources.find(entry => entry.source === source)?.chats ?? 0,
    waiting: (source: ExportFileSource) => {
      const request = requested(source), { wait } = EXPORT_APPS[source]
      return request ? `${requestedText(request.requestedAt, now)} ${wait}.` : wait
    },
  }
}

function ImportApps() {
  const router = useRouter()
  const { all, chats, waiting } = useImports()
  return (
    <SettingsPage title="Bring in chats">
      <Hero symbol="square.and.arrow.down" title="Chats from other AI apps" detail="Only you can see them." />
      <Group hint="Ask that app for an export of your data. It sends you a file. Choose it here.">
        {EXPORT_FILE_SOURCES.map(source => {
          const count = chats(source)
          return (
            <GroupRow key={source} picture={<ImportedAppLogo source={source} />} title={IMPORTED_CHAT_SOURCE_NAMES[source]}
              detail={count ? `${plural(count, 'chat')} added` : waiting(source)}
              onPress={() => router.push({ pathname: '/import-chats', params: { from: source } })} />
          )
        })}
      </Group>
      {all ? <Group><GroupRow symbol="bubble.left.and.bubble.right" title="Imported chats" value={all.toLocaleString('en-US')} onPress={() => router.push('/imported')} /></Group> : null}
    </SettingsPage>
  )
}

function ImportApp({ source }: { source: ExportFileSource }) {
  const router = useRouter()
  const { theme } = useTheme()
  const { workspaceId, requested, chats, waiting } = useImports()
  const { reading, picking, saving, problem, add, cancel, reader } = useChatImport(workspaceId)
  const name = IMPORTED_CHAT_SOURCE_NAMES[source], app = EXPORT_APPS[source], count = chats(source)
  const busy = reading !== null || saving !== null

  const openApp = () => {
    // Saving the reminder shouldn't get in the way of opening the page.
    if (workspaceId) void mutateConvex(api.chat.importedChats.requestExport, { workspaceId, source }).catch(() => undefined)
    void Linking.openURL(app.url).catch(() => Alert.alert(`Could not open ${name}`, 'Try again in a moment.'))
  }
  const stopWaiting = () => {
    if (workspaceId) void mutateConvex(api.chat.importedChats.dismissExports, { workspaceId, source }).catch((reason: unknown) => Alert.alert('Not changed', errorText(reason, 'Check your connection and try again.')))
  }
  const removeAll = () => confirmRemoval({
    title: `Remove your ${name} chats?`, detail: `Overlay’s copies are deleted. The originals stay in ${name}, and threads you continued stay too.`, action: 'Remove', failed: 'Not removed',
    run: async () => { if (workspaceId) await mutateConvex(api.chat.importedChats.removeAll, { workspaceId, source }) },
  })

  return (
    <SettingsPage title="">
      <Hero picture={<ImportedAppLogo source={source} size={40} />} title={name} detail={count ? `${plural(count, 'chat')} added` : waiting(source)} />
      <Group>
        {app.steps.map((step, index) => (
          <View key={step} accessible style={{ flexDirection: 'row', gap: 14, paddingHorizontal: 16, paddingVertical: 12 }}>
            <T style={{ width: 20, textAlign: 'center', color: theme.muted, fontSize: 16, lineHeight: 23, fontFamily: 'GeistMedium' }}>{String(index + 1)}</T>
            <T style={{ flex: 1, color: theme.foreground, fontSize: 16, lineHeight: 23 }}>{step}</T>
          </View>
        ))}
      </Group>
      <View style={{ gap: 10 }}>
        <View>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <PillButton label={reading === null ? 'Choose the export file' : 'Reading your file'} disabled={!workspaceId || busy} onPress={() => undefined} />
          </View>
          {/* The file button itself: it covers the one above, which only gives it its look. */}
          <View pointerEvents={busy ? 'none' : 'auto'} style={StyleSheet.absoluteFill}>
            <ChatExportReader {...reader} label="Choose the export file" disabled={!workspaceId || busy}
              dom={{ scrollEnabled: false, style: { flex: 1, backgroundColor: 'transparent' }, containerStyle: { backgroundColor: 'transparent' } }} />
          </View>
        </View>
        {reading === null ? null : <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}><ProgressLine label="Reading your file" done={reading} total={1} /></View>}
        {problem ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 4 }}>{problem}</T> : null}
        <PillButton label={app.open} variant="secondary" onPress={openApp} />
      </View>
      <Group inset={16}>
        {count ? <GroupRow title={`See your ${name} chats`} onPress={() => router.push({ pathname: '/imported', params: { from: source } })} /> : null}
        {count === 0 && requested(source) ? <GroupRow title="Stop waiting for it" chevron={false} onPress={stopWaiting} /> : null}
        {count ? <GroupRow title="Remove these chats" destructive disabled={busy} onPress={removeAll} /> : null}
      </Group>
      <ChatPickerSheet picking={picking} saving={saving} onAdd={add} onClose={cancel} />
    </SettingsPage>
  )
}
