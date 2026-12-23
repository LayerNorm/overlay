import type { ReactNode } from 'react'
import { Bot, FileText, ListChecks, Puzzle, Workflow, type LucideIcon } from 'lucide-react'
import type { PaidPlanTier } from '@/shared/billing/billing-pricing'
import type { OnboardingSession } from '@/shared/onboarding/session'
import type { ToolSlug } from '../OnboardingTools'

/** The onboarding story's fixed content and small helpers (see OnboardingStory). */

export type RailKey = 'agents' | 'work' | 'files' | 'extensions' | 'automations'
export const RAIL: Array<{ key: RailKey; label: string; Icon: LucideIcon; line: ReactNode }> = [
  { key: 'agents', label: 'Agents', Icon: Bot, line: <>You can chat with me and the other employees in <b>Agents</b>.</> },
  { key: 'work', label: 'Work', Icon: ListChecks, line: <>You can assign me tasks on the <b>Work</b> page.</> },
  { key: 'files', label: 'Files', Icon: FileText, line: <>All of the files we make together will be in <b>Files</b>.</> },
  { key: 'extensions', label: 'Extensions', Icon: Puzzle, line: <>You can connect any of your apps to me in <b>Extensions</b>.</> },
  { key: 'automations', label: 'Automations', Icon: Workflow, line: <>Any automations we set up will be in <b>Automations</b>.</> },
]
export const CREW = [['cloud', '#7c3aed'], ['hexagon', '#16a34a'], ['blob', '#db2777'], ['squircle', '#ea580c'], ['triangle', '#0d9488'], ['droplet', '#2563eb']] as const
export type Plan = 'free' | PaidPlanTier
export const PLANS: Array<{ id: Plan; name: string; price: string; detail: string }> = [
  { id: 'free', name: 'Free', price: '$0', detail: 'Just you, with your own model keys.' },
  { id: 'personal', name: 'Personal', price: '$8+ / month', detail: 'Just you, with Overlay’s models and cloud computers.' },
  { id: 'teams', name: 'Teams', price: '$50+ / month', detail: 'Invite people to work with you and your AI employees.' },
]
export const STORY_APPS: ToolSlug[] = ['gmail', 'googlecalendar', 'slack', 'notion', 'github']
export const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/

export type Control = 'name' | 'role' | 'uses' | 'providers' | 'memories' | 'context' | 'computer' | 'apps' | 'show' | 'task' | 'plan' | 'payment' | 'retry'
export type Item = { id: number; kind: 'overlay' | 'user' | 'typing' | 'control'; body?: ReactNode; control?: Control; wide?: boolean }
export type Waiting = { control: Control; run: number; resolve(value: string): void; reject(reason: unknown): void }
export const STOP = Symbol('stop')

export function invitesKey(workspaceId: string) { return `overlay:onboarding-invites:${workspaceId}` }
export function readInvites(workspaceId: string): string[] {
  try { return JSON.parse(window.sessionStorage.getItem(invitesKey(workspaceId)) ?? '[]') as string[] } catch { return [] }
}
export function writeInvites(workspaceId: string, emails: string[]) {
  try {
    if (emails.length) window.sessionStorage.setItem(invitesKey(workspaceId), JSON.stringify(emails))
    else window.sessionStorage.removeItem(invitesKey(workspaceId))
  } catch { /* Blocked storage only loses the invites; the person can send them from Settings. */ }
}

/** The story in order. `context` and `computer` play only on Overlay Desktop; the first task then starts, or stays a draft. */
export const CHAPTERS = ['hello', 'about', 'providers', 'memories', 'context', 'computer', 'apps', 'show', 'tour', 'task', 'plan'] as const
export type Chapter = typeof CHAPTERS[number]
export type Ending = 'start' | 'draft'
export const reached = (from: Chapter | Ending, chapter: Chapter) =>
  from === 'start' || from === 'draft' || CHAPTERS.indexOf(from) >= CHAPTERS.indexOf(chapter)

/** Where a saved session picks the story back up. */
export function chapterFor(session: OnboardingSession, checkoutReturn: boolean): Chapter | Ending {
  switch (session.step) {
    case 'name': return 'hello'
    case 'about': case 'daily': return 'about'
    // The iPhone app knows only these server steps, so each one covers more than one chapter.
    case 'memories': return 'providers'
    case 'connections': return 'context'
    case 'tour': return 'show'
    case 'task': return session.taskId && (session.taskDraft || checkoutReturn) ? 'plan' : 'task'
    default: return 'start'
  }
}
