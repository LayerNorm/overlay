import React, { useRef, useState } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import type { UpdateWorkItemRequest, WorkItem, WorkStatus } from '@overlay/app-core'
import { useTheme } from '../../hooks/useTheme'
import { useWork } from '../../hooks/useWork'
import { useLiveSteps } from '../../hooks/useLiveSteps'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useAgentDirectory } from '../../hooks/useAgentDirectory'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { openConversationDestination } from '../../lib/notificationRouting'
import { answerAgentQuestion, decideAgentApproval } from '../../services/agentThreadService'
import { api } from '../../services/convexClient'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAuth } from '../../contexts/AuthContext'
import { commentWork, moveWork, restoreWork, updateWork } from '../../services/workService'
import { canWorkOnItem } from '../../lib/work'
import { Button } from '../shell/primitives'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { WorkDetailView } from './WorkDetail'
import { WorkListView, workLayouts, type WorkLayout } from './WorkList'
import type { Ask } from './NeedsYouCards'
import { workError, workFilter } from './WorkParts'
import { TabToolbar } from '../navigation/nativeHeader'
import { useMode } from '../../contexts/ModeContext'
import { RoomConfirmDialog, type RoomConfirmation } from '../chat/RoomSheets'
import { archiveScopedItem, moveToWorkspace } from '../../services/scopeService'
import { moveToWorkspaceConfirmation } from '../../lib/moveToWorkspace'
import { canEditResource } from '../../../../src/shared/workspaces/resource-scope'
import { TranscriptSkeleton, WorkListSkeleton } from '../ui/Skeleton'
import { showToast } from '../motion/Toast'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { useOpenPlans } from '../billing/AppStorePlans'

export function WorkScreen({ id }: { id?: string }) {
  const { activeWorkspaceId } = useWorkspace()
  return (
    <ConnectedWork
      key={`${activeWorkspaceId}:${id ?? ''}`}
      workspaceId={activeWorkspaceId}
      id={id}
    />
  )
}

function ConnectedWork({ workspaceId, id }: { workspaceId: string | null; id?: string }) {
  const { theme } = useTheme()
  const { user } = useAuth()
  const { activeWorkspace, activeWorkspaceId } = useWorkspace()
  const router = useRouter()
  // Work follows the app's Workspace | Personal mode.
  const { mode: view } = useMode()
  const [layout, setLayout] = useState<WorkLayout>('List')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)
  const data = useWork(workspaceId, view, id)
  const filter = workFilter.use()
  const ready = useNativeDataReady()
  const needsYou = useLiveResource(api.collaboration.needsYou.list, !id && ready && workspaceId ? { workspaceId } : null)
  // Reviews come from the tasks themselves. The server only sends what this person's own agents ask. It shows in both
  // Personal and Workspace, as on the web: a waiting agent must not be out of sight.
  const asks = (needsYou.data ?? []).filter((item): item is Ask => item.kind !== 'review')
  const working = data.thread?.visible && data.thread.state === 'working' ? data.thread.conversationId : undefined
  const steps = useLiveSteps(workspaceId, working ? [working] : [])
  const directory = useAgentDirectory(id ? null : workspaceId)
  async function perform(action: () => Promise<unknown>): Promise<boolean> {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (reason) {
      setError(workError(reason, 'Unable to save this task.'))
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const back = () => router.dismissTo('/(tabs)/work')
  const openPlans = useOpenPlans()
  const newTask = () => {
    // Shared workspace tasks are part of the Teams plan: say so and offer the plans instead of hiding the button.
    if (view !== 'personal' && !data.context?.canCreateInWorkspace) {
      const owner = data.context?.role === 'owner' || data.context?.role === 'admin'
      Alert.alert(
        'Shared tasks need Teams',
        owner
          ? 'Upgrade this workspace to Teams to hand work to your people and agents together. You can still add tasks in Personal.'
          : 'Ask a workspace owner to upgrade to Teams. You can still add tasks in Personal.',
        owner
          ? [{ text: 'Not now', style: 'cancel' }, { text: 'See plans', isPreferred: true, onPress: () => openPlans(activeWorkspaceId, activeWorkspace?.name) }]
          : [{ text: 'OK' }],
      )
      return
    }
    router.push({ pathname: '/work/new', params: { scope: view } })
  }
  const onPatch = (patch: UpdateWorkItemRequest) =>
    perform(async () => {
      if (!workspaceId || !id || !data.item) throw new Error('This task is no longer available.')
      await updateWork(workspaceId, id, { ...patch, expectedUpdatedAt: data.item.updatedAt })
    })
  const onStatus = (status: WorkStatus) =>
    perform(async () => {
      if (!workspaceId || !id) throw new Error('This task is no longer available.')
      await moveWork(workspaceId, { id, status })
    })
  const onComment = (body: string) =>
    perform(async () => {
      if (!workspaceId || !id) throw new Error('This task is no longer available.')
      await commentWork(workspaceId, id, body)
    })
  const policy = data.policy?.policy
  const canEdit = (item: WorkItem) =>
    Boolean(
      user &&
      data.context &&
      item.archivedAt === null &&
      canWorkOnItem(
        {
          userId: item.createdBy,
          scope: item.scope,
          assigneePrincipalId: item.assigneePrincipalId,
        },
        { userId: user.id, role: data.context.role },
        data.context.principalId,
        policy
          ? {
              workspaceContentEditors:
                policy.workspaceContentEditors === 'admins' ? 'admins' : 'members',
              workspaceExtensionsEditors:
                policy.workspaceExtensionsEditors === 'admins' ? 'admins' : 'members',
              memberCanMoveScope: policy.memberCanMoveScope !== false,
            }
          : undefined,
      ),
    )
  // As on the server: whoever made the task, and owners and admins for shared ones.
  const canArchive = (item: WorkItem) =>
    canEdit(item) && canEditResource({ userId: item.createdBy, scope: item.scope }, { userId: user!.id, role: data.context!.role })
  /** For a change shown at once in the list: says why it did not work and answers false, which puts it back. */
  const attempt = (action: () => Promise<unknown>, failed: string) => action().then(
    () => true,
    (reason: unknown) => {
      Alert.alert(failed, workError(reason, 'Try again in a moment.'))
      return false
    },
  )
  const unavailable = data.items === null || data.context === null || (id && data.item === null)
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {id ? (
        <Stack.Screen options={{ title: '', headerLargeTitle: false }} />
      ) : (
        <TabToolbar>
          <Stack.Toolbar.Menu icon="line.3.horizontal.decrease" accessibilityLabel="View options">
            <Stack.Toolbar.Menu inline title="Layout">
              {workLayouts.map((entry) => (
                <Stack.Toolbar.MenuAction
                  key={entry}
                  icon={entry === 'List' ? 'list.bullet' : entry === 'Board' ? 'rectangle.split.3x1' : 'calendar.day.timeline.left'}
                  isOn={layout === entry}
                  onPress={() => setLayout(entry)}
                >
                  {entry}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            {user ? (
              <Stack.Toolbar.MenuAction
                icon="person.3.sequence"
                onPress={() => router.push({ pathname: '/work/organization', params: { scope: view } })}
              >
                Organization
              </Stack.Toolbar.MenuAction>
            ) : null}
          </Stack.Toolbar.Menu>
          {user && data.context ? (
            <Stack.Toolbar.Button icon="plus" accessibilityLabel="New task" onPress={newTask} />
          ) : null}
        </TabToolbar>
      )}
      {!user ? (
        <View style={{ padding: 24 }}>
          <Button theme={theme} onPress={() => router.replace('/auth-flow')}>
            Sign in to continue
          </Button>
        </View>
      ) : data.error || unavailable ? (
        <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
          <CreatureEmpty
            title={id ? 'Task unavailable' : 'Work is unavailable'}
            detail={
              data.error ??
              (id
                ? 'This task was removed or you no longer have access.'
                : 'Work is not turned on for you in this workspace.')
            }
            shape="squircle"
            color="#f59e0b"
            action={id ? 'Back to Work' : 'Try again'}
            onAction={id ? back : data.retry}
          />
        </ScrollView>
      ) : !data.items || !data.context || (id && data.item === undefined) || needsYou.loading ? (
        id ? (
          <ScrollView contentInsetAdjustmentBehavior="automatic" scrollEnabled={false} contentContainerStyle={{ padding: 20 }}>
            <TranscriptSkeleton style={{ justifyContent: 'flex-start' }} />
          </ScrollView>
        ) : (
          // The real tabs over task-shaped rows, so nothing moves when the list arrives.
          <ScrollView contentInsetAdjustmentBehavior="automatic" scrollEnabled={false}>
            <View style={{ paddingTop: 4, paddingBottom: 4, paddingHorizontal: 16 }} pointerEvents="none">
              <NativeSegmented value="needs-you" onChange={() => {}} options={[{ label: 'Needs you', value: 'needs-you' }, { label: 'Everything', value: 'all' }]} />
            </View>
            <WorkListSkeleton />
          </ScrollView>
        )
      ) : id && data.item ? (
        <WorkDetailView
          item={data.item}
          items={data.items}
          context={data.context}
          events={data.events}
          thread={data.thread}
          step={working ? steps.get(working) : undefined}
          onThread={(conversationId) => router.push(`/dm/${conversationId}` as never)}
          onPatch={onPatch}
          onStatus={onStatus}
          onComment={onComment}
          onMoveToWorkspace={() => {
            const task = data.item
            if (!task || !workspaceId) return
            setConfirmation(
              moveToWorkspaceConfirmation(task.title || 'this task', () =>
                void perform(() => moveToWorkspace('work', task.id)),
              ),
            )
          }}
          onArchive={!canArchive(data.item) ? undefined : () => {
            const task = data.item!
            void perform(() => archiveScopedItem('work', task.id)).then((ok) => {
              if (!ok) return
              back()
              showToast({ text: 'Archived', icon: 'archivebox', undo: () => void attempt(() => restoreWork(task.id), 'Could not bring the task back') })
            })
          }}
          busy={busy}
          error={error}
          editable={canEdit(data.item)}
        />
      ) : (
        <WorkListView
          layout={layout}
          filter={filter}
          onFilter={workFilter.set}
          items={data.items}
          context={data.context}
          userId={user.id}
          asks={asks}
          asksError={Boolean(needsYou.error)}
          onRetryAsks={needsYou.retry}
          agentOf={(ask) => directory.agents?.find((agent) => agent.id === ask.thread.agentId) ?? { name: ask.thread.agentId ? 'Agent' : 'Overlay', isDefault: !ask.thread.agentId }}
          canEdit={canEdit}
          canArchive={canArchive}
          onOpen={(taskId) => router.push(`/work/${taskId}` as never)}
          onOpenThread={(ask) => void openConversationDestination(router, ask.thread.conversationId)}
          onCreate={newTask}
          onSchedule={(item) => router.push({ pathname: '/work/schedule', params: { id: item.id, scope: view } })}
          actions={{
            onMove: (item, move) => attempt(() => moveWork(workspaceId!, { ...move, id: item.id }), 'Could not move the task'),
            onDates: (item, dates) => attempt(() => updateWork(workspaceId!, item.id, dates), 'Could not change the date'),
            onArchive: (item) => attempt(() => archiveScopedItem('work', item.id), 'Could not archive the task'),
            onRestore: (item) => attempt(() => restoreWork(item.id), 'Could not bring the task back'),
          }}
          answers={{
            onAnswer: ({ runId, token, question, requestedAt, thread: { conversationId } }, text) =>
              answerAgentQuestion(workspaceId!, conversationId, user.id, { runId, token, question, requestedAt, conversationId, userId: user.id }, text),
            onDecide: ({ runId, token, requests, requestedAt, thread: { conversationId } }, approved) =>
              decideAgentApproval(workspaceId!, conversationId, user.id, { runId, token, requests, requestedAt, conversationId, userId: user.id }, approved),
            onApproveProposal: (item) => updateWork(workspaceId!, item.id, { status: 'todo', expectedUpdatedAt: item.updatedAt }),
            onChanges: async (item, comment) => {
              if (comment) await commentWork(workspaceId!, item.id, `Changes requested: ${comment}`)
              await moveWork(workspaceId!, { id: item.id, status: 'progress' })
            },
          }}
        />
      )}
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </View>
  )
}
