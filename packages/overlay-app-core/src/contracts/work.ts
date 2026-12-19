import type { ResourceScope, ResourceView } from './resource-scope'

/**
 * Work: tasks shown as a list, a board and a timeline. Statuses are fixed; "blocked" is a flag.
 * Calendar dates are plain `YYYY-MM-DD` strings so a due date never shifts with timezone. `rank` orders tasks inside
 * a column (a fractional string; compare with `<`).
 */
export type WorkStatus = 'proposed' | 'backlog' | 'todo' | 'progress' | 'review' | 'done'
export type WorkPriority = 1 | 2 | 3
export type WorkContextType = 'file' | 'note' | 'chat' | 'link'
export type WorkEventKind =
  | 'created' | 'status' | 'assignee' | 'reviewer' | 'priority' | 'dates' | 'title'
  | 'blocked' | 'dependencies' | 'scope' | 'archived' | 'restored' | 'comment'

export interface WorkDoneWhen { text: string; checked: boolean }
export interface WorkContextRef { type: WorkContextType; id: string; label: string }

export interface WorkAssignmentExecution {
  assignedByUserId: string
  assigneePrincipalId: string
  generation: number
  status: 'pending' | 'starting' | 'started' | 'failed'
  conversationId?: string
  messageId?: string
  turnId?: string
  clientNonce?: string
  error?: string
}

/** Why an agent proposed a task, and where. Kept after approval so the history stays readable. */
export interface WorkProposal {
  reason: string
  agentPrincipalId: string
  conversationId?: string
}

export interface WorkItem {
  id: string
  workspaceId: string
  scope: ResourceScope
  /** The user who created it. */
  createdBy: string
  title: string
  /** GitHub-flavored Markdown. */
  description: string | null
  status: WorkStatus
  blocked: boolean
  priority: WorkPriority
  rank: string
  /** A workspace principal: a person now, an agent later. */
  assigneePrincipalId: string | null
  reviewerUserId: string | null
  startDate: string | null
  dueDate: string | null
  /** When an assigned agent starts (epoch ms). Until then the assignment waits. */
  startAt: number | null
  /** The thread the assigned agent continues in when the task starts; null starts a new one. */
  threadId: string | null
  /** The assignment waits for an email to the creator's Gmail; null when it does not. */
  startOnEmail: WorkEmailStart | null
  proposal: WorkProposal | null
  parentId: string | null
  blockedBy: string[]
  doneWhen: WorkDoneWhen[]
  context: WorkContextRef[]
  archivedAt: number | null
  archivedFromScope: ResourceScope | null
  createdAt: number
  updatedAt: number
  assignmentExecution?: WorkAssignmentExecution
}

export interface WorkEvent {
  id: string
  workItemId: string
  actorPrincipalId: string
  kind: WorkEventKind
  data: Record<string, unknown> | null
  createdAt: number
}

/** Someone a task can be given to. */
export interface WorkPerson {
  principalId: string
  type: 'human' | 'agent'
  userId: string | null
  displayName: string
  photoUrl?: string
  agentVisibility?: 'workspace' | 'creator'
  avatarColor?: string
  avatarShape?: string
  isDefault?: boolean
}

/** Who is asking and who a task can go to. */
export interface WorkContext {
  principalId: string
  role: 'owner' | 'admin' | 'member'
  canCreateInWorkspace: boolean
  people: WorkPerson[]
}

export interface WorkQuery {
  /** Personal, workspace, or archived. Omitted means everything active the caller can see. */
  view?: ResourceView
}

export interface WorkEmailStart {
  /** Only emails whose sender contains this start the task. */
  from: string | null
  /** Only emails whose subject contains this start the task. */
  subject: string | null
  /** Start again on every matching email (in the same thread), not just the first. */
  every: boolean
  /** When it stops waiting (epoch ms). */
  until: number
  /** The email that arrived and is starting the task now, if any. */
  arrived: { sender: string; subject: string; at: number } | null
}

/** Ask for a task to start when an email arrives in the creator's connected Gmail. */
export interface WorkEmailStartRequest {
  /** The Gmail account; needed only when the person connected more than one. */
  connectionId?: string
  from?: string
  subject?: string
  every?: boolean
  /** How many days to wait, 1 to 90. Defaults to 30. */
  days?: number
}

export interface CreateWorkItemRequest {
  title: string
  scope?: ResourceScope
  description?: string
  status?: WorkStatus
  blocked?: boolean
  priority?: WorkPriority
  assigneePrincipalId?: string
  reviewerUserId?: string
  startDate?: string
  dueDate?: string
  startAt?: number
  /** Continue in this existing thread when the task starts. */
  threadId?: string
  /** Start when an email arrives instead of now; needs an agent assignee. */
  startOnEmail?: WorkEmailStartRequest
  /** Required when an agent creates a task as `proposed`. */
  proposalReason?: string
  /** The agent thread a proposal came from. */
  proposalConversationId?: string
  parentId?: string
  blockedBy?: string[]
  doneWhen?: WorkDoneWhen[]
  context?: WorkContextRef[]
}

/** `null` clears a field; leaving it out leaves it as is. */
export interface UpdateWorkItemRequest {
  /** Refuse the entire update if the task changed since it was read. */
  expectedUpdatedAt?: number
  scope?: ResourceScope
  title?: string
  description?: string | null
  status?: WorkStatus
  blocked?: boolean
  priority?: WorkPriority
  assigneePrincipalId?: string | null
  reviewerUserId?: string | null
  startDate?: string | null
  dueDate?: string | null
  startAt?: number | null
  parentId?: string | null
  /** The tasks that must finish first. Replaces the list; a loop is refused. */
  blockedBy?: string[]
  doneWhen?: WorkDoneWhen[]
  context?: WorkContextRef[]
}

/** Drop a task into a column between two neighbours; either may be left out for the top or bottom. */
export interface MoveWorkItemRequest {
  status?: WorkStatus
  afterId?: string | null
  beforeId?: string | null
}

export interface AddWorkCommentRequest { body: string }

export interface WorkItemListResponse { items: WorkItem[] }
export interface WorkItemResponse { item: WorkItem }
export interface WorkEventListResponse { events: WorkEvent[] }

