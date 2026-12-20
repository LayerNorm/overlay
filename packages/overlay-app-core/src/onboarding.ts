/**
 * The onboarding session as every surface sees it, and the pure rules that turn it into questions and choices.
 * The server keeps the session (`/api/v1/onboarding/session`); web (`src/shared/onboarding/session.ts`) and the
 * iPhone app both read it through these definitions so they ask the same questions.
 */

export const onboardingSteps = ['heard', 'name', 'about', 'team', 'website', 'daily', 'employees', 'connections', 'external', 'memories', 'teammates', 'tour', 'task', 'complete'] as const
export type OnboardingStep = typeof onboardingSteps[number]
export type OnboardingProfile = { name: string; about: string; daily: string; team?: string; website?: string; heardFrom?: string }
export type OnboardingEmployee = { name: string; role: string }
export type OnboardingReply = {
  message: string
  employees?: OnboardingEmployee[]
  suggestions?: string[]
  mode: 'prepared' | 'live'
}
export type OnboardingWorkspaceContext = {
  workspaceName: string
  personal: boolean
  invited: boolean
  inviterName: string | null
  billingContactName: string | null
}

export type OnboardingSession = {
  workspaceContext?: OnboardingWorkspaceContext
  version: 1
  /** 4: up to four questions, the first task, then a plan if the workspace needs one (see workspace-billing.md).
   * 5: the story (internal/plans/ONBOARDING_STORY_PLAN.md): three questions, apps, a tour, the first task, then a plan. */
  flowVersion?: 2 | 3 | 4 | 5
  member?: boolean
  runId: string
  revision: number
  workspaceId: string
  conversationId: string
  agentId: string
  agentPrincipalId: string
  step: OnboardingStep
  profile: OnboardingProfile
  aiEnabled: boolean
  reply: OnboardingReply
  employees: OnboardingEmployee[]
  suggestions: string[]
  createdAgentIds: string[]
  taskId?: string
  taskDraft?: string
  /** Flow 4: the chief the first task runs with (the personal chief when solo, else Overlay) and its thread. */
  taskAgentId?: string
  taskAgentPrincipalId?: string
  taskConversationId?: string
}
export type OnboardingSessionResponse = {
  completed: boolean
  session: OnboardingSession | null
  /** A new account's first setup on Overlay Desktop (internal/plans/DESKTOP_ONBOARDING_PLAN.md). */
  desktopSetup?: boolean
}

export const ONBOARDING_INTRO = "Hi, I'm Overlay, your chief of staff. I'll run your AI employees and keep your work moving."
export const ONBOARDING_INTRO_V4 = "Hi, I'm Overlay, your AI chief of staff. A few quick questions, then I'll get to work on something for you."
export const ONBOARDING_INTRO_V5 = "Hi! I'm Overlay. I'm here to take things off your plate and make your work self-driving."
export const ONBOARDING_HEARD_FROM = ['X', 'LinkedIn', 'A friend or colleague', 'Search', 'YouTube', 'Somewhere else'] as const
export const ONBOARDING_TEAM_CHOICES = ['Just me', 'With a team'] as const
export const ONBOARDING_ROLES = ['Founder or exec', 'Engineering', 'Product', 'Design', 'Marketing & sales', 'Operations'] as const
export const ONBOARDING_TEAMS = ['Just me', 'A small team', 'A larger company'] as const
export const ONBOARDING_HELP_AREA_NAMES = ['Research & summaries', 'Email & follow-ups', 'Planning & coordination', 'Writing & content', 'Coding & reviews', 'Reporting & analysis'] as const

/** The thread onboarding opens when it ends: the first task's once it has started, else the one setup ran in. */
export function onboardingThread(session: OnboardingSession): { agentId: string; conversationId: string; scope: 'personal' | 'workspace' } {
  if (!session.taskConversationId) return { agentId: session.agentId, conversationId: session.conversationId, scope: 'workspace' }
  const agentId = session.taskAgentId ?? session.agentId
  return { agentId, conversationId: session.taskConversationId, scope: agentId === session.agentId ? 'workspace' : 'personal' }
}

export function onboardingProfileSteps(session: Pick<OnboardingSession, 'flowVersion' | 'member'>): OnboardingStep[] {
  if (session.flowVersion === 5) return ['name', 'about', 'daily']
  if (session.flowVersion === 4) return session.member ? ['heard', 'name', 'about'] : ['heard', 'name', 'about', 'team']
  if (session.flowVersion === 3) return session.member ? ['name', 'about', 'daily'] : ['name', 'about', 'team', 'daily']
  return session.flowVersion === 2 && !session.member ? ['name', 'about', 'team', 'website', 'daily'] : ['name', 'about', 'daily']
}

export function onboardingChoices(session: Pick<OnboardingSession, 'step' | 'suggestions'> & { flowVersion?: OnboardingSession['flowVersion'] }): { id: string; label: string }[] {
  const choices: Partial<Record<OnboardingStep, readonly string[]>> = {
    heard: ONBOARDING_HEARD_FROM,
    about: ONBOARDING_ROLES,
    team: session.flowVersion === 4 ? ONBOARDING_TEAM_CHOICES : ONBOARDING_TEAMS,
    website: ["I'll add it later", "I don't have one"],
    daily: ONBOARDING_HELP_AREA_NAMES,
    task: session.suggestions,
  }
  return (choices[session.step] ?? []).map((label, index) => ({ id: `${session.step}:${index}`, label }))
}
