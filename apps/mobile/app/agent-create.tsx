import React, { useMemo, useState } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import type { ChatModel } from '@overlay/app-core'
import type { ReasoningLevel } from '@overlay/chat-core'
import type { WorkspaceAgentCreatureShape } from '@overlay/workspace-contracts'
import { useTheme } from '../hooks/useTheme'
import { useAppSession } from '../contexts/AppSessionContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useMode } from '../contexts/ModeContext'
import { LiveCreature, LookPicker } from '../components/agents/LookPicker'
import { AgentAvatar } from '../components/shell/AgentAvatar'
import { T } from '../components/shell/primitives'
import { ModelPicker } from '../components/chat/ModelPicker'
import { ThinkingChoice } from '../components/chat/ThinkingChoice'
import { Fold } from '../components/motion/Fold'
import { ChoiceSheet } from '../components/ui/ChoiceSheet'
import { Group, GroupRow } from '../components/ui/Grouped'
import { NativePageSheet } from '../components/ui/NativePageSheet'
import { useAuth } from '../contexts/AuthContext'
import { useFavoriteModels } from '../hooks/useFavoriteModels'
import { Chip, Chips } from '../components/work/WorkParts'
import { CREATURE_COLORS } from '../lib/agentCreature'
import { AGENT_TOOL_GROUPS, DEFAULT_AGENT_TOOL_GROUP_IDS } from '../lib/agentToolGroups'
import { agentSaveErrorMessage, buildWorkspaceAgentInput } from '../lib/agentEditorInput'
import { defaultAgentModelId } from '../lib/agentModelChoice'
import { modelsForAgentVisibility } from '../../../src/shared/ai/gateway/byok-model-conversion'
import { hapticNotify, hapticSelect } from '../lib/haptics'
import { SUGGESTED_AGENTS } from '../lib/suggestedAgents'
import { createAgent } from '../services/agentsService'
import { openAgentThread } from '../services/shellService'

/** Its own cloud computer is set up on its page, once it exists. */
const TOOL_GROUPS = AGENT_TOOL_GROUPS.filter((group) => group.id !== 'computer')

/**
 * A new agent: a name, a job and a look, or a ready-made one that fills them in. You land in its chat. Model, thinking
 * and tools start from the defaults, under More options.
 */
export default function CreateAgentSheet(): React.ReactElement {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  const { chatModels, uiSettings } = useAppSession()
  const { user } = useAuth()
  const { favoriteIds, toggleFavorite } = useFavoriteModels(user?.id)
  const { activeWorkspaceId } = useWorkspace()
  // New agents belong to the mode they are made in: only you in Personal.
  const { mode } = useMode()
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState('')
  const [shape, setShape] = useState<WorkspaceAgentCreatureShape>('blob')
  const [color, setColor] = useState<string>(CREATURE_COLORS[6])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const visibility = mode === 'personal' ? 'creator' : 'workspace'
  const models = useMemo(() => modelsForAgentVisibility<ChatModel>(chatModels, visibility), [chatModels, visibility])
  const autoModelId = useMemo(() => defaultAgentModelId(models, uiSettings.defaultActModelId), [models, uiSettings.defaultActModelId])
  const [options, setOptions] = useState(false)
  const [pickedModelId, setPickedModelId] = useState<string | null>(null)
  const [reasoning, setReasoning] = useState<ReasoningLevel>()
  const [groups, setGroups] = useState<ReadonlySet<string>>(() => new Set(DEFAULT_AGENT_TOOL_GROUP_IDS))
  const [picking, setPicking] = useState<'model' | 'tools' | null>(null)
  const modelId = pickedModelId ?? autoModelId
  const model = models.find((item) => item.id === modelId)
  const chooseModel = (id: string | null) => { setPickedModelId(id); setReasoning(undefined); setPicking(null) }
  const toggleGroup = (id: string, on: boolean) => setGroups((current) => {
    const next = new Set(current)
    if (on) next.add(id)
    else next.delete(id)
    return next
  })
  // Still the ready-made one until its name or job is changed. Its look can be anything.
  const suggested = SUGGESTED_AGENTS.find((agent) => agent.name === name.trim() && agent.role === purpose.trim())
  const ready = Boolean(name.trim()) && !busy

  const create = async () => {
    if (!activeWorkspaceId || !ready) return
    if (!modelId) { setError('Models are still loading. Try again in a moment.'); return }
    setBusy(true)
    setError(null)
    try {
      const made = await createAgent(activeWorkspaceId, buildWorkspaceAgentInput({
        name: name.trim(),
        description: suggested?.description ?? purpose.trim(),
        instructions: suggested?.instructions ?? (purpose.trim() ? `You are ${name.trim()}. Help with: ${purpose.trim()}` : 'You are a helpful assistant.'),
        modelId,
        avatarColor: color,
        avatarShape: shape,
        reasoning,
        enabledToolGroups: groups,
        visibility,
      }))
      const thread = await openAgentThread(activeWorkspaceId, made.id)
      hapticNotify()
      router.dismiss()
      if (thread) router.push(`/dm/${thread.conversationId}` as never)
    } catch (reason) {
      setError(agentSaveErrorMessage(reason, 'Could not create this agent.'))
    } finally {
      setBusy(false)
    }
  }
  const field = {
    borderRadius: 24, borderCurve: 'continuous', minHeight: 52, paddingHorizontal: 18, paddingTop: 15, paddingBottom: 15,
    textAlign: 'center', backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontFamily: 'Geist', fontSize: 17,
  } as const

  return (
    <>
      <Stack.Screen options={{ title: 'New agent' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.dismiss()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="prominent" tintColor={theme.foreground as string} accessibilityLabel="Create agent" disabled={!ready} onPress={() => void create()} />
      </Stack.Toolbar>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        scrollToOverflowEnabled
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 12 }}
      >
        <View style={{ alignItems: 'center', paddingBottom: 6 }}>
          <LiveCreature agent={{ name: name || 'New agent', avatarShape: shape, avatarColor: color }} size={112} />
        </View>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Name"
          placeholderTextColor={theme.muted}
          accessibilityLabel="Agent name"
          textContentType="none"
          autoComplete="off"
          returnKeyType="done"
          maxLength={60}
          style={field}
        />
        <TextInput
          value={purpose}
          onChangeText={setPurpose}
          placeholder="What is it for?"
          placeholderTextColor={theme.muted}
          accessibilityLabel="What is it for?"
          textContentType="none"
          autoComplete="off"
          multiline
          scrollEnabled={false}
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          maxLength={500}
          style={field}
        />
        {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, textAlign: 'center', paddingHorizontal: 24 }}>{error}</T> : null}
        <Group><LookPicker shape={shape} color={color} onShape={setShape} onColor={setColor} /></Group>
        <View style={{ paddingTop: 8 }}>
          <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, fontFamily: 'GeistMedium', paddingHorizontal: 6, paddingBottom: 8 }}>Or start with</T>
          <Chips>
            {SUGGESTED_AGENTS.map((agent) => (
              <Chip
                key={agent.name}
                label={`${agent.name}, ${agent.description.toLowerCase()}`}
                picture={<AgentAvatar agent={{ name: agent.name, avatarShape: agent.shape, avatarColor: agent.color }} dark={isDark} foreground={theme.foreground} size={28} />}
                chosen={agent === suggested}
                onPress={() => { setError(null); setName(agent.name); setPurpose(agent.role); setShape(agent.shape); setColor(agent.color) }}
              />
            ))}
          </Chips>
        </View>
        <View style={{ paddingTop: 8 }}>
          <Group>
            <GroupRow symbol="slider.horizontal.3" title="More options" value={options ? 'Done' : undefined} chevron={false} onPress={() => { hapticSelect(); setOptions(!options) }} />
          </Group>
          <Fold open={options}>
            <View style={{ paddingTop: 12 }}>
              <Group>
                <GroupRow symbol="cpu" title="Model" value={pickedModelId ? model?.name : 'Auto'} onPress={() => setPicking('model')} />
                <ThinkingChoice model={model} value={reasoning} onChange={setReasoning} />
                <GroupRow symbol="square.grid.2x2" title="Apps and tools" value={`${TOOL_GROUPS.filter((group) => groups.has(group.id)).length} on`} onPress={() => setPicking('tools')} />
              </Group>
            </View>
          </Fold>
        </View>
      </ScrollView>
      <NativePageSheet title="Model" visible={picking === 'model'} onClose={() => setPicking(null)}>
        <ModelPicker fill textOnly theme={theme} models={models} selectedId={modelId} favoriteIds={favoriteIds} onFavorite={toggleFavorite}
          autoSelected={!pickedModelId} onAuto={() => chooseModel(null)} onSelect={(_mode, id) => chooseModel(id)} />
      </NativePageSheet>
      <ChoiceSheet visible={picking === 'tools'} title="Apps and tools" hint="What this agent can use. You can change it later." onClose={() => setPicking(null)}>
        <Group inset={16}>
          {TOOL_GROUPS.map((group) => <GroupRow key={group.id} title={group.label} detail={group.description} on={groups.has(group.id)} onToggle={(on) => toggleGroup(group.id, on)} />)}
        </Group>
      </ChoiceSheet>
    </>
  )
}
