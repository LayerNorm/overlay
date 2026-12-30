/** What an agent is doing in one thread: its plan, the files it changed and the work it handed to others. */
import React, { useState } from 'react'
import { ActivityIndicator, Alert, Linking, View } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import type { FunctionReturnType } from 'convex/server'
import { assignmentActivityStatus } from '../../../../src/shared/agents/assignment-status'
import { THREAD_ACTIVITY_LABELS } from '../../../../src/shared/agents/thread-activity'
import type { ReplyPlan } from '../../../../src/shared/agents/thread-steps'
import { formatWorkStartAt } from '../../../../src/shared/work/dates'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { useThreadSteps } from '../../hooks/useThreadSteps'
import { CREATURE_COLORS, CREATURE_SHAPES } from '../../lib/agentCreature'
import { agentSaveErrorMessage, buildWorkspaceAgentInput } from '../../lib/agentEditorInput'
import { DEFAULT_AGENT_TOOL_GROUP_IDS } from '../../lib/agentToolGroups'
import { createAgent } from '../../services/agentsService'
import type { ThreadBundle } from '../../services/agentThreadService'
import { api } from '../../services/convexClient'
import { CardButton } from '../chat/cards'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { Page, type SectionProps } from './AgentPageFrame'

type ThreadPageProps = SectionProps & { conversationId?: string }
type PullRequest = NonNullable<NonNullable<ThreadBundle>['threads'][number]['pullRequests']>[number]
type Helper = FunctionReturnType<typeof api.harness.threadSubagents.forConversation>[number]

const settled = (status: string) => status === 'done' || status === 'skipped'

/** "Done", "2 of 5 done", or nothing before there is a plan. */
export function planSummary(plan: Pick<ReplyPlan, 'steps'> | null | undefined): string {
  if (!plan?.steps.length) return ''
  const done = plan.steps.filter((step) => settled(step.status)).length
  return done === plan.steps.length ? 'Done' : `${done} of ${plan.steps.length} done`
}

function Loading() {
  const { theme } = useTheme()
  return <ActivityIndicator color={theme.muted as string} style={{ marginTop: 40 }} />
}

function Empty({ agent, title, detail }: { agent: SectionProps['agent']; title: string; detail: string }) {
  return <CreatureEmpty title={title} detail={detail} shape={agent.avatarShape} color={agent.avatarColor} />
}

function OlderButton({ loading, onPress }: { loading: boolean; onPress: () => void }) {
  return <Group><GroupRow title={loading ? 'Loading…' : 'Show earlier'} chevron={false} disabled={loading} onPress={onPress} /></Group>
}

function PlanSteps({ plan, label }: { plan: ReplyPlan; label?: string }) {
  const { theme } = useTheme()
  const current = plan.steps.find((step) => step.status === 'running') ?? plan.steps.find((step) => !settled(step.status))
  return (
    <Group label={label} hint={planSummary(plan)}>
      {plan.steps.map((step) => {
        const now = step === current
        const note = step.status === 'skipped' ? 'Skipped'
          : !now ? undefined
            : plan.phase === 'waiting' ? 'Waiting for you' : plan.phase === 'ended' ? 'Stopped here' : 'Working on it'
        const symbol = step.status === 'done' ? 'checkmark.circle.fill' : step.status === 'skipped' ? 'minus.circle' : now && plan.phase !== 'ended' ? 'circle.dotted' : 'circle'
        return (
          <GroupRow key={step.id} title={step.title} detail={note}
            picture={<Image alt={step.status === 'done' ? 'Done' : ''} source={`sf:${symbol}`} style={{ width: 21, height: 21 }} contentFit="contain"
              tintColor={(step.status === 'done' || (now && plan.phase !== 'ended') ? theme.foreground : theme.mutedLight) as string} />} />
        )
      })}
    </Group>
  )
}

export function ProgressPage({ workspaceId, agent, conversationId }: ThreadPageProps) {
  const { activity, failed, hasOlder, loadingOlder, loadOlder } = useThreadSteps(workspaceId, conversationId)
  const plans = activity?.plans ?? []
  return (
    <Page title="Progress">
      {!conversationId || failed ? <Empty agent={agent} title="Can’t show progress" detail="Open it from a thread you can read." />
        : !activity ? <Loading />
          : !plans.length ? <Empty agent={agent} title="No plan yet" detail={`When ${agent.name} plans its work, each step shows up here.`} /> : null}
      {plans.map((plan, index) => (
        <PlanSteps key={plan.messageId ?? index} plan={plan} label={index && plan.createdAt ? formatWorkStartAt(plan.createdAt, { long: true }) : undefined} />
      ))}
      {activity && hasOlder ? <OlderButton loading={loadingOlder} onPress={loadOlder} /> : null}
    </Page>
  )
}

const PULL_REQUEST_STATE: Record<PullRequest['state'], string> = { draft: 'Draft', open: 'Ready to review', merged: 'Merged', closed: 'Closed' }

export function ChangesPage({ workspaceId, agent, conversationId, pullRequests }: ThreadPageProps & { pullRequests: readonly PullRequest[] | undefined }) {
  const { theme, isDark } = useTheme()
  const { activity, failed, hasOlder, loadingOlder, loadOlder } = useThreadSteps(workspaceId, conversationId)
  const edits = activity?.edits ?? []
  const nothing = activity && pullRequests && !edits.length && !pullRequests.length
  return (
    <Page title="Changes">
      {!conversationId || failed ? <Empty agent={agent} title="Can’t show changes" detail="Open it from a thread you can read." />
        : !activity ? <Loading />
          : nothing ? <Empty agent={agent} title="No changes yet" detail={`Files ${agent.name} changes in this thread show up here.`} /> : null}
      {pullRequests?.length ? (
        <Group label={pullRequests.length === 1 ? 'Pull request' : 'Pull requests'} hint="Opens in your browser.">
          {pullRequests.map((pull) => (
            <GroupRow key={pull.url} symbol="arrow.triangle.pull" title={pull.title || `${pull.repo} #${pull.number}`}
              detail={`${PULL_REQUEST_STATE[pull.state]} · ${pull.repo} #${pull.number}`}
              onPress={() => void Linking.openURL(pull.url).catch(() => Alert.alert('Could not open it', 'Try again in a moment.'))} />
          ))}
        </Group>
      ) : null}
      {edits.length ? (
        <Group label={edits.length === 1 ? '1 file' : `${edits.length} files`}>
          {edits.map((edit) => {
            const cut = edit.path.lastIndexOf('/')
            return (
              <View key={edit.path} accessible accessibilityLabel={`${edit.path}, ${edit.added} added, ${edit.removed} removed`}
                style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 10 }}>
                <Image alt="" source="sf:doc.text" style={{ width: 20, height: 20 }} contentFit="contain" tintColor={theme.foreground as string} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T numberOfLines={1} ellipsizeMode="middle" style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{edit.path.slice(cut + 1)}</T>
                  {cut > 0 ? <T numberOfLines={1} ellipsizeMode="head" style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{edit.path.slice(0, cut)}</T> : null}
                </View>
                <T style={{ color: isDark ? '#4ade80' : '#15803d', fontSize: 15, fontVariant: ['tabular-nums'] }}>{`+${edit.added}`}</T>
                <T style={{ color: isDark ? '#f87171' : '#dc2626', fontSize: 15, fontVariant: ['tabular-nums'] }}>{`−${edit.removed}`}</T>
              </View>
            )
          })}
        </Group>
      ) : null}
      {activity && hasOlder ? <OlderButton loading={loadingOlder} onPress={loadOlder} /> : null}
    </Page>
  )
}

const HELPER_STATUS: Record<Helper['status'], string> = { running: 'Working', completed: 'Done', failed: 'Failed', cancelled: 'Stopped' }

/** A helper keeps one look for as long as it is listed, and the same one if it is kept. */
function helperLook(helper: Pick<Helper, 'id'>) {
  let sum = 0
  for (const letter of helper.id) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0
  return { avatarColor: CREATURE_COLORS[sum % CREATURE_COLORS.length]!, avatarShape: CREATURE_SHAPES[sum % CREATURE_SHAPES.length]! }
}

export function AssignmentsPage({ workspaceId, agent, conversationId }: ThreadPageProps) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const ready = useNativeDataReady()
  const args = ready && conversationId ? { workspaceId, conversationId } : null
  const work = useLiveResource(api.collaboration.agentAssignments.forConversation, args)
  const helpers = useLiveResource(api.harness.threadSubagents.forConversation, args)
  const [keeping, setKeeping] = useState<string | null>(null)
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const assignments = [...(work.data?.assignments ?? [])].reverse()
  const named = (helpers.data ?? []).filter((helper) => helper.name)
  const unnamed = (helpers.data ?? []).filter((helper) => !helper.name)
  const parent = work.data?.parent
  const open = (id: string) => router.push({ pathname: '/dm/[id]', params: { id } })
  const keep = async (helper: Helper) => {
    if (keeping || !helper.name) return
    setKeeping(helper.id)
    try {
      await createAgent(workspaceId, buildWorkspaceAgentInput({
        name: helper.name.slice(0, 60),
        description: helper.role?.slice(0, 500) ?? '',
        instructions: [helper.role, helper.brief].filter(Boolean).join('\n\n') || `You are ${helper.name}.`,
        modelId: agent.modelId,
        ...helperLook(helper),
        enabledToolGroups: new Set(DEFAULT_AGENT_TOOL_GROUP_IDS),
        // It belongs where the agent that made it belongs.
        visibility: agent.visibility === 'creator' ? 'creator' : 'workspace',
      }))
      setKept((current) => new Set(current).add(helper.id))
    } catch (reason) {
      Alert.alert(`Could not keep ${helper.name}`, agentSaveErrorMessage(reason, 'Check your connection and try again.'))
    } finally {
      setKeeping(null)
    }
  }
  const failed = work.error || helpers.error
  const empty = !assignments.length && !helpers.data?.length && !parent
  return (
    <Page title="Assignments">
      {!conversationId || failed ? <Empty agent={agent} title="Can’t show assignments" detail="Open it from a thread you can read." />
        : work.loading || helpers.loading ? <Loading />
          : empty ? <Empty agent={agent} title="Nothing handed off" detail={`Work ${agent.name} gives to other agents shows up here.`} /> : null}
      {parent ? <Group label="Given by"><GroupRow symbol="arrow.turn.up.left" title={parent.title} onPress={() => open(parent.conversationId)} /></Group> : null}
      {assignments.length ? (
        <Group inset={58}>
          {assignments.map((item) => {
            const status = assignmentActivityStatus(item.status)
            const reason = item.disposition === 'excluded' ? 'Not used' : status === 'failed' ? item.failureReason : undefined
            return (
              <GroupRow key={item.assignmentId} title={item.title} detail={[item.agentName, THREAD_ACTIVITY_LABELS[status], reason].filter(Boolean).join(' · ')}
                picture={<AgentAvatar agent={{ name: item.agentName, ...item.agent }} dark={isDark} foreground={theme.foreground} size={28} />}
                onPress={() => open(item.conversationId)} />
            )
          })}
        </Group>
      ) : null}
      {named.length ? (
        <View style={{ gap: 10 }}>
          <T accessibilityRole="header" style={{ color: theme.muted, fontSize: 14, lineHeight: 19, fontFamily: 'GeistMedium', paddingHorizontal: 16 }}>{named.length === 1 ? 'Temporary helper' : 'Temporary helpers'}</T>
          {named.map((helper) => (
            <View key={helper.id} style={{ borderRadius: 22, borderCurve: 'continuous', padding: 16, gap: 14, backgroundColor: theme.surfaceSubtle }}>
              <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <AgentAvatar agent={{ name: helper.name!, ...helperLook(helper) }} dark={isDark} foreground={theme.foreground} size={34} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22, fontFamily: 'GeistMedium' }}>{helper.name}</T>
                  <T numberOfLines={3} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{`${HELPER_STATUS[helper.status]} · ${helper.task}`}</T>
                </View>
              </View>
              {kept.has(helper.id)
                ? <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>Now one of your agents.</T>
                : <View style={{ flexDirection: 'row' }}><CardButton primary label="Keep as agent" busy={keeping === helper.id} disabled={keeping !== null} onPress={() => void keep(helper)} dark={isDark} theme={theme} /></View>}
            </View>
          ))}
          <Hint>Helpers only work in this thread, unless you keep them.</Hint>
        </View>
      ) : null}
      {unnamed.length ? (
        <Group label="Side jobs">
          {unnamed.map((helper) => <GroupRow key={helper.id} symbol="arrow.triangle.branch" title={helper.task} detail={HELPER_STATUS[helper.status]} />)}
        </Group>
      ) : null}
    </Page>
  )
}
