import React, { useMemo, useState } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import type { WorkspaceAgentCreatureShape } from '@overlay/workspace-contracts'
import { useTheme } from '../hooks/useTheme'
import { useAppSession } from '../contexts/AppSessionContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useMode } from '../contexts/ModeContext'
import { LiveCreature, LookPicker } from '../components/agents/LookPicker'
import { AgentAvatar } from '../components/shell/AgentAvatar'
import { T } from '../components/shell/primitives'
import { Group } from '../components/ui/Grouped'
import { Chip, Chips } from '../components/work/WorkParts'
import { CREATURE_COLORS } from '../lib/agentCreature'
import { DEFAULT_AGENT_TOOL_GROUP_IDS } from '../lib/agentToolGroups'
import { agentSaveErrorMessage, buildWorkspaceAgentInput } from '../lib/agentEditorInput'
import { defaultAgentModelId } from '../lib/agentModelChoice'
import { hapticNotify } from '../lib/haptics'
import { SUGGESTED_AGENTS } from '../lib/suggestedAgents'
import { createAgent } from '../services/agentsService'
import { openAgentThread } from '../services/shellService'

/**
 * A new agent: a name, a job and a look, or a ready-made one that fills them in. You land in its chat. Model and tools
 * start from the defaults and are changed later on the agent's page.
 */
export default function CreateAgentSheet(): React.ReactElement {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  const { chatModels, uiSettings } = useAppSession()
  const { activeWorkspaceId } = useWorkspace()
  // New agents belong to the mode they are made in: only you in Personal.
  const { mode } = useMode()
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState('')
  const [shape, setShape] = useState<WorkspaceAgentCreatureShape>('blob')
  const [color, setColor] = useState<string>(CREATURE_COLORS[6])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const modelId = useMemo(() => defaultAgentModelId(chatModels, uiSettings.defaultActModelId), [chatModels, uiSettings.defaultActModelId])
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
        enabledToolGroups: new Set(DEFAULT_AGENT_TOOL_GROUP_IDS),
        visibility: mode === 'personal' ? 'creator' : 'workspace',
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
      </ScrollView>
    </>
  )
}
