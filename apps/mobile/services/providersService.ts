import * as Crypto from 'expo-crypto'
import { getByokPreset } from '@overlay/llm-gateway/presets'
import type { ByokConnectionRow } from '../../../src/shared/ai/gateway/byok-model-conversion'
import { settingsAfterDisconnect, settingsAfterModelToggle } from '../../../src/shared/ai/gateway/connection-models'
import { byokModelId } from '../../../src/shared/ai/gateway/byok-model-conversion'
import { appJson, getRequestWorkspaceId } from './appApi'
import { subscriptionRequest } from './settingsNativeService'
import { getUiSettings, updateUiSettings } from './settingsService'

/** Subscriptions and API keys (`/api/v1/providers/connections*`), with the same steps as the web's Providers settings. */

export type ProviderConnection = ByokConnectionRow
export type ProviderScope = 'personal' | 'workspace'

const PATH = '/api/v1/providers/connections'

type TestResult = { ok: boolean; models?: { id: string; name?: string }[]; error?: string }

/** Tests a saved connection, or a key that isn't saved yet. */
export const testProviderConnection = (input: { connectionId?: string; providerId?: string; endpoint?: string; apiKey?: string }) =>
  appJson<TestResult>(`${PATH}/test`, { method: 'POST', json: input, timeoutMs: 25_000 })

const update = (connectionId: string, patch: Record<string, unknown>) =>
  appJson<{ success: boolean }>(PATH, { method: 'PATCH', json: { connectionId, ...patch } })

const found = (models: NonNullable<TestResult['models']>) => {
  const now = Date.now()
  return { status: 'active', lastTestedAt: now, discoveredModelsJson: JSON.stringify({ data: models }), discoveredAt: now }
}

export const providerLabel = (providerId: string) => getByokPreset(providerId)?.label

/** Checks a key and saves it with all the models it can use. `unchecked` saves it even if the check fails. */
export async function addProviderKey(input: { providerId: string; displayName: string; apiKey?: string; endpoint?: string; scope: ProviderScope; unchecked?: boolean }): Promise<void> {
  const { unchecked = false, scope, displayName, ...target } = input
  const test = unchecked ? null : await testProviderConnection(target)
  if (test && !test.ok) throw new Error(test.error ?? 'Could not check this key.')
  const models = test?.models ?? []
  const { id } = await appJson<{ id: string }>(PATH, {
    method: 'POST',
    json: { ...target, displayName, scope, enabledModelIds: models.map((model) => model.id) },
    // The server rejects a new connection without an Idempotency-Key (428).
    headers: { 'Idempotency-Key': Crypto.randomUUID() },
  })
  if (test) await update(id, found(models))
}

export const renameProviderConnection = (connectionId: string, displayName: string) => update(connectionId, { displayName })

/** Looks up the connection's models again, and whether it still works. */
export async function refreshProviderConnection(connection: ProviderConnection): Promise<void> {
  if (connection.authKind === 'subscription') {
    const workspaceId = getRequestWorkspaceId()
    if (!workspaceId) throw new Error('Choose a workspace first.')
    await subscriptionRequest(workspaceId, { connectionId: connection._id, action: 'refresh' })
    return
  }
  const test = await testProviderConnection({ connectionId: connection._id })
  if (!test.ok) {
    await update(connection._id, { status: 'error', lastError: test.error ?? 'Could not check this key.', lastTestedAt: Date.now() })
    throw new Error(test.error ?? 'Could not check this key.')
  }
  await update(connection._id, found(test.models ?? []))
}

export async function replaceProviderKey(connection: ProviderConnection, apiKey: string): Promise<void> {
  await update(connection._id, { apiKey })
  await refreshProviderConnection(connection)
}

/** Shows or hides one of the connection's models in lists. */
export async function setProviderModel(connection: ProviderConnection, rawModelId: string, on: boolean): Promise<void> {
  const ids = connection.enabledModelIds.filter((id) => id !== rawModelId)
  await update(connection._id, { enabledModelIds: on ? [...ids, rawModelId] : ids })
  await updateUiSettings(settingsAfterModelToggle(await getUiSettings(), byokModelId(connection._id, rawModelId), on))
}

export async function disconnectProvider(connection: ProviderConnection): Promise<void> {
  await appJson<{ success: boolean }>(PATH, { method: 'DELETE', query: { connectionId: connection._id } })
  await updateUiSettings(settingsAfterDisconnect(await getUiSettings(), connection))
}
