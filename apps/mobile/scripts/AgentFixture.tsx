import React, { useState } from 'react'
import { View } from 'react-native'
import { BatteryFull, Signal, Wifi } from 'lucide-react-native'
import { getTheme } from '../constants/theme'
import { T } from '../components/shell/primitives'
import {
  AgentThreadView,
  type AgentActions,
} from '../components/agents/AgentThreadViews'
import type { AgentRecord } from '../services/agentThreadService'
import { encodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { RoomMessageRecord } from '../lib/roomMessages'

export const agentFixtureRecord = {
  id: 'overlay',
  name: 'Overlay',
  isDefault: true,
  description:
    'Keeps work moving, connects the dots, and brings you in when it matters.',
  instructions: 'Help keep work moving.',
  modelId: 'Auto',
  allowedToolIds: Array(8).fill('tool'),
  visibility: 'workspace',
  canEdit: true,
} as AgentRecord

export function AgentFixture({
  initialScreen = 'agent-stream',
  dark = false,
  error = false,
  onAction = () => {},
}: {
  initialScreen?: string
  dark?: boolean
  animate?: boolean
  error?: boolean
  onAction?: (action: string) => void
}) {
  const theme = getTheme(dark)
  const [screen, setScreen] = useState(initialScreen)
  const [stopped, setStopped] = useState(false)
  const [extra, setExtra] = useState<RoomMessageRecord[]>([])
  const run = async (action: string) => {
    if (error) throw new Error('Unable to save. Please try again.')
    onAction(action)
  }
  const actions: AgentActions = {
    approval: async (_, approved) => run(approved ? 'approved' : 'denied'),
    answer: async (_, text) => run('answered:' + text),
  }
  const approval = initialScreen === 'agent-approval'
  const messages: RoomMessageRecord[] = [
    {
      id: 'human',
      authorKind: 'human',
      content: 'Review our subscription pricing and recommend what to change.',
      createdAt: 1794342000000,
    },
    {
      id: 'reply',
      authorKind: 'agent',
      content: '',
      createdAt: 1794342120000,
      status: stopped || approval ? 'completed' : 'generating',
      parts: [
        {
          type: 'text',
          text: 'I compared our plans with the market and reviewed the last 30 days of feedback.\n\n',
        },
        {
          type: 'tool-invocation',
          data: {},
          ...{
            toolInvocation: {
              toolCallId: 'sources',
              toolName: 'Reviewed 4 sources',
              state: 'result',
              toolInput: {},
              toolOutput: 'Pricing, usage, feedback and competitors',
            },
          },
        },
        {
          type: 'tool-invocation',
          ...{
            toolInvocation: {
              toolCallId: 'pricing',
              toolName: 'Read pricing notes',
              state: 'result',
              toolInput: {},
              toolOutput: 'Current plan structure reviewed.',
            },
          },
        },
        ...(approval
          ? [
              {
                type: 'data-native-agent-approval',
                data: {
                  runId: 'run',
                  conversationId: 'pricing',
                  userId: 'viewer',
                  token: 'fixture-approval',
                  requestedAt: 1,
                  requests: [
                    {
                      approvalId: 'approval',
                      toolCallId: 'draft',
                      toolName: 'Approve pricing update',
                      input: {
                        action:
                          'Update the draft pricing page. Nothing will be published.',
                      },
                    },
                  ],
                },
              },
              {
                type: 'data-native-agent-input',
                data: {
                  runId: 'run',
                  conversationId: 'pricing',
                  userId: 'viewer',
                  token: 'fixture-input',
                  requestedAt: 2,
                  question: encodeRunQuestions([
                    {
                      prompt:
                        'Should existing customers keep their current pricing?',
                      choices: [
                        { label: 'Keep current pricing' },
                        { label: 'Review options' },
                      ],
                    },
                  ]),
                },
              },
            ]
          : [
              {
                type: 'text',
                text: '**Keep the entry plan simple.** Most customers need a clear starting point, not more tiers.\n\nI recommend keeping the current price and moving the usage details into a short comparison.\n\n',
              },
            ]),
      ],
    },
    ...extra,
  ]
  return (
    <View style={{ flex: 1, height: '100%', backgroundColor: theme.surface }}>
      <View
        style={{
          height: 40,
          paddingHorizontal: 26,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <T style={{ color: theme.foreground, fontWeight: '600', fontSize: 13 }}>
          9:41
        </T>
        <View style={{ flexDirection: 'row', gap: 5 }}>
          <Signal color={theme.foreground} size={13} />
          <Wifi color={theme.foreground} size={13} />
          <BatteryFull color={theme.foreground} size={17} />
        </View>
      </View>
      <>
        <AgentThreadView
          theme={theme}
          dark={dark}
          agent={agentFixtureRecord}
          userId="viewer"
          messages={messages}
          actions={actions}
          onStop={async () => {
            await run('stop')
            setStopped(true)
          }}
          onSend={async ({ content }, nonce) => {
            await run('send:' + content)
            setExtra((old) => [
              ...old,
              {
                id: nonce,
                authorKind: 'human',
                content,
                createdAt: 1794342220000,
              },
            ])
          }}
        />
      </>
      <View
        style={{
          height: 28,
          alignItems: 'center',
          justifyContent: 'flex-end',
          paddingBottom: 7,
        }}
      >
        <View
          style={{
            width: 134,
            height: 5,
            borderRadius: 4,
            backgroundColor: theme.foreground,
          }}
        />
      </View>
    </View>
  )
}
