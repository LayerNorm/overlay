import React, { useState } from 'react'
import { Alert, Share, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { moveToWorkspaceConfirmation } from '../../lib/moveToWorkspace'
import { api, type Id } from '../../services/convexClient'
import { deleteMiniApp, miniAppLink } from '../../services/miniAppsService'
import { archiveScopedItem, moveToWorkspace } from '../../services/scopeService'
import { RoomConfirmDialog, type RoomConfirmation } from '../chat/RoomSheets'
import { ResourceState } from '../knowledge/ResourceViews'
import { MiniAppFrame } from './MiniAppFrame'

/** `/mini-app/:id`: one mini-app, open, with what you can do to it in the menu. */
export function MiniAppScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { theme } = useTheme()
  const router = useRouter()
  const workspaceId = useLiveWorkspaceId()
  const [leaving, setLeaving] = useState(false)
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)
  const live = useLiveResource(api.apps.appsBrowse.get, workspaceId && id && !leaving ? { workspaceId, appId: id as Id<'apps'> } : null)
  const app = live.data
  const leave = async (run: () => Promise<unknown>, failed: string) => {
    setLeaving(true)
    try {
      await run()
      router.back()
    } catch (reason) {
      setLeaving(false)
      Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))
    }
  }
  const name = app?.name || 'Mini-app'
  return (
    <>
      <Stack.Screen options={{ title: app ? name : '' }} />
      {app ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Mini-app options">
            {app.canEdit && app.archivedAt === undefined ? <Stack.Toolbar.MenuAction icon="pencil" onPress={() => router.push({ pathname: '/mini-app-edit', params: { id } })}>Edit</Stack.Toolbar.MenuAction> : null}
            {app.scope === 'workspace' ? <Stack.Toolbar.MenuAction icon="square.and.arrow.up" onPress={() => void Share.share({ url: miniAppLink(id) }).catch(() => undefined)}>Share</Stack.Toolbar.MenuAction> : null}
            {app.canEdit && app.scope !== 'workspace' ? (
              <Stack.Toolbar.MenuAction icon="building.2" onPress={() => setConfirmation(moveToWorkspaceConfirmation(name, () => void moveToWorkspace('apps', id).catch((reason: unknown) => Alert.alert('Not moved', errorText(reason, 'Check your connection and try again.')))))}>Move to workspace</Stack.Toolbar.MenuAction>
            ) : null}
            {app.canEdit && app.archivedAt === undefined ? <Stack.Toolbar.MenuAction icon="archivebox" onPress={() => void leave(() => archiveScopedItem('apps', id), 'Not archived')}>Archive</Stack.Toolbar.MenuAction> : null}
            {app.canEdit ? (
              <Stack.Toolbar.Menu inline title="">
                <Stack.Toolbar.MenuAction icon="trash" destructive onPress={() => setConfirmation({
                  title: `Delete “${name}”?`, message: 'This can’t be undone.', label: 'Delete mini-app', destructive: true,
                  run: () => void leave(() => deleteMiniApp(id), 'Not deleted'),
                })}>Delete</Stack.Toolbar.MenuAction>
              </Stack.Toolbar.Menu>
            ) : null}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        {app ? <MiniAppFrame html={app.html} /> : (
          <ResourceState theme={theme} loading={leaving || !workspaceId || live.loading} error={live.error ? 'Could not open this mini-app.' : live.data === null ? 'This mini-app is gone, or isn’t shared with you.' : undefined} onRetry={live.error ? live.retry : undefined} />
        )}
      </View>
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </>
  )
}
