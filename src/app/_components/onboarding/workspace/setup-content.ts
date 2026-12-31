import type { WorkspaceAgentCreatureShape } from '@overlay/workspace-contracts'
import type { WorkKind } from '@/shared/ai/gateway/model-suggestions'
import type { SetupApp } from '../useAppConnections'
import type { Plan } from '../story/story-content'

/** What a new workspace's setup offers, by what the workspace is for (see WorkspaceSetup). */

export type SetupAgent = { name: string; shape: WorkspaceAgentCreatureShape; color: string; does: string }
export type PurposeId = 'software' | 'marketing' | 'sales' | 'support' | 'finance' | 'other'

const scout = (does: string): SetupAgent => ({ name: 'Scout', shape: 'circle', color: '#6f88bd', does })
const quill = (does: string): SetupAgent => ({ name: 'Quill', shape: 'droplet', color: '#d08a52', does })
const atlas = (does: string): SetupAgent => ({ name: 'Atlas', shape: 'hexagon', color: '#4f9a6a', does })
const ledger = (does: string): SetupAgent => ({ name: 'Ledger', shape: 'squircle', color: '#8b6bb5', does })

export const PURPOSES: Record<PurposeId, { label: string; kind: WorkKind; words: RegExp; agents: SetupAgent[]; tasks: string[] }> = {
  software: {
    label: 'Software', kind: 'code', words: /code|soft|\bapps?\b|web|engineer|develop|\bbugs?\b|product/i,
    agents: [atlas('Ships code and reviews pull requests.'), scout('Finds answers and checks sources.')],
    tasks: ['Look through our repo and list the three bugs to fix first', 'Write release notes from last week’s changes', 'Check our open pull requests every morning'],
  },
  marketing: {
    label: 'Marketing', kind: 'writing', words: /market|content|brand|social|writ|blog/i,
    agents: [quill('Writes posts, pages and emails.'), scout('Researches the market and competitors.')],
    tasks: ['Draft a launch post for our next release', 'Plan next month’s posts', 'Compare our homepage with three competitors'],
  },
  sales: {
    label: 'Sales', kind: 'research', words: /\bsales?\b|\bleads?\b|outreach|client/i,
    agents: [scout('Finds and researches leads.'), quill('Drafts outreach and follow-ups.')],
    tasks: ['Find 20 companies that fit us and draft a first email', 'Research tomorrow’s meetings', 'List the deals that have gone quiet'],
  },
  support: {
    label: 'Support', kind: 'writing', words: /support|customer|help/i,
    agents: [quill('Drafts replies to customers.'), atlas('Looks into bugs people report.')],
    tasks: ['Read this week’s support emails and group the problems', 'Draft replies to the newest questions', 'Turn common questions into a help page'],
  },
  finance: {
    label: 'Finance', kind: 'numbers', words: /financ|account|\bbooks?\b|bookkeep|budget|invoice/i,
    agents: [ledger('Tracks spending and builds reports.'), scout('Checks figures against sources.')],
    tasks: ['Turn last month’s expenses into a one-page summary', 'Find subscriptions we no longer use', 'Build a simple budget for next quarter'],
  },
  other: {
    label: 'Something else', kind: 'general', words: /$^/,
    agents: [scout('Finds answers and checks sources.')],
    tasks: ['Tell me what you can help this team with', 'Plan my week', 'Research a topic and write a short summary'],
  },
}
export const PURPOSE_CHOICES: readonly PurposeId[] = ['software', 'marketing', 'sales', 'support', 'finance']

/** What the person's own words are closest to. */
export function purposeOf(words: string): PurposeId {
  return PURPOSE_CHOICES.find((id) => PURPOSES[id].label === words || PURPOSES[id].words.test(words)) ?? 'other'
}
/** Task ideas for a teammate, from what they said they do. */
const ROLE_PURPOSES: Record<string, PurposeId> = { Engineering: 'software', Product: 'software', Design: 'marketing', 'Marketing & sales': 'sales', Operations: 'finance' }
export const purposeOfRole = (role: string): PurposeId => ROLE_PURPOSES[role] ?? 'other'

/** What a teammate adds for themselves, beside what the workspace already has. */
export const MEMBER_APPS: readonly SetupApp[] = [
  { key: 'gmail', name: 'Gmail' }, { key: 'googlecalendar', name: 'Google Calendar' }, { key: 'googledrive', name: 'Google Drive' }, { key: 'notion', name: 'Notion' }, { key: 'linear', name: 'Linear' },
]

export type SetupAnswers = {
  workspaceName: string
  purpose: string
  agents: SetupAgent[]
  /** The names of what is connected. */
  ai: string[]
  apps: string[]
  task: string
  plan: Plan
  payment: 'start' | 'draft'
  retry: void
}
export type WelcomeAnswers = { name: string; role: string; ready: void; apps: string[]; task: string; retry: void }

export type SetupStep = 'name' | 'work' | 'ai' | 'apps' | 'task' | 'plan'
export const SETUP_STEPS: readonly SetupStep[] = ['name', 'work', 'ai', 'apps', 'task', 'plan']

export type SetupAgentRecord = { id: string; name: string; shape: WorkspaceAgentCreatureShape; color: string; does: string }
/** What setup has done so far, kept in this browser so a reload or a trip to checkout picks up where it was. */
export type SetupProgress = { step: SetupStep; purpose: PurposeId; agents: SetupAgentRecord[]; taskId?: string; task?: string; chosen?: Plan; invites: string[] }
export const NEW_PROGRESS: SetupProgress = { step: 'work', purpose: 'other', agents: [], invites: [] }

const key = (workspaceId: string) => `overlay:workspace-setup:${workspaceId}`

export function parseSetupProgress(raw: string | null): SetupProgress {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<SetupProgress> | null
    if (!value || typeof value !== 'object') return NEW_PROGRESS
    const step = SETUP_STEPS.includes(value.step as SetupStep) && value.step !== 'name' ? value.step as SetupStep : 'work'
    return {
      // The plan comes after the task, so without one it starts there.
      step: step === 'plan' && !value.taskId ? 'task' : step,
      purpose: value.purpose && value.purpose in PURPOSES ? value.purpose : 'other',
      agents: Array.isArray(value.agents) ? value.agents.filter((agent) => typeof agent?.id === 'string' && typeof agent.name === 'string') : [],
      ...(typeof value.taskId === 'string' ? { taskId: value.taskId } : {}),
      ...(typeof value.task === 'string' ? { task: value.task } : {}),
      ...(value.chosen === 'personal' || value.chosen === 'teams' || value.chosen === 'free' ? { chosen: value.chosen } : {}),
      invites: Array.isArray(value.invites) ? value.invites.filter((email) => typeof email === 'string') : [],
    }
  } catch { return NEW_PROGRESS }
}
export function readSetupProgress(workspaceId: string): SetupProgress {
  try { return parseSetupProgress(window.localStorage.getItem(key(workspaceId))) } catch { return NEW_PROGRESS }
}
export function writeSetupProgress(workspaceId: string, progress: SetupProgress | null) {
  try {
    if (progress) window.localStorage.setItem(key(workspaceId), JSON.stringify(progress))
    else window.localStorage.removeItem(key(workspaceId))
  } catch { /* Blocked storage only means a reload starts setup again. */ }
}
