import React from 'react'
import { ScrollView } from 'react-native'
import { Stack } from 'expo-router'
import { useTheme } from '../../hooks/useTheme'
import type { useAgentRecord } from '../../hooks/useAgentRecord'
import type { AgentRecord } from '../../services/agentThreadService'

/** What every page of one agent is given. */
export type SectionProps = {
  workspaceId: string
  agent: AgentRecord
  save: ReturnType<typeof useAgentRecord>['save']
}

/** One part of an agent, on a page of its own. */
export function Page({ title, children }: { title: string; children: React.ReactNode }) {
  const { theme } = useTheme()
  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}
      >
        {children}
      </ScrollView>
    </>
  )
}
