import type { MemoryEntry } from '@/features/knowledge/hooks/useMemoryImports'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Bot, Ellipsis, FileText, ListChecks, MessageSquare, Puzzle, Workflow } from '@overlay/ui/icons'
import type { PaidPlanTier } from '@/shared/billing/billing-pricing'
import type { OnboardingSession, OnboardingStep } from '@/shared/onboarding/session'
import type { ToolSlug } from '../OnboardingTools'

/** The onboarding conversation's fixed content, its answers and the order of its steps (see OnboardingStory). */

/** The places in the app's sidebar. */
export const RAIL = [
  { key: 'agents', label: 'Agents', Icon: Bot }, { key: 'chats', label: 'Chats', Icon: MessageSquare }, { key: 'work', label: 'Work', Icon: ListChecks }, { key: 'more', label: 'More', Icon: Ellipsis },
] as const
export type RailKey = typeof RAIL[number]['key']
/** What the tour shows (each is named beside its icon), what Overlay says about it, and where it lands in the sidebar. */
export const TOUR: ReadonlyArray<{ key: string; label: string; Icon: LucideIcon; line: ReactNode; to: RailKey }> = [
  { key: 'agents', label: 'Agents', Icon: Bot, to: 'agents', line: <>You can talk to me and the other employees in <b>Agents</b>.</> },
  { key: 'chats', label: 'Chats', Icon: MessageSquare, to: 'chats', line: <>Quick questions go in <b>Chats</b>, and so do the old chats you bring over.</> },
  { key: 'work', label: 'Work', Icon: ListChecks, to: 'work', line: <>You can assign me tasks on the <b>Work</b> page.</> },
  { key: 'files', label: 'Files', Icon: FileText, to: 'more', line: <>All of the files we make together will be in <b>Files</b>.</> },
  { key: 'extensions', label: 'Extensions', Icon: Puzzle, to: 'more', line: <>You can connect any of your apps to me in <b>Extensions</b>.</> },
  { key: 'automations', label: 'Automations', Icon: Workflow, to: 'more', line: <>Any automations we set up will be in <b>Automations</b>.</> },
]
/** The places inside More, listed in its menu. */
export const IN_MORE = TOUR.filter((place) => place.to === 'more')
export const CREW = [['cloud', '#7c3aed'], ['hexagon', '#16a34a'], ['blob', '#db2777'], ['squircle', '#ea580c'], ['triangle', '#0d9488'], ['droplet', '#2563eb']] as const
export type Plan = 'free' | PaidPlanTier
export const PLANS: Array<{ id: Plan; name: string; price: string; detail: string }> = [
  { id: 'free', name: 'Free', price: '$0', detail: 'Just you, with your own AI plan or key.' },
  { id: 'personal', name: 'Personal', price: '$8+ / month', detail: 'Just you, with Overlay’s models and cloud computers.' },
  { id: 'teams', name: 'Teams', price: '$50+ / month', detail: 'Invite people to work with you and your AI employees.' },
]
export const STORY_APPS: Array<{ key: ToolSlug; name: string }> = [
  { key: 'gmail', name: 'Gmail' }, { key: 'googlecalendar', name: 'Google Calendar' }, { key: 'slack', name: 'Slack' }, { key: 'notion', name: 'Notion' }, { key: 'github', name: 'GitHub' },
]
export const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/

/** What each control in the conversation answers with. */
export type Answers = {
  name: string
  role: string
  uses: string
  /** The names of what is connected. */
  ai: string[]
  memories: MemoryEntry | null
  exports: { imported: number; waiting: string[] }
  import: { chats: number; settings: boolean }
  computer: boolean
  /** The names of what is connected. */
  apps: string[]
  show: void
  task: string
  plan: Plan
  payment: Ending
  retry: void
}
export type Control = keyof Answers
/** How setup ends: with the first task running, or saved for later. */
export type Ending = 'start' | 'draft'
/** Thrown inside a script that something newer has replaced. */
export const STOP = Symbol('stop')

export function listNames(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** What the person "says" about their old chats, and what Overlay answers. */
export function exportsTalk({ imported, waiting }: Answers['exports']): { reply: string; lines: string[] } {
  const chats = `${imported.toLocaleString('en-US')} ${imported === 1 ? 'chat' : 'chats'}`
  const names = listNames(waiting)
  if (imported && names) return { reply: `Imported ${chats}, requested ${names}`, lines: ['Got them. They’re in Chats, under Imported.', `I’ll remind you about ${names}.`] }
  if (imported) return { reply: `Imported ${chats}`, lines: ['Got them. They’re in Chats, under Imported.'] }
  if (names) return { reply: `Requested ${names}`, lines: [`I’ll remind you when it’s time to add your ${names} ${waiting.length > 1 ? 'files' : 'file'}.`] }
  return { reply: 'Skip for now', lines: ['No problem. You can do this anytime in Settings → Import.'] }
}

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

/** The steps of the conversation in order, each with the server step that saves its answer. A step can cover more than one of them. */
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
