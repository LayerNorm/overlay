import { useEffect, useMemo } from 'react'
import { byokConnectionsToChatModels } from '../../../src/shared/ai/gateway/byok-model-conversion'
import { useLiveResource } from '../hooks/useLiveResource'
import { api } from '../services/convexClient'
import { useAppSession } from './AppSessionContext'
import { useNativeDataReady } from './ConvexAuthProvider'
import { useWorkspace } from './WorkspaceContext'

/** Adds the models of this person's connected subscriptions and API keys to every model list, live, as on the web. */
export function ProviderModelsBridge() {
  const { activeWorkspaceId } = useWorkspace()
  const { isInitialized, setConnectedModels } = useAppSession()
  const ready = useNativeDataReady()
  const connections = useLiveResource(
    api.providers.browse.connections,
    ready && isInitialized && activeWorkspaceId ? { workspaceId: activeWorkspaceId } : null,
    activeWorkspaceId,
  )
  // Null until they are known, so a chat saved with one waits for it and doesn't move to another model.
  const models = useMemo(() => connections.data ? byokConnectionsToChatModels(connections.data) : null, [connections.data])
  useEffect(() => { setConnectedModels(models) }, [models, setConnectedModels])
  return null
}
