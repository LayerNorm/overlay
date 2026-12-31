import React, { useState } from 'react'
import { View } from 'react-native'
import { BatteryFull, Signal, Wifi } from 'lucide-react-native'
import type { WorkContext, WorkEvent, WorkItem } from '@overlay/app-core'
import { rankBetween } from '../../../src/shared/work/rank'
import { getTheme } from '../constants/theme'
import { toWorkDate, type MobileWorkFilter } from '../lib/work'
import { encodeRunQuestions } from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import type { Ask } from '../components/work/NeedsYouCards'
import { T } from '../components/shell/primitives'
import { WorkDetailView } from '../components/work/WorkDetail'
import { WorkListView } from '../components/work/WorkList'

const context: WorkContext = {
  principalId: 'divyansh',
  role: 'owner',
  canCreateInWorkspace: true,
  people: [
    {
      principalId: 'overlay',
      displayName: 'Overlay',
      type: 'agent',
      userId: null,
      isDefault: true,
      agentVisibility: 'workspace',
    },
    {
      principalId: 'scout',
      displayName: 'Scout',
      type: 'agent',
      userId: null,
      avatarShape: 'cloud',
      avatarColor: '#7d9c8c',
      agentVisibility: 'workspace',
    },
    {
      principalId: 'builder',
      displayName: 'Builder',
      type: 'agent',
      userId: null,
      avatarShape: 'squircle',
      avatarColor: '#a28cbd',
      agentVisibility: 'workspace',
    },
    { principalId: 'divyansh', displayName: 'Divyansh Lalwani', type: 'human', userId: 'viewer' },
  ],
}
const base: WorkItem = {
  id: 'pricing',
  workspaceId: 'layernorm',
  scope: 'workspace',
  createdBy: 'viewer',
  title: 'Review subscription pricing',
  description: 'Compare our plans with the market and recommend a simpler structure.',
  status: 'review',
  blocked: false,
  priority: 2,
  rank: 'A',
  assigneePrincipalId: 'overlay',
  reviewerUserId: null,
  startDate: '2026-10-16',
  dueDate: toWorkDate(new Date()),
  parentId: null,
  blockedBy: [],
  doneWhen: [],
  context: [],
  archivedAt: null,
  archivedFromScope: null,
  createdAt: Date.now() - 3600000,
  updatedAt: Date.now() - 480000,
  startAt: null,
  threadId: null,
  startOnEmail: null,
  proposal: null,
}
const fixtures: WorkItem[] = [
  base,
  {
    ...base,
    id: 'launch',
    title: 'Confirm research scope',
    status: 'review',
    assigneePrincipalId: 'scout',
    blocked: true,
    rank: 'B',
    dueDate: null,
  },
  {
    ...base,
    id: 'onboarding',
    title: 'Test the onboarding flow',
    assigneePrincipalId: 'builder',
    status: 'progress',
    blocked: true,
    blockedBy: ['pricing'],
    rank: 'C',
  },
  {
    ...base,
    id: 'mobile',
    title: 'Research customer feedback',
    status: 'progress',
    assigneePrincipalId: 'scout',
    blocked: true,
    rank: 'D',
    dueDate: null,
  },
]
const thread = { conversationId: 'pricing-thread', title: 'Pricing', agentId: null, conversationType: 'dm', scope: 'workspace' } as const
const asks: Ask[] = [
  {
    kind: 'question', id: 'ask', runId: 'ask', token: 'ask', requestedAt: Date.now() - 300000, thread,
    question: encodeRunQuestions([{ prompt: 'Which price should the page lead with?', choices: [{ label: 'Monthly' }, { label: 'Yearly', description: 'Two months free' }] }]),
  },
  {
    kind: 'approval', id: 'send', runId: 'send', token: 'send', requestedAt: Date.now() - 120000, thread,
    requests: [{ approvalId: 'send', toolCallId: 'send', toolName: 'run_command', input: { command: 'npm run build' } }],
  },
]
const events: WorkEvent[] = [
  {
    id: 'review',
    workItemId: 'pricing',
    actorPrincipalId: 'overlay',
    kind: 'status',
    data: { from: 'progress', to: 'review' },
    createdAt: Date.now() - 480000,
  },
  {
    id: 'assigned',
    workItemId: 'pricing',
    actorPrincipalId: 'divyansh',
    kind: 'assignee',
    data: { to: 'overlay' },
    createdAt: Date.now() - 3600000,
  },
]

export function WorkFixture({
  initialScreen = 'work-list',
  dark = false,
  error = false,
  onAction = () => undefined,
}: {
  initialScreen?: string
  dark?: boolean
  error?: boolean
  animate?: boolean
  onAction?: (name: string) => void
}) {
  const theme = getTheme(dark)
  const proposal = initialScreen === 'task-proposal'
  const [screen, setScreen] = useState(proposal ? 'task-detail' : initialScreen)
  const [items, setItems] = useState<WorkItem[]>(() => proposal ? [{
    ...base,
    status: 'proposed',
    proposal: { reason: 'Customers asked about annual pricing.', agentPrincipalId: 'overlay' },
  }] : fixtures)
  const [filter, setFilter] = useState<MobileWorkFilter>('needs-you')
  const [id, setId] = useState('pricing')
  const [activity, setActivity] = useState(events)
  const [failure, setFailure] = useState<string | null>(null)
  function refused() {
    if (error) {
      setFailure('Unable to save. Please try again.')
      return true
    }
    setFailure(null)
    return false
  }
  const change = (taskId: string, patch: Partial<WorkItem>) =>
    setItems((values) => values.map((task) => (task.id === taskId ? { ...task, ...patch, updatedAt: Date.now() } : task)))
  const current = items.find((item) => item.id === id) ?? items[0]
  const save = async (patch: Partial<WorkItem>) => {
    if (refused()) return false
    setItems((values) => values.map((item) => (item.id === id ? { ...item, ...patch } : item)))
    onAction('updated:' + Object.keys(patch).join(','))
    return true
  }
  return (
    <View style={{ width: 390, height: 844, backgroundColor: theme.surfaceElevated }}>
      <View
        style={{
          height: 52,
          paddingTop: 14,
          paddingHorizontal: 27,
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}
      >
        <T style={{ color: theme.foreground }}>9:41</T>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Signal size={15} color={theme.foreground} />
          <Wifi size={15} color={theme.foreground} />
          <BatteryFull size={21} color={theme.foreground} />
        </View>
      </View>
      <View style={{ flex: 1 }}>
        {screen === 'task-detail' ? (
          <WorkDetailView
            item={current}
            items={items}
            context={context}
            events={activity.filter((event) => event.workItemId === id)}
            thread={{
              visible: true,
              conversationId: 'pricing-thread',
              agentId: 'overlay',
              title: 'Review subscription pricing',
              state: 'finished',
              updatedAt: current.updatedAt,
            }}
            onThread={(threadId) => onAction('thread:' + threadId)}
            onPatch={save}
            onStatus={(status) => save({ status })}
            onComment={async (body) => {
              if (refused()) return false
              setActivity((values) => [
                ...values,
                {
                  id: String(Date.now()),
                  workItemId: id,
                  actorPrincipalId: 'divyansh',
                  kind: 'comment',
                  data: { body },
                  createdAt: Date.now(),
                },
              ])
              onAction('comment:' + body)
              return true
            }}
            userId="viewer"
            onOpen={setId}
            onBlocked={async (reason) => { onAction('blocked:' + reason); return true }}
            onSubtask={async (title) => { onAction('subtask:' + title); return true }}
            onChanges={async (comment) => { onAction('changes:' + comment); return save({ status: 'progress' }) }}
            onDismiss={(reason) => onAction('dismiss:' + reason)}
            busy={false}
            error={failure}
          />
        ) : (
          <WorkListView
            items={items}
            context={context}
            userId="viewer"
            layout="List"
            filter={filter}
            onFilter={setFilter}
            asks={asks}
            agentOf={() => ({ name: 'Overlay', isDefault: true })}
            canArchive={() => true}
            onOpenThread={() => onAction('thread')}
            onOpen={(taskId) => {
              setId(taskId)
              setScreen('task-detail')
            }}
            // New task and Schedule are native form-sheet routes in the app.
            onCreate={() => onAction('new-task')}
            canEdit={() => true}
            actions={{
              onMove: async (moved, { status, beforeId, afterId }) => {
                if (refused()) return false
                const before = items.find((task) => task.id === beforeId)
                const after = items.find((task) => task.id === afterId)
                const rank = rankBetween(after?.rank ?? null, before?.rank ?? null)
                change(moved.id, { status: status ?? moved.status, rank })
                return true
              },
              onDates: async (moved, dates) => {
                if (refused()) return false
                change(moved.id, dates)
                return true
              },
              onArchive: async (moved) => {
                setItems((values) => values.filter((task) => task.id !== moved.id))
                return true
              },
              onRestore: async (moved) => {
                setItems((values) => [...values, moved])
                return true
              },
            }}
            answers={{
              onAnswer: async (_, text) => onAction('answer:' + text),
              onDecide: async (_, approved) => onAction('decide:' + approved),
              onApproveProposal: async (moved) => change(moved.id, { status: 'todo' }),
              onChanges: async (moved) => change(moved.id, { status: 'progress' }),
            }}
            onSchedule={(item) => onAction('schedule:' + item.id)}
          />
        )}
      </View>
      <View
        style={{ height: 34, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 7 }}
      >
        <View
          style={{ width: 134, height: 5, borderRadius: 4, backgroundColor: theme.foreground }}
        />
      </View>
    </View>
  )
}
