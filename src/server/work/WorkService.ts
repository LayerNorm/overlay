import 'server-only'

import type {
  CreateWorkItemRequest,
  MoveWorkItemRequest,
  WorkEmailStartRequest,
  ResourceView,
  UpdateWorkItemRequest,
  WorkContext,
  WorkEvent,
  WorkItem,
} from '@overlay/app-core'
import { logger } from '@/server/observability/logger'
import { workAssignmentMessage } from '@/shared/work/assignment-message'
import { startWorkspaceAgentTurns } from '@/server/agents/start-agent-turns'
import { requireWorkspaceExecution, WorkspaceExecutionError } from '@/server/billing/WorkspaceExecutionPolicy'
import { parseWorkErrorReason, workErrorMessage, workErrorStatus } from '@/shared/work/errors'
import { scopeErrorMessage } from '@/shared/workspaces/resource-scope'
import type { WorkRepository, WorkEmailWait } from './WorkRepository'

type EmailTriggers = {
  gmailAccounts(ownerId: string): Promise<string[]>
  activate(ownerId: string, connectionId: string): Promise<{ trigger_id: string }>
}

/** Composio's Gmail trigger, loaded only when a task waits for an email. */
function lazyEmailTriggers(): EmailTriggers {
  const load = async () => new (await import('@/server/integrations/composio-events')).ComposioEvents()
  return {
    gmailAccounts: async (ownerId) => (await load()).gmailAccounts(ownerId),
    activate: async (ownerId, connectionId) => (await load()).activate(ownerId, connectionId),
  }
}

/** A refusal with the HTTP status and plain message to send back. */
export class WorkServiceError extends Error {
  constructor(message: string, readonly statusCode: number, readonly code: string) {
    super(message)
    this.name = 'WorkServiceError'
  }
}

type Actor = { userId: string; workspaceId: string; actingAgentPrincipalId?: string }

/**
 * Tasks. Who may see or change what is decided in Convex (the shared Personal / Workspace rules); this turns its
 * refusals into messages the app can show and keeps the HTTP layer thin.
 */
export class WorkService {
  constructor(
    private readonly repository: WorkRepository,
    private readonly dispatchAssignment: typeof startWorkspaceAgentTurns = startWorkspaceAgentTurns,
    private readonly requireExecution: typeof requireWorkspaceExecution = requireWorkspaceExecution,
    private readonly emailTriggers: EmailTriggers = lazyEmailTriggers(),
  ) {}

  /**
   * Turns a request to start on an email into a wait on the creator's own Gmail: the account must be one they connected,
   * and its inbox trigger is switched on so new mail reaches Overlay.
   */
  private async emailWait(userId: string, request: WorkEmailStartRequest) {
    const accounts = await this.emailTriggers.gmailAccounts(userId)
    const connectionId = request.connectionId ?? (accounts.length === 1 ? accounts[0] : undefined)
    if (!accounts.length) throw new WorkServiceError('Connect Gmail first, then the task can wait for an email.', 409, 'work_gmail_required')
    if (!connectionId || !accounts.includes(connectionId)) {
      throw new WorkServiceError('Choose which connected Gmail account to watch.', 400, 'work_gmail_account')
    }
    const { trigger_id: triggerId } = await this.emailTriggers.activate(userId, connectionId)
    const days = request.days ?? 30
    return {
      connectionId, triggerId, every: request.every ?? false, until: Date.now() + days * 24 * 60 * 60 * 1000,
      ...(request.from ? { from: request.from } : {}), ...(request.subject ? { subject: request.subject } : {}),
    }
  }

  /** Runs a repository call and translates Convex's refusals. */
  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      throw translateWorkError(error)
    }
  }

  list(args: Actor & { view?: ResourceView }): Promise<WorkItem[]> {
    return this.guard(() => this.repository.list(args))
  }

  async get(args: Actor & { id: string }): Promise<WorkItem> {
    const item = await this.guard(() => this.repository.get(args))
    if (!item) throw new WorkServiceError('Task not found.', 404, 'work_not_found')
    return item
  }

  async context(args: Actor): Promise<WorkContext> {
    const context = await this.guard(() => this.repository.context(args))
    if (!context) throw new WorkServiceError('You do not have access to Work in this workspace.', 403, 'work_forbidden')
    return context
  }

  async create(args: Actor & { input: CreateWorkItemRequest }): Promise<WorkItem> {
    const { startOnEmail: emailRequest, ...input } = args.input
    if (emailRequest && !input.assigneePrincipalId) {
      throw new WorkServiceError('Assign an agent to a task that starts on an email.', 400, 'work_email_assignee')
    }
    const startOnEmail = emailRequest ? await this.emailWait(args.userId, emailRequest) : undefined
    const item = await this.guard(() => this.repository.create({ ...args, input, ...(startOnEmail ? { startOnEmail } : {}) }))
    return args.input.assigneePrincipalId
      ? this.dispatchIfAgentAssigned(args, item, args.input.assigneePrincipalId)
      : item
  }

  async update(args: Actor & { id: string; input: UpdateWorkItemRequest }): Promise<WorkItem> {
    const item = await this.guard(() => this.repository.update(args))
    return args.input.assigneePrincipalId
      ? this.dispatchIfAgentAssigned(args, item, args.input.assigneePrincipalId)
      : item
  }

  async resumeAssignment(args: Actor & { id: string; generation: number }): Promise<void> {
    const item = await this.guard(() => this.repository.get(args))
    const execution = item?.assignmentExecution
    if (!item || !execution || item.archivedAt !== null || item.status === 'done' || execution.status !== 'pending'
      || execution.generation !== args.generation || execution.assignedByUserId !== args.userId
      || execution.assigneePrincipalId !== item.assigneePrincipalId) return
    await this.dispatchIfAgentAssigned(args, item, execution.assigneePrincipalId)
  }

  /** Whether the assignment may start now; Convex checks the same before it claims a start. */
  private async assignmentReady(args: Actor, item: WorkItem): Promise<boolean> {
    if (item.status === 'proposed') return false
    if (item.startAt !== null && item.startAt > Date.now()) return false
    if (item.startOnEmail && !item.startOnEmail.arrived) return false
    for (const id of item.blockedBy ?? []) {
      const blocker = await this.guard(() => this.repository.get({ ...args, id }))
      if (!blocker || blocker.status !== 'done') return false
    }
    return true
  }

  private async dispatchIfAgentAssigned(args: Actor, item: WorkItem, assigneePrincipalId: string): Promise<WorkItem> {
    if (!await this.assignmentReady(args, item)) return item
    const context = await this.context(args)
    if (!context.people.some((person) => person.principalId === assigneePrincipalId && person.type === 'agent')) {
      if (item.assignmentExecution) {
        throw new WorkServiceError(
          `Task ${item.id} was saved, but its assigned agent is no longer available or visible. Restore its availability or assign another agent.`,
          409,
          'work_agent_unavailable',
        )
      }
      return item
    }
    const generation = item.assignmentExecution?.generation ?? item.updatedAt
    const startedReplay = isStartedAssignmentReplay(item, assigneePrincipalId, generation)
    try {
      await this.requireExecution({
        userId: args.userId,
        workspaceId: args.workspaceId,
        checkBudget: !startedReplay,
      })
    } catch (error) {
      if (error instanceof WorkspaceExecutionError) {
        throw new WorkServiceError(error.message, error.statusCode, error.payload.code)
      }
      throw error
    }
    const prepared = await this.guard(() => this.repository.prepareAssignment({
      ...args,
      id: item.id,
      assigneePrincipalId,
      generation,
      content: workAssignmentMessage(item),
    }))
    if (!prepared) {
      throw new WorkServiceError(`Task ${item.id} was saved, but its assignment changed before the agent could start. No agent was launched.`, 409, 'work_assignment_changed')
    }
    const { execution, claimed } = prepared
    if (execution.assigneePrincipalId !== assigneePrincipalId || execution.generation !== generation) {
      throw new WorkServiceError(`Task ${item.id} was saved, but its assignment changed before the agent could start. No agent was launched.`, 409, 'work_assignment_changed')
    }
    if (!claimed) {
      if (execution.status === 'starting') {
        throw new WorkServiceError(`Task ${item.id} was saved; agent startup is already in progress.`, 409, 'work_assignment_in_progress')
      }
      if (execution.status === 'failed') {
        throw new WorkServiceError(
          execution.error ?? `Task ${item.id} was saved, but the agent start could not be confirmed. Check its agent thread before clearing or reassigning.`,
          502,
          'work_agent_start_failed',
        )
      }
      return item
    }
    if (!execution.conversationId || !execution.messageId || !execution.turnId) {
      throw new WorkServiceError(`Task ${item.id} was saved, but its agent assignment could not be prepared.`, 502, 'work_agent_start_failed')
    }
    try {
      await this.dispatchAssignment({
        actorUserId: args.userId,
        conversationId: execution.conversationId,
        messageId: execution.messageId,
        mentionedPrincipalIds: [assigneePrincipalId],
        initiatorPrincipalId: context.principalId,
        prompt: workAssignmentMessage(item),
        memoryEnabled: true,
        turnId: execution.turnId,
        workspaceId: args.workspaceId,
        strictErrors: true,
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 300) : 'Agent startup failed.'
      const failure = `Task ${item.id} was saved, but the agent start could not be confirmed: ${detail} Check its agent thread before clearing or reassigning.`
      await this.repository.completeAssignment({
        ...args,
        id: item.id,
        assigneePrincipalId,
        generation,
        status: 'failed',
        error: failure,
      }).catch((_error) => {
        logger.error('Failed to persist work assignment startup failure', {
          taskId: item.id,
          generation,
        })
      })
      throw new WorkServiceError(failure, 502, 'work_agent_start_failed')
    }

    let completed: boolean
    try {
      completed = await this.repository.completeAssignment({
        ...args,
        id: item.id,
        assigneePrincipalId,
        generation,
        status: 'started',
      })
    } catch (_error) {
      logger.error('Failed to persist work assignment startup confirmation', {
        taskId: item.id,
        generation,
      })
      throw new WorkServiceError(
        `Task ${item.id} was saved and agent startup was requested, but its status could not be confirmed. Do not clear or reassign it; check its agent thread before retrying.`,
        503,
        'work_assignment_unconfirmed',
      )
    }
    if (!completed) {
      throw new WorkServiceError(
        `Task ${item.id} was saved and agent startup was requested, but the assignment changed before confirmation. Check its agent thread before retrying.`,
        409,
        'work_assignment_changed',
      )
    }
    return { ...item, assignmentExecution: { ...execution, status: 'started' } }
  }

  move(args: Actor & { id: string; input: MoveWorkItemRequest }): Promise<WorkItem> {
    return this.guard(() => this.repository.move(args))
  }

  async listEvents(args: Actor & { id: string }): Promise<WorkEvent[]> {
    // Events of a task the caller cannot see come back empty from Convex; say not found instead.
    await this.get(args)
    return this.guard(() => this.repository.listEvents(args))
  }

  addComment(args: Actor & { id: string; body: string }): Promise<void> {
    return this.guard(() => this.repository.addComment(args))
  }

  /** Deletes an archived task for good. An active task has to be archived first. */
  async remove(args: Actor & { id: string }): Promise<void> {
    const outcome = await this.guard(() => this.repository.remove(args))
    if (outcome.ok) return
    if (outcome.reason === 'not_found') throw new WorkServiceError('Task not found.', 404, 'work_not_found')
    if (outcome.reason === 'not_archived') throw new WorkServiceError('Archive the task before deleting it.', 409, 'work_not_archived')
    throw new WorkServiceError('You do not have access to delete this task.', 403, 'work_forbidden')
  }
}

function isStartedAssignmentReplay(item: WorkItem, assigneePrincipalId: string, generation: number): boolean {
  const execution = item.assignmentExecution
  return execution?.status === 'started' && execution.assigneePrincipalId === assigneePrincipalId
    && Number.isSafeInteger(execution.generation) && execution.generation === generation
}

export function translateWorkError(error: unknown): Error {
  if (error instanceof WorkServiceError) return error
  const reason = parseWorkErrorReason(error)
  if (reason) return new WorkServiceError(workErrorMessage(reason), workErrorStatus(reason), `work_${reason}`)
  const message = error instanceof Error ? error.message : ''
  if (message.includes('RESOURCE_SCOPE_FORBIDDEN:workspace_creation_restricted')) {
    return new WorkServiceError('Only owners and admins can create tasks in this workspace.', 403, 'resource_scope_forbidden')
  }
  if (message.includes('RESOURCE_SCOPE_FORBIDDEN:teams_plan_required')) {
    return new WorkServiceError(scopeErrorMessage('teams_plan_required'), 402, 'teams_plan_required')
  }
  if (message.includes('RESOURCE_SCOPE_FORBIDDEN:workspace_required')) {
    return new WorkServiceError('Choose a workspace first.', 403, 'resource_scope_forbidden')
  }
  if (message.includes('Unauthorized')) {
    return new WorkServiceError('You do not have access to change this task.', 403, 'work_forbidden')
  }
  return error instanceof Error ? error : new Error('Work request failed')
}
