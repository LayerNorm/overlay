import { Bot, FileText, ListChecks, Puzzle, Workflow } from '@overlay/ui/icons'
import type { PaidPlanTier } from '@/shared/billing/billing-pricing'
import type { OnboardingSession, OnboardingStep } from '@/shared/onboarding/session'
import type { ToolSlug } from '../OnboardingTools'

/** Onboarding's fixed content and the order of its screens (see OnboardingStory). */

export const PLACES = [
  { key: 'agents', label: 'Agents', Icon: Bot, line: 'Talk to me and the rest of your AI team.' },
  { key: 'work', label: 'Work', Icon: ListChecks, line: 'Give me tasks and follow them to done.' },
  { key: 'files', label: 'Files', Icon: FileText, line: 'Everything we make together.' },
  { key: 'extensions', label: 'Extensions', Icon: Puzzle, line: 'Connect the apps you use.' },
  { key: 'automations', label: 'Automations', Icon: Workflow, line: 'Work that runs on its own.' },
] as const
export type Plan = 'free' | PaidPlanTier
export const PLANS: Array<{ id: Plan; name: string; price: string; per?: string; detail: string }> = [
  { id: 'free', name: 'Free', price: '$0', detail: 'Just you, with your own AI plan or key' },
  { id: 'personal', name: 'Personal', price: '$8+', per: '/month', detail: 'Just you, with Overlay’s models and cloud computers' },
  { id: 'teams', name: 'Teams', price: '$50+', per: '/month', detail: 'You, your team and your AI employees' },
]
export const STORY_APPS: ToolSlug[] = ['gmail', 'googlecalendar', 'slack', 'notion', 'github']
export const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/

function invitesKey(workspaceId: string) { return `overlay:onboarding-invites:${workspaceId}` }
export function readInvites(workspaceId: string): string[] {
  try { return JSON.parse(window.sessionStorage.getItem(invitesKey(workspaceId)) ?? '[]') as string[] } catch { return [] }
}
export function writeInvites(workspaceId: string, emails: string[]) {
  try {
    if (emails.length) window.sessionStorage.setItem(invitesKey(workspaceId), JSON.stringify(emails))
    else window.sessionStorage.removeItem(invitesKey(workspaceId))
  } catch { /* Blocked storage only loses the invites; the person can send them from Settings. */ }
}

/** The screens in order, each with the server step that saves its answer. A step can cover more than one screen. */
const SCREENS = [
  ['name', 'name'], ['role', 'about'], ['uses', 'daily'], ['ai', 'memories'], ['memories', 'memories'],
  ['exports', 'connections'], ['import', 'connections'], ['computer', 'connections'], ['apps', 'connections'], ['tour', 'tour'], ['task', 'task'], ['plan', 'task'],
] as const satisfies ReadonlyArray<readonly [string, OnboardingStep]>
export type Screen = typeof SCREENS[number][0]

export const stepOf = (screen: Screen): OnboardingStep => SCREENS.find(([key]) => key === screen)![1]
/** `import` and `computer` are only for Overlay Desktop, and only when it can do them. */
export const screensFor = (can: { import: boolean; computer: boolean }): Screen[] =>
  SCREENS.map(([key]) => key).filter((key) => (key === 'import' ? can.import : key === 'computer' ? can.computer : true))
export const firstScreen = (screens: readonly Screen[], step: OnboardingStep): Screen => screens.find((screen) => stepOf(screen) === step) ?? 'task'
export const lastScreen = (screens: readonly Screen[], step: OnboardingStep): Screen => screens.findLast((screen) => stepOf(screen) === step) ?? 'name'

/** Where a saved session picks up again: a task that is already saved only needs its plan. */
export function resumeScreen(session: Pick<OnboardingSession, 'step' | 'taskId' | 'taskDraft'>, screens: readonly Screen[], checkoutReturn: boolean): Screen {
  if (session.step === 'task' && session.taskId && (session.taskDraft || checkoutReturn)) return 'plan'
  return firstScreen(screens, session.step)
}
