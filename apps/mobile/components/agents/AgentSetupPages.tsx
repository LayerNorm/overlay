/** How an agent is set up: what it remembers, its daily check-in and the model it runs on. */
import React, { useState } from 'react'
import { ActivityIndicator, Alert, KeyboardAvoidingView, Pressable, View } from 'react-native'
import { useHeaderHeight } from '@react-navigation/elements'
import { Stack, useRouter } from 'expo-router'
import type { ChatModel } from '@overlay/app-core'
import { getEffectiveReasoningForModel } from '@overlay/chat-core'
import { CHECK_IN_HOURS, MAX_CHECK_IN_PROPOSALS, formatCheckInTime } from '../../../../src/shared/agents/check-in'
import { formatWorkStartAt } from '../../../../src/shared/work/dates'
import { useAuth } from '../../contexts/AuthContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useAppSession } from '../../contexts/AppSessionContext'
import { deviceTimeZone, useAgentCheckIn } from '../../hooks/useAgentCheckIn'
import { useFavoriteModels } from '../../hooks/useFavoriteModels'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { modelsForAgentVisibility } from '../../../../src/shared/ai/gateway/byok-model-conversion'
import { defaultAgentModelId } from '../../lib/agentModelChoice'
import { api, mutateConvex } from '../../services/convexClient'
import { ModelPicker } from '../chat/ModelPicker'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { T } from '../shell/primitives'
import { Page, type SectionProps } from './AgentPageFrame'

export function MemoriesPage({ workspaceId, agent }: SectionProps) {
  const { theme } = useTheme()
  const router = useRouter()
  const ready = useNativeDataReady()
  const memories = useLiveResource(api.knowledge.memoryBrowse.list, ready ? { workspaceId, ownerPrincipalId: agent.principalId } : null)
  const open = (id: string) => router.push({ pathname: '/(tabs)/files/memory/[id]', params: { id } })
  return (
    <Page title={`What ${agent.name} remembers`}>
      {memories.loading ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} /> : memories.data?.length ? (
        <Group inset={16} hint="Tap one to change or forget it.">
          {memories.data.map((memory) => (
            <Pressable key={memory.memoryId} accessibilityRole="button" accessibilityLabel={memory.fullContent}
              onPress={() => open(memory.memoryId)}
              style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 13, backgroundColor: pressed ? theme.border : 'transparent' })}>
              <T numberOfLines={4} style={{ color: theme.foreground, fontSize: 16, lineHeight: 22 }}>{memory.fullContent}</T>
            </Pressable>
          ))}
        </Group>
      ) : (
        <CreatureEmpty title={memories.error || memories.data === null ? 'Can’t show memories' : 'Nothing yet'}
          detail={memories.error || memories.data === null ? 'Check your connection and try again.' : `What ${agent.name} learns while it works shows up here.`} shape={agent.avatarShape} color={agent.avatarColor} />
      )}
    </Page>
  )
}

function timeZoneName(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'long' }).formatToParts(Date.now()).find((part) => part.type === 'timeZoneName')?.value ?? timeZone
  } catch {
    return timeZone
  }
}

export function CheckInPage({ workspaceId, agent }: SectionProps) {
  const { theme } = useTheme()
  const router = useRouter()
  const { state, loading } = useAgentCheckIn(workspaceId, agent.id)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const save = async (patch: { enabled?: boolean; hour?: number }) => {
    if (!state || busy) return
    setBusy(true)
    try {
      await mutateConvex(api.agents.checkIns.set, {
        workspaceId, agentId: agent.id,
        enabled: patch.enabled ?? state.enabled,
        hour: patch.hour ?? state.hour,
        minute: patch.hour === undefined ? state.minute : 0,
        ...(state.exists ? {} : { timeZone: deviceTimeZone() }),
      })
    } catch (reason) {
      const paid = String(reason instanceof Error ? reason.message : reason).includes('automation_paid_plan_required')
      Alert.alert('Not saved', paid ? 'Daily check-ins need a paid plan.' : 'Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const last = state?.exists && state.ownedByViewer ? state : null
  return (
    <Page title="Daily check-in">
      {loading ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} /> : !state ? (
        <CreatureEmpty title="Can’t show check-ins" detail="Automations are turned off here, or you’re offline." shape={agent.avatarShape} color={agent.avatarColor} />
      ) : (
        <>
          <Group inset={16} hint={`${agent.name} looks over its work and suggests up to ${MAX_CHECK_IN_PROPOSALS} things to do next. Suggestions show up in Work.${state.timeZone ? ` Times are in ${timeZoneName(state.timeZone)}.` : ''}`}>
            <GroupRow title="Check in every day" on={state.enabled} disabled={busy || !state.canEdit} onToggle={(enabled) => void save({ enabled })} />
            {state.enabled ? <GroupRow title="Time" value={formatCheckInTime(state.hour, state.minute)} disabled={busy} onPress={state.canEdit ? () => setChoosing(true) : undefined} /> : null}
          </Group>
          {last?.lastRunAt ? (
            <Group label="Last check-in" inset={16}>
              <GroupRow title={formatWorkStartAt(last.lastRunAt, { long: true })} detail={last.lastError ? 'It did not finish.' : undefined}
                onPress={last.conversationId ? () => router.push({ pathname: '/dm/[id]', params: { id: last.conversationId! } }) : undefined} />
            </Group>
          ) : null}
          <ChoiceSheet visible={choosing} title="Time" onClose={() => setChoosing(false)}>
            <Group inset={16}>
              {CHECK_IN_HOURS.map((hour) => (
                <GroupRow key={hour} title={formatCheckInTime(hour)} chosen={state.hour === hour && state.minute === 0} chevron={false} onPress={() => { setChoosing(false); void save({ hour }) }} />
              ))}
            </Group>
          </ChoiceSheet>
        </>
      )}
    </Page>
  )
}

type ReasoningLevel = NonNullable<ChatModel['reasoningLevels']>[number]['value']

/** How hard the model thinks, when it can be chosen. */
export function ThinkingChoice({ model, value, disabled = false, onChange }: {
  model: ChatModel | undefined
  value: ReasoningLevel | undefined
  disabled?: boolean
  onChange: (value: ReasoningLevel) => void
}) {
  const [open, setOpen] = useState(false)
  const levels = model?.reasoningLevels?.filter((level) => level.value !== 'provider-default') ?? []
  if (!model || !levels.length) return null
  const current = getEffectiveReasoningForModel(model, value) ?? 'provider-default'
  const options = [{ value: 'provider-default' as const, label: 'Normal' }, ...levels]
  return (
    <>
      <Group hint="Thinking harder takes longer and uses more.">
        <GroupRow symbol="brain" title="Thinking" value={options.find((level) => level.value === current)?.label} disabled={disabled} onPress={() => setOpen(true)} />
      </Group>
      <ChoiceSheet visible={open} title="Thinking" hint="Harder thinking helps with difficult work. It takes longer and uses more." onClose={() => setOpen(false)}>
        <Group inset={16}>
          {options.map((level) => (
            <GroupRow key={level.value} title={level.label} chosen={level.value === current} chevron={false} onPress={() => { setOpen(false); onChange(level.value) }} />
          ))}
        </Group>
      </ChoiceSheet>
    </>
  )
}

/** Every model this agent may run on, with thinking above the list. */
export function ModelPage({ agent, save }: SectionProps) {
  const { theme } = useTheme()
  const { user } = useAuth()
  const { chatModels, uiSettings } = useAppSession()
  const { favoriteIds, toggleFavorite } = useFavoriteModels(user?.id)
  // A workspace agent works for everyone, so it never runs on one person's own subscription.
  const models = modelsForAgentVisibility<ChatModel>(chatModels, agent.visibility)
  const auto = defaultAgentModelId(models, uiSettings.defaultActModelId)
  const top = useHeaderHeight()
  const choose = (modelId: string) => { if (agent.canEdit && modelId && modelId !== agent.modelId) void save({ modelId }) }
  return (
    <>
      <Stack.Screen options={{ title: 'Model' }} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, gap: 18, paddingTop: top + 8, paddingHorizontal: 16, backgroundColor: theme.background }}>
        <ThinkingChoice model={models.find((model) => model.id === agent.modelId)} value={agent.reasoning} disabled={!agent.canEdit} onChange={(reasoning) => void save({ reasoning })} />
        <ModelPicker fill textOnly theme={theme} models={models} selectedId={agent.modelId} favoriteIds={favoriteIds} onFavorite={toggleFavorite}
          autoSelected={agent.modelId === auto} onAuto={() => choose(auto)} onSelect={(_mode, modelId) => choose(modelId)} />
      </KeyboardAvoidingView>
    </>
  )
}

/** Under a thread whose agent has no model the workspace can use. */
export function NeedsModelBar({ agent, onChoose }: { agent: SectionProps['agent']; onChoose: () => void }) {
  const { theme } = useTheme()
  return (
    <View style={{ marginHorizontal: 12, marginBottom: 4, paddingLeft: 18, paddingRight: 10, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 26, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      <T style={{ flex: 1, color: theme.foreground, fontSize: 15.5, lineHeight: 21 }}>{`${agent.name} needs a model before it can work.`}</T>
      {agent.canEdit ? (
        <Pressable accessibilityRole="button" onPress={onChoose} style={({ pressed }) => ({ height: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceMuted, opacity: pressed ? 0.6 : 1 })}>
          <T style={{ color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>Choose a model</T>
        </Pressable>
      ) : null}
    </View>
  )
}
