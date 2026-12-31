import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { APP_TEMPLATES } from '../../../../src/shared/extension-apps/app-templates'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useLiveWorkspaceId, type ExtensionView } from '../../hooks/useExtensions'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { api } from '../../services/convexClient'
import { ResourceState } from '../knowledge/ResourceViews'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { SkeletonRows } from '../ui/Skeleton'

/** Small apps people and agents make: open one, or make your own. */
export function MiniApps({ view, canAdd }: { view: ExtensionView; canAdd: boolean }) {
  const { theme } = useTheme()
  const router = useRouter()
  const workspaceId = useLiveWorkspaceId()
  const [choosing, setChoosing] = useState(false)
  const apps = useLiveResource(api.apps.appsBrowse.list, workspaceId ? { workspaceId, view } : null)
  if (apps.error || apps.data === null) return <ResourceState theme={theme} error="Could not load your mini-apps." onRetry={apps.retry} />
  if (!apps.data) return <SkeletonRows rows={4} />
  return (
    <>
      {apps.data.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {apps.data.map(app => (
            <Pressable
              key={app._id}
              accessible
              accessibilityRole="button"
              accessibilityLabel={[app.name || 'Untitled app', app.description].filter(Boolean).join(', ')}
              onPress={() => { hapticSelect(); router.push({ pathname: '/mini-app/[id]', params: { id: app._id } }) }}
              style={({ pressed }) => ({ width: '47%', flexGrow: 1, maxWidth: 260, opacity: pressed ? 0.6 : 1 })}
            >
              <View style={{ height: 108, borderRadius: 22, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
                <Image alt="" source="sf:macwindow" style={{ width: 36, height: 30 }} contentFit="contain" tintColor={theme.muted as string} />
              </View>
              <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16, lineHeight: 21, fontFamily: 'GeistMedium', paddingTop: 9, paddingHorizontal: 4 }}>{app.name || 'Untitled app'}</T>
              <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 19, paddingHorizontal: 4 }}>{app.description || (app.origin === 'agent' ? 'Made by an agent' : 'Made by hand')}</T>
            </Pressable>
          ))}
          {/* Keeps a last card without a neighbor to its half of the row. */}
          {apps.data.length % 2 ? <View style={{ width: '47%', flexGrow: 1, maxWidth: 260 }} /> : null}
        </View>
      ) : <Hint>No mini-apps yet. They’re small tools that open inside Overlay, like a checklist or a raffle. Ask an agent to make one, or start here.</Hint>}
      {canAdd ? (
        <Group label="Make one">
          <GroupRow symbol="square.on.square" title="Start from a template" onPress={() => setChoosing(true)} chevron={false} />
          <GroupRow symbol="chevron.left.forwardslash.chevron.right" title="Use my own HTML" onPress={() => router.push('/mini-app-edit')} chevron={false} />
        </Group>
      ) : null}
      <ChoiceSheet visible={choosing} title="Start from" onClose={() => setChoosing(false)}>
        <Group inset={16}>
          {APP_TEMPLATES.map(template => (
            <GroupRow key={template.id} title={template.name} detail={template.description} chevron={false} onPress={() => { setChoosing(false); router.push({ pathname: '/mini-app-edit', params: { template: template.id } }) }} />
          ))}
        </Group>
      </ChoiceSheet>
    </>
  )
}
