import React, { useMemo, useState } from 'react'
import { ScrollView, TextInput, View, useWindowDimensions } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import type { WorkspaceAgentCreatureShape } from '@overlay/workspace-contracts'
import { useTheme } from '../hooks/useTheme'
import { useAppSession } from '../contexts/AppSessionContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useMode } from '../contexts/ModeContext'
import { LookPicker } from '../components/agents/LookPicker'
import { PillButton } from '../components/creatures/PillButton'
import { AgentAvatar } from '../components/shell/AgentAvatar'
import { T } from '../components/shell/primitives'
import { Group } from '../components/ui/Grouped'
import { CREATURE_COLORS } from '../lib/agentCreature'
import { DEFAULT_AGENT_TOOL_GROUP_IDS } from '../lib/agentToolGroups'
import { agentSaveErrorMessage, buildWorkspaceAgentInput } from '../lib/agentEditorInput'
import { defaultAgentModelId } from '../lib/agentModelChoice'
import { SUGGESTED_AGENTS } from '../lib/suggestedAgents'
import { createAgent } from '../services/agentsService'
import { openAgentThread } from '../services/shellService'

type NewAgent = { name: string; description: string; instructions: string; color: string; shape: WorkspaceAgentCreatureShape }

/**
 * A new agent: pick a ready-made one, or make your own with a name, a job and a look. Either way you land in its
 * chat. Model and tools start from the defaults and are changed later on the agent's page.
 */
export default function CreateAgentSheet(): React.ReactElement {
  const router = useRouter()
  const { theme, isDark } = useTheme()
  const { width, height } = useWindowDimensions()
  // Fills the sheet so both buttons sit at the bottom, on any phone.
  const pageHeight = Math.min(560, Math.max(320, height - 380))
  const { chatModels, uiSettings } = useAppSession()
  const { activeWorkspaceId } = useWorkspace()
  // New agents belong to the mode they are made in: only you in Personal.
  const { mode } = useMode()
  const [own, setOwn] = useState(false)
  const [page, setPage] = useState(0)
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState('')
  const [shape, setShape] = useState<WorkspaceAgentCreatureShape>('blob')
  const [color, setColor] = useState<string>(CREATURE_COLORS[6])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const modelId = useMemo(() => defaultAgentModelId(chatModels, uiSettings.defaultActModelId), [chatModels, uiSettings.defaultActModelId])

  const create = async (agent: NewAgent) => {
    if (!activeWorkspaceId || busy) return
    if (!modelId) { setError('Models are still loading. Try again in a moment.'); return }
    setBusy(true)
    setError(null)
    try {
      const made = await createAgent(activeWorkspaceId, buildWorkspaceAgentInput({
        name: agent.name,
        description: agent.description,
        instructions: agent.instructions,
        modelId,
        avatarColor: agent.color,
        avatarShape: agent.shape,
        enabledToolGroups: new Set(DEFAULT_AGENT_TOOL_GROUP_IDS),
        visibility: mode === 'personal' ? 'creator' : 'workspace',
      }))
      const thread = await openAgentThread(activeWorkspaceId, made.id)
      router.dismiss()
      if (thread) router.push(`/dm/${thread.conversationId}` as never)
    } catch (reason) {
      setError(agentSaveErrorMessage(reason, 'Could not create this agent.'))
    } finally {
      setBusy(false)
    }
  }
  const createOwn = () => void create({
    name: name.trim(),
    description: purpose.trim(),
    instructions: purpose.trim() ? `You are ${name.trim()}. Help with: ${purpose.trim()}` : 'You are a helpful assistant.',
    color,
    shape,
  })
  const alert = error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 15, lineHeight: 21, textAlign: 'center', paddingHorizontal: 24 }}>{error}</T> : null

  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon={own ? 'chevron.left' : 'xmark'} accessibilityLabel={own ? 'Back' : 'Close'} onPress={() => { setError(null); if (own) setOwn(false); else router.dismiss() }} />
      </Stack.Toolbar>
      {own ? (
        <ScrollView
          key="own"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          style={{ backgroundColor: theme.background }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 14 }}
        >
          <View style={{ alignItems: 'center', paddingTop: 4 }}>
            <AgentAvatar agent={{ name: name || 'New agent', avatarShape: shape, avatarColor: color }} dark={isDark} foreground={theme.foreground} size={132} working />
          </View>
          <View style={{ gap: 2, paddingBottom: 8 }}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Name your agent"
              placeholderTextColor={theme.mutedLight}
              accessibilityLabel="Agent name"
              textContentType="none"
              autoComplete="off"
              returnKeyType="done"
              maxLength={60}
              style={{ textAlign: 'center', paddingVertical: 6, fontFamily: 'GeistSemibold', fontSize: 26, letterSpacing: -0.6, color: theme.foreground }}
            />
            <TextInput
              value={purpose}
              onChangeText={setPurpose}
              placeholder="What is it for?"
              placeholderTextColor={theme.mutedLight}
              accessibilityLabel="What is it for?"
              textContentType="none"
              autoComplete="off"
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              maxLength={500}
              style={{ textAlign: 'center', paddingHorizontal: 20, paddingVertical: 6, fontFamily: 'Geist', fontSize: 17, lineHeight: 24, color: theme.foreground }}
            />
          </View>
          <Group><LookPicker shape={shape} color={color} onShape={setShape} onColor={setColor} /></Group>
          {alert}
          <PillButton label="Create" busy={busy} disabled={!name.trim()} onPress={createOwn} />
        </ScrollView>
      ) : (
        <ScrollView key="ready" contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ paddingBottom: 24 }}>
          <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 26, lineHeight: 32, fontFamily: 'GeistSemibold', letterSpacing: -0.6, textAlign: 'center' }}>Meet your new agent</T>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            onScroll={(event) => setPage(Math.max(0, Math.min(SUGGESTED_AGENTS.length - 1, Math.round(event.nativeEvent.contentOffset.x / width))))}
            scrollEventThrottle={32}
          >
            {SUGGESTED_AGENTS.map((agent) => (
              <View key={agent.name} accessible accessibilityLabel={`${agent.name}. ${agent.role}`} style={{ width, height: pageHeight, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48 }}>
                <AgentAvatar agent={{ name: agent.name, avatarShape: agent.shape, avatarColor: agent.color }} dark={isDark} foreground={theme.foreground} size={150} working />
                <T style={{ marginTop: 34, color: theme.foreground, fontSize: 24, lineHeight: 30, fontFamily: 'GeistSemibold', letterSpacing: -0.5 }}>{agent.name}</T>
                <T style={{ marginTop: 8, color: theme.muted, fontSize: 17, lineHeight: 25, textAlign: 'center', maxWidth: 280 }}>{agent.role}</T>
              </View>
            ))}
          </ScrollView>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, paddingBottom: 26 }}>
            {SUGGESTED_AGENTS.map((agent, index) => (
              <View key={agent.name} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: index === page ? theme.foreground : theme.border }} />
            ))}
          </View>
          <View style={{ paddingHorizontal: 24, gap: 6 }}>
            {alert}
            <PillButton label="Start chat" busy={busy} onPress={() => void create(SUGGESTED_AGENTS[page]!)} />
            <PillButton label="Make my own" variant="plain" disabled={busy} onPress={() => { setError(null); setOwn(true) }} />
          </View>
        </ScrollView>
      )}
    </>
  )
}
