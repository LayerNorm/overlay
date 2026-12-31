import React from 'react'
import { ActivityIndicator, Alert, View } from 'react-native'
import { useHeaderHeight } from '@react-navigation/elements'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useAuth } from '../../contexts/AuthContext'
import { useLiveWorkspaceId } from '../../hooks/useExtensions'
import { useFavoriteModels } from '../../hooks/useFavoriteModels'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { defaultAgentModelId } from '../../lib/agentModelChoice'
import { errorText } from '../../lib/errorText'
import { updateAutomation } from '../../services/automationsService'
import { api, type Id } from '../../services/convexClient'
import { ModelPicker } from '../chat/ModelPicker'

/** `/automation-model?id=…`: the model an automation without an agent runs on. */
export function AutomationModelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { theme } = useTheme()
  const router = useRouter()
  const { user } = useAuth()
  const { chatModels, uiSettings } = useAppSession()
  const { favoriteIds, toggleFavorite } = useFavoriteModels(user?.id)
  const workspaceId = useLiveWorkspaceId()
  const automation = useLiveResource(api.automations.browse.get, workspaceId && id ? { workspaceId, automationId: id as Id<'automations'> } : null).data
  const top = useHeaderHeight()
  const auto = defaultAgentModelId(chatModels, uiSettings.defaultActModelId)
  const choose = (modelId: string) => {
    if (!automation || !modelId) return
    if (modelId === automation.modelId) { router.back(); return }
    void updateAutomation(id, { modelId }).then(() => router.back(), (reason: unknown) => Alert.alert('Not changed', errorText(reason, 'Check your connection and try again.')))
  }
  return (
    <View style={{ flex: 1, paddingTop: top + 8, paddingHorizontal: 16, backgroundColor: theme.background }}>
      {automation ? (
        <ModelPicker fill textOnly theme={theme} models={chatModels} selectedId={automation.modelId} favoriteIds={favoriteIds} onFavorite={toggleFavorite}
          autoSelected={!automation.modelId || automation.modelId === auto} onAuto={() => choose(auto)} onSelect={(_mode, modelId) => choose(modelId)} />
      ) : <ActivityIndicator style={{ marginTop: 40 }} color={theme.muted as string} />}
    </View>
  )
}
