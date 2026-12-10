import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Archive, ArrowLeft, ArrowUp, Bot, CalendarDays, Check, ChevronDown, ChevronRight, CircleDot, CircleHelp, Clock, CalendarRange, Flag, Folder, FolderTree, GitBranch, LayoutGrid, List, ListChecks, LoaderCircle, MessageSquare, Network, PanelLeft, PanelRight, Plus, RotateCcw, Search, Settings, Sparkles, Sun, TriangleAlert, User, UserCheck, Users, Workflow, X, ArrowUpRight, SlidersHorizontal, Wrench, Cpu, FileText } from 'lucide-react'
import { Button } from '../../../packages/overlay-ui/src/components/ui/button'
import { Textarea } from '../../../packages/overlay-ui/src/components/ui/textarea'
import { Switch } from '../../../packages/overlay-ui/src/components/ui/switch'
import { Select } from '../../../packages/overlay-ui/src/components/primitives/Select'
import { SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '../../../packages/overlay-ui/src/components/ui/sidebar'
import { Toaster, toast } from '../../../packages/overlay-ui/src/components/ui/sonner'
import { DoubleSidebar } from '../../../packages/overlay-shell-react/src/sidebar/DoubleSidebar'
import { ShellAdapterProvider } from '../../../packages/overlay-shell-react/src/adapter'
import { OverlayMark } from '../../../packages/overlay-ui/src/components/orb/OverlayMark'
import { Creature } from '../../../src/components/orb/Creature'

type Scope = 'workspace' | 'personal'
type Status = 'proposed' | 'review' | 'progress' | 'todo'
type AgentId = 'overlay' | 'atlas' | 'ledger' | 'quill' | 'scout'
type Owner = AgentId | 'me' | null
type Task = {
  id: string; scope: Scope; title: string; status: Status; owner: Owner; parent?: string; due?: string
  startsAt?: string; startsLong?: string; why?: string; proposedAt?: string; approved?: boolean; objective?: string; doneWhen?: string[]; thread?: string; working?: boolean; mine?: boolean
}

const AGENTS: Record<AgentId, { name: string; role: string; about: string; shape?: string; color?: string; isDefault?: boolean; scope: Scope[]; instructions: string }> = {
  overlay: { name: 'Overlay', role: 'Workspace chief of staff', about: 'Your chief of staff. Plans the work, delegates to your team and keeps everything moving.', isDefault: true, scope: ['workspace', 'personal'], instructions: 'Keep the Q4 launch on schedule. Watch dates and dependencies across the team, and tell me early when something will slip.' },
  atlas: { name: 'Atlas', role: 'Engineering', about: 'Ships fixes to the website and keeps the build green.', shape: 'hexagon', color: '#4f9a6a', scope: ['workspace'], instructions: 'Own the marketing site. Fix layout bugs, ship behind flags and confirm every fix is live.' },
  ledger: { name: 'Ledger', role: 'Finance', about: 'Models revenue and keeps billing tidy.', shape: 'squircle', color: '#8f6fd1', scope: ['workspace'], instructions: 'Model the revenue impact of pricing changes and keep billing records clean.' },
  quill: { name: 'Quill', role: 'Writing', about: 'Drafts launch posts, help articles and emails.', shape: 'droplet', color: '#d98b4a', scope: ['workspace'], instructions: 'Write our launch posts, help center articles and customer emails in plain language.' },
  scout: { name: 'Scout', role: 'Customer research', about: 'Reads calls and tickets and finds what customers need.', shape: 'circle', color: '#7c8fc4', scope: ['workspace'], instructions: 'Collect what customers say on calls and in tickets. Make sure every customer who raised a problem hears back.' },
}

const INITIAL: Task[] = [
  { id: 'followup-objections', scope: 'workspace', title: 'Reply to the 3 customers who asked for a Business trial', status: 'proposed', owner: 'scout', parent: 'Q4 customer research', thread: 'Daily check-in', proposedAt: '9:02 AM',
    why: 'Three of the 30 sales calls asked for a Business trial. None of them has had a reply in 6 days.', objective: 'Each of the three customers gets a short reply with a trial link, and the replies are logged in Q4 customer research.', doneWhen: ['Three replies drafted for your review', 'Trial links created'] },
  { id: 'help-center', scope: 'workspace', title: 'Update help center prices before the launch post goes out', status: 'proposed', owner: 'quill', parent: 'Launch the new homepage', thread: 'Daily check-in', proposedAt: '9:00 AM',
    why: 'The launch post links to four help center articles that still show the old prices.', objective: 'Every help center article linked from the launch post shows the new prices.', doneWhen: ['Four articles updated', 'Links checked from the launch post'] },
  { id: 'walkthrough', scope: 'workspace', title: 'Move the walkthrough recording to Dec 11', status: 'proposed', owner: 'overlay', parent: 'Launch the new homepage', thread: 'Daily check-in', proposedAt: '9:03 AM',
    why: 'The homepage now launches Dec 12, but the walkthrough is due Dec 13, a day after it should be live.', objective: 'The walkthrough is recorded and on the homepage by launch day.', doneWhen: ['Due date moved to Dec 11', 'Owner told about the new date'] },
  { id: 'launch-post', scope: 'workspace', title: 'Write the launch announcement post', status: 'review', owner: 'quill', parent: 'Launch the new homepage', due: 'Dec 12', thread: 'Launch announcement draft', mine: true },
  { id: 'research', scope: 'workspace', title: 'Q4 customer research', status: 'progress', owner: 'scout', due: 'Jan 3', thread: 'Q4 customer research', working: true },
  { id: 'pricing-table', scope: 'workspace', title: 'Fix the pricing table layout on small screens', status: 'progress', owner: 'atlas', parent: 'Launch the new homepage', due: 'Dec 15', thread: 'Pricing table on small screens', working: true },
  { id: 'check-fix', scope: 'workspace', title: 'Check that the pricing table fix is live on mobile', status: 'todo', owner: 'atlas', parent: 'Launch the new homepage', startsAt: 'Fri 9:00 AM', startsLong: 'Fri, Dec 12, 9:00 AM', thread: 'Pricing table on small screens',
    objective: 'Open the homepage on a phone after the flag turns on and confirm the pricing table fits.' },
  { id: 'billing', scope: 'workspace', title: 'Billing cleanup', status: 'todo', owner: null, due: 'Jan 1' },
  { id: 'investor-prep', scope: 'personal', title: 'Prepare a one-page brief for Thursday’s investor call', status: 'proposed', owner: 'overlay', thread: 'Daily check-in', proposedAt: '9:00 AM',
    why: 'Your calendar has an investor call on Thursday and there is no prep note yet.', objective: 'A one-page note with this month’s numbers, open questions and the ask.', doneWhen: ['Numbers from the latest dashboard', 'Three likely questions with answers'] },
  { id: 'domain', scope: 'personal', title: 'Remind me to renew overlay.works', status: 'todo', owner: 'overlay', startsAt: 'Mon 9:00 AM', startsLong: 'Mon, Dec 15, 9:00 AM', thread: 'Domains and renewals', mine: true,
    objective: 'Message me on Monday with the renewal link and the price.' },
  { id: 'interview', scope: 'personal', title: 'Draft interview questions for churned customers', status: 'todo', owner: 'me', due: 'Dec 16', mine: true },
]

const GROUPS: Array<{ status: Status; label: string }> = [
  { status: 'proposed', label: 'Proposed' }, { status: 'review', label: 'In review' }, { status: 'progress', label: 'In progress' }, { status: 'todo', label: 'Todo' },
]

function StatusIcon({ status, size = 16 }: { status: Status; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" className={'status-icon st-' + status} aria-hidden>
    {status === 'proposed'
      ? <><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.2 2.2" /><circle cx="8" cy="8" r="2" fill="currentColor" /></>
      : <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />}
    {status === 'progress' ? <path d="M8 4a4 4 0 0 1 0 8Z" fill="currentColor" /> : null}
    {status === 'review' ? <path d="M8 4a4 4 0 0 1 0 8a4 4 0 0 1 0-8Z" fill="currentColor" /> : null}
  </svg>
}
function AgentAvatar({ id, size = 20 }: { id: AgentId; size?: number }) {
  const a = AGENTS[id]
  return a.isDefault ? <OverlayMark size={size} /> : <Creature size={size} shape={a.shape} color={a.color} animated={false} />
}
function Person({ owner, size = 20 }: { owner: Owner; size?: number }) {
  if (owner === 'me') return <span className="initials" style={{ width: size, height: size }}>DL</span>
  if (owner) return <AgentAvatar id={owner} size={size} />
  return <span className="unassigned" style={{ width: size, height: size }} />
}
const ownerName = (owner: Owner) => owner === 'me' ? 'Divyansh' : owner ? AGENTS[owner].name : null

type CheckIn = { day: string; time: string; tools: number; intro: string; bullets: string[]; items: Array<{ kind: 'Proposed' | 'Scheduled' | 'Updated'; taskId: string; text: string }> }
const CHECK_INS: Partial<Record<AgentId, CheckIn[]>> & Record<'overlay-personal', CheckIn[]> = {
  scout: [
    { day: 'TUE, DEC 9, 2026', time: '9:01 AM', tools: 4, intro: 'Morning check-in. Moved Q4 customer research forward:', bullets: ['Tagged 12 new call notes by theme.', 'Pricing objections are now the top theme, with 9 mentions.'], items: [] },
    { day: 'WED, DEC 10, 2026', time: '9:02 AM', tools: 6, intro: 'Morning check-in. One thing needs you:', bullets: ['Three customers asked for a Business trial on calls last week and nobody has replied yet. I’d like to reply to them.', 'Research is on track for Jan 3.'], items: [{ kind: 'Proposed', taskId: 'followup-objections', text: 'Reply to the 3 customers who asked for a Business trial' }, { kind: 'Updated', taskId: 'research', text: 'Q4 customer research' }] },
  ],
  quill: [
    { day: 'WED, DEC 10, 2026', time: '9:00 AM', tools: 5, intro: 'Morning check-in. The launch post is waiting for your review, and I found a problem with it:', bullets: ['It links to four help center articles that still show the old prices.'], items: [{ kind: 'Proposed', taskId: 'help-center', text: 'Update help center prices before the launch post goes out' }] },
  ],
  atlas: [
    { day: 'WED, DEC 10, 2026', time: '9:00 AM', tools: 3, intro: 'Morning check-in. The pricing table fix is merged and waiting for the launch flag.', bullets: ['I’ll check it on mobile once the flag is on.'], items: [{ kind: 'Scheduled', taskId: 'check-fix', text: 'Check that the pricing table fix is live on mobile · Fri 9:00 AM' }] },
  ],
  ledger: [
    { day: 'MON, DEC 8, 2026', time: '9:00 AM', tools: 2, intro: 'Morning check-in. Finished the revenue model for the Business price change and attached it to the task.', bullets: [], items: [] },
  ],
  overlay: [
    { day: 'WED, DEC 10, 2026', time: '9:03 AM', tools: 8, intro: 'Morning check-in across the launch. One date doesn’t line up:', bullets: ['The homepage launches Dec 12, but the walkthrough is due Dec 13.', 'Everything else is on track. Scout and Quill each proposed a task.'], items: [{ kind: 'Proposed', taskId: 'walkthrough', text: 'Move the walkthrough recording to Dec 11' }] },
  ],
  'overlay-personal': [
    { day: 'WED, DEC 10, 2026', time: '9:00 AM', tools: 3, intro: 'Morning check-in. Your investor call is Thursday and there’s no prep note yet.', bullets: [], items: [{ kind: 'Proposed', taskId: 'investor-prep', text: 'Prepare a one-page brief for Thursday’s investor call' }, { kind: 'Scheduled', taskId: 'domain', text: 'Remind me to renew overlay.works · Mon 9:00 AM' }] },
  ],
}

const EMPLOYEE_PROMPT = 'You are {name}, an AI employee at {workspace}. The instructions below are your job. Own their outcomes the way a good employee would: keep your tasks up to date, follow up without being asked, and tell people when you’re blocked. To follow up later, create a task assigned to yourself that starts at a set time. For recurring work, create an automation. When you want to do something nobody asked for, propose it as a task. Don’t act on it until someone approves it.'
const TIMES = ['7:00 AM', '8:00 AM', '9:00 AM', '10:00 AM', '12:00 PM', '5:00 PM']

function App() {
  const [dark, setDark] = React.useState(true)
  const [scope, setScope] = React.useState<Scope>('workspace')
  const [page, setPage] = React.useState<'work' | 'agents'>('work')
  const [collapsed, setCollapsed] = React.useState(false)
  const [sidebarOpen, setSidebarOpen] = React.useState(false)
  const [tasks, setTasks] = React.useState<Task[]>(INITIAL)
  const [openId, setOpenId] = React.useState<string | null>('followup-objections')
  const [dismissing, setDismissing] = React.useState(false)
  const [reason, setReason] = React.useState('')
  const [draft, setDraft] = React.useState('')
  const [agent, setAgent] = React.useState<AgentId>('scout')
  const [agentPanel, setAgentPanel] = React.useState(true)
  const [panelView, setPanelView] = React.useState<'main' | 'instructions' | 'checkin'>('main')
  const [checkIn, setCheckIn] = React.useState<Record<AgentId, { on: boolean; time: string }>>({ overlay: { on: true, time: '9:00 AM' }, atlas: { on: true, time: '9:00 AM' }, ledger: { on: true, time: '9:00 AM' }, quill: { on: true, time: '9:00 AM' }, scout: { on: true, time: '9:00 AM' } })
  React.useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])

  const scoped = tasks.filter(t => t.scope === scope)
  const open = openId ? scoped.find(t => t.id === openId) ?? null : null
  const proposals = scoped.filter(t => t.status === 'proposed')
  const unchanged = (what: string) => toast(`${what} is unchanged in this proposal`)
  const scopeLabel = scope === 'workspace' ? 'Workspace' : 'Personal'
  const agentsInScope = (Object.keys(AGENTS) as AgentId[]).filter(id => AGENTS[id].scope.includes(scope))

  function changeScope(next: Scope) {
    setScope(next); setDismissing(false); setPanelView('main')
    setOpenId(next === 'workspace' ? 'followup-objections' : 'investor-prep')
    setAgent(next === 'workspace' ? 'scout' : 'overlay')
  }
  function openTask(id: string) {
    setPage('work'); setOpenId(id); setDismissing(false); setReason(''); setSidebarOpen(false)
  }
  function openAgent(id: AgentId) {
    setPage('agents'); setAgent(id); setPanelView('main'); setSidebarOpen(false); if (window.innerWidth < 768) setAgentPanel(false)
  }
  function approve(task: Task) {
    setTasks(ts => ts.map(t => t.id === task.id ? { ...t, status: 'todo', working: true, approved: true, thread: t.title } : t))
    toast(`Approved. ${ownerName(task.owner)} is starting.`, { description: task.title })
  }
  function dismiss(task: Task) {
    const before = tasks
    setTasks(ts => ts.filter(t => t.id !== task.id))
    setDismissing(false); setReason('')
    const next = scoped.find(t => t.status === 'proposed' && t.id !== task.id)
    setOpenId(next?.id ?? null)
    toast('Proposal dismissed', { description: reason.trim() ? `${ownerName(task.owner)} will remember: “${reason.trim()}”` : `${ownerName(task.owner)} will remember you passed on this.`, action: { label: 'Undo', onClick: () => { setTasks(before); setOpenId(task.id) } } })
  }
  function reset() {
    setTasks(INITIAL); setScope('workspace'); setPage('work'); setOpenId('followup-objections'); setDismissing(false); setReason(''); setDraft(''); setAgent('scout'); setAgentPanel(true); setPanelView('main'); setCollapsed(false)
  }

  function renderSection(id: string) {
    const rows = scoped.filter(t => id.endsWith('needs-you') ? (t.status === 'proposed' || t.status === 'review') : id.endsWith('mine') ? t.mine : true)
    return <SidebarMenuSub className="ml-0 border-l-0 pl-0">{rows.map(t => <SidebarMenuSubItem key={t.id}>
      <SidebarMenuSubButton isActive={page === 'work' && openId === t.id} onClick={() => openTask(t.id)} className="h-8 gap-2.5 text-sm"><StatusIcon status={t.status} size={14} /><span className="flex-1 truncate">{t.title}</span></SidebarMenuSubButton>
    </SidebarMenuSubItem>)}</SidebarMenuSub>
  }

  const agentsPanel = <div className="agents-panel">
    <button type="button" className={'agent-hero' + (agent === 'overlay' ? ' active' : '')} onClick={() => openAgent('overlay')}><OverlayMark size={30} /><span>Overlay</span></button>
    {agent === 'overlay' ? <AgentThreads id="overlay" /> : null}
    {agentsInScope.filter(id => id !== 'overlay').map(id => <div key={id}>
      <button type="button" className={'agent-row' + (agent === id ? ' active' : '')} onClick={() => openAgent(id)}>
        <AgentAvatar id={id} size={22} />
        <span className="agent-row-text"><span>{AGENTS[id].name}</span>{proposals.some(t => t.owner === id) ? <small className="needs">1 proposal</small> : scoped.some(t => t.owner === id && t.working) ? <small>{scoped.filter(t => t.owner === id && t.working).length} working</small> : null}</span>
        {agent === id ? <ChevronDown size={14} className="muted" /> : <ChevronRight size={14} className="muted" />}
      </button>
      {agent === id ? <AgentThreads id={id} /> : null}
    </div>)}
  </div>

  function AgentThreads({ id }: { id: AgentId }) {
    const others = id === 'scout' ? ['Q4 customer research'] : id === 'atlas' ? ['Pricing table on small screens'] : id === 'quill' ? ['Launch announcement draft'] : id === 'ledger' ? ['Business price revenue model'] : scope === 'personal' ? ['Domains and renewals'] : ['Plan the Q4 launch']
    return <div className="agent-threads">
      <button type="button" className="thread-row active"><Clock size={13} className="muted" /><span>Daily check-in</span></button>
      {others.map(o => <button type="button" key={o} className="thread-row" onClick={() => unchanged('Other threads')}><Check size={13} className="muted" /><span>{o}</span></button>)}
    </div>
  }

  const checkIns = (agent === 'overlay' && scope === 'personal' ? CHECK_INS['overlay-personal'] : CHECK_INS[agent]) ?? []
  const a = AGENTS[agent]
  const ci = checkIn[agent]

  const workMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={() => { if (window.innerWidth < 768) { setCollapsed(false); setSidebarOpen(!sidebarOpen) } else setCollapsed(!collapsed) }}><PanelLeft size={16} /></Button>
      <span className="crumb">{scopeLabel}</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb">Work</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb-current">List</span>
      <span className="header-meta">{scoped.length} open</span>
      <span className="flex-1" />
      <Button variant="ghost" size="icon-sm" aria-label="Search tasks" onClick={() => unchanged('Search')}><Search size={16} /></Button>
    </header>
    <div className="work-body">
      <div className="work-list" role="table" aria-label="Tasks">
        {GROUPS.map(g => {
          const rows = scoped.filter(t => t.status === g.status)
          if (!rows.length) return null
          return <section key={g.status}>
            <div className="group-head"><ChevronDown size={14} /><StatusIcon status={g.status} size={14} /><span>{g.label}</span><span className="group-count">{rows.length}</span>{g.status === 'proposed' ? <span className="group-hint">Agents want to do these. Approve to start them.</span> : null}</div>
            {rows.map(t => <div key={t.id} role="row" className={'work-row' + (openId === t.id ? ' selected' : '')} onClick={() => openTask(t.id)}>
              <StatusIcon status={t.status} size={15} />
              <span className="row-title">{t.title}</span>
              <span className="row-meta">
                {t.status === 'review' ? <span className="review-pill">Ready for review</span> : null}
                {t.parent ? <span className="parent">{t.parent}</span> : null}
                {t.startsAt ? <span className="starts"><Clock size={12} />{t.startsAt}</span> : t.due ? <span className="due">{t.due}</span> : null}
                <Person owner={t.owner} />
              </span>
            </div>)}
          </section>
        })}
      </div>
    </div>
    <div className="composer-wrap">
      <div className="composer" data-slot="prompt-input">
        <Textarea rows={1} aria-label="Describe a task" placeholder="Describe a task" value={draft} onChange={e => setDraft(e.target.value)} />
        <div className="composer-footer">
          <Button variant="ghost" size="icon" className="composer-icon" aria-label="Add file, note, chat or link" onClick={() => unchanged('Context')}><Plus size={16} /></Button>
          <Button variant="ghost" size="sm" className="chip" onClick={() => unchanged('Assignee')} aria-label="Assignee"><User size={14} /><span className="chip-label">Assignee</span></Button>
          <Button variant="ghost" size="sm" className="chip" onClick={() => unchanged('Schedule')}><CalendarDays size={14} /><span className="chip-label">Schedule</span></Button>
          <Button variant="ghost" size="sm" className="chip chip-optional" onClick={() => unchanged('Depends on')}><GitBranch size={14} /><span className="chip-label">Depends on</span></Button>
          <Button variant="ghost" size="icon" className="composer-icon" aria-label="Task settings" onClick={() => unchanged('Task settings')}><Settings size={15} /></Button>
          <span className="flex-1" />
          <Button variant="primary" size="icon" className="send" aria-label="Add task" disabled={!draft.trim()} onClick={() => { toast('Task added', { description: draft.trim() }); setDraft('') }}><ArrowUp size={17} strokeWidth={2} /></Button>
        </div>
      </div>
    </div>
  </div>

  const taskPanel = open ? <aside data-slot="app-screen-right-panel" data-mode="docked" className="task-panel" aria-label="Task details">
    <header className="panel-header">
      <span className="panel-title">{open.title}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Members" onClick={() => unchanged('Members')}><Users size={16} /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Archive task" onClick={() => unchanged('Archive')}><Archive size={16} /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Close task" onClick={() => setOpenId(null)}><X size={16} /></Button>
    </header>
    <div className="panel-body">
      <dl className="props">
        <dt><CircleDot size={15} />Status</dt><dd><StatusIcon status={open.status} size={15} />{GROUPS.find(g => g.status === open.status)!.label}</dd>
        <dt><User size={15} />Owner</dt><dd><Person owner={open.owner} size={18} />{ownerName(open.owner) ?? <span className="muted">None</span>}</dd>
        <dt><MessageSquare size={15} />Thread</dt><dd>{open.status === 'proposed' ? <span className="muted">Starts when you approve</span>
          : open.startsAt ? <span className="muted">Starts {open.startsAt} in “{open.thread}”</span>
          : open.thread && open.owner && open.owner !== 'me' ? <Button variant="ghost" size="sm" className="thread-link" onClick={() => openAgent(open.owner as AgentId)}>
            <span className="thread-link-title">{open.thread}</span>
            <span className="thread-state">{open.working ? <><LoaderCircle size={12} className="spin" />Working</> : <><Check size={12} />Finished · 10m</>}</span>
            <ArrowUpRight size={14} className="thread-arrow" />
          </Button> : <span className="muted">None</span>}</dd>
        <dt><UserCheck size={15} />Reviewer</dt><dd><span className="initials" style={{ width: 18, height: 18 }}>DL</span>Divyansh</dd>
        <dt><Flag size={15} />Priority</dt><dd><span className="bars"><i /><i /><i className="off" /></span>Medium</dd>
        <dt><CalendarDays size={15} />Dates</dt><dd>{open.startsLong ? <span className="starts-long"><Clock size={13} />Starts {open.startsLong}</span> : open.due ? <span>Due {open.due}</span> : <span className="muted">No dates</span>}</dd>
        <dt><FolderTree size={15} />Inside</dt><dd>{open.parent ?? <span className="muted">Not inside another task</span>}</dd>
        <dt><TriangleAlert size={15} />Blocked</dt><dd><span className="toggle" /></dd>
      </dl>
      {open.status === 'proposed' ? <div className="proposal-card">
        <p className="proposal-title"><Person owner={open.owner} size={18} />{ownerName(open.owner)} proposed this</p>
        <p className="proposal-why">{open.why}</p>
        <p className="proposal-source">From the <Button variant="ghost" size="sm" className="inline-link" onClick={() => openAgent(open.owner as AgentId)}>daily check-in</Button> · Today, {open.proposedAt}</p>
        {dismissing ? <div className="dismiss-box">
          <Textarea rows={2} autoFocus aria-label="Why not" placeholder={`Why not? Optional, and ${ownerName(open.owner)} will remember it.`} value={reason} onChange={e => setReason(e.target.value)} />
          <div className="proposal-actions"><Button variant="secondary" size="sm" onClick={() => dismiss(open)}>Dismiss</Button><Button variant="ghost" size="sm" onClick={() => { setDismissing(false); setReason('') }}>Cancel</Button></div>
        </div> : <div className="proposal-actions">
          <Button variant="secondary" size="sm" onClick={() => approve(open)}>Approve</Button>
          <Button variant="ghost" size="sm" onClick={() => setDismissing(true)}>Dismiss</Button>
          <span className="flex-1" />
          <span className="proposal-note">Edit anything above before approving</span>
        </div>}
      </div> : null}
      {open.startsAt ? <div className="scheduled-card">
        <p className="proposal-title"><Clock size={15} />{ownerName(open.owner)} scheduled this follow-up</p>
        <p className="proposal-why">It starts on its own at {open.startsLong} and continues in the “{open.thread}” thread.</p>
        <div className="proposal-actions"><Button variant="secondary" size="sm" onClick={() => toast(`${ownerName(open.owner)} is starting now`)}>Start now</Button><Button variant="ghost" size="sm" onClick={() => unchanged('Change time')}>Change time</Button></div>
      </div> : null}
      {open.status === 'review' ? <div className="review-card">
        <p className="review-title"><StatusIcon status="review" size={15} />Waiting for your review</p>
        <p className="review-copy">“{open.title}” is ready. Approve it to mark it done, or send it back to keep working.</p>
        <div className="review-actions"><Button variant="secondary" size="sm" onClick={() => unchanged('Approve')}>Approve</Button><Button variant="ghost" size="sm" onClick={() => unchanged('Request changes')}>Request changes</Button></div>
      </div> : null}
      <section className="peek-section"><div className="section-head"><h3>Objective</h3><span>The outcome, not the steps</span></div>{open.objective ? <p className="body-copy">{open.objective}</p> : <p className="placeholder">Describe what a good result looks like. Markdown works.</p>}</section>
      <section className="peek-section"><div className="section-head"><h3>Done when</h3></div>{open.doneWhen?.length ? <ul className="done-list">{open.doneWhen.map(d => <li key={d}><span className="box" />{d}</li>)}</ul> : <p className="placeholder check"><span className="box" />Add a condition</p>}</section>
      <section className="peek-section"><div className="section-head"><h3>Activity</h3></div><ol className="activity">
        {open.status === 'proposed' ? <li><strong>{ownerName(open.owner)}</strong> proposed this during the daily check-in <span>{open.proposedAt}</span></li>
          : open.approved ? <><li><strong>{ownerName(open.owner)}</strong> proposed this during the daily check-in <span>{open.proposedAt}</span></li><li><strong>You</strong> approved this <span>Now</span></li><li><strong>{ownerName(open.owner)}</strong> started working <span>Now</span></li></>
          : open.startsAt ? <><li><strong>{ownerName(open.owner)}</strong> created this follow-up and assigned it to itself <span>Today</span></li><li><strong>{ownerName(open.owner)}</strong> set it to start {open.startsLong} <span>Today</span></li></>
          : <><li><strong>You</strong> created this task <span>2d</span></li><li><strong>{ownerName(open.owner) ?? 'You'}</strong> moved this to {GROUPS.find(g => g.status === open.status)!.label} <span>1h</span></li></>}
      </ol></section>
    </div>
  </aside> : null

  const agentsMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={() => { if (window.innerWidth < 768) { setCollapsed(false); setSidebarOpen(!sidebarOpen) } else setCollapsed(!collapsed) }}><PanelLeft size={16} /></Button>
      <span className="crumb">{scopeLabel}</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb">Agents</span><ChevronRight size={13} className="crumb-sep" />
      <span className="crumb crumb-agent"><AgentAvatar id={agent} size={16} />{a.name}</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb-current">Daily check-in</span>
      <span className="flex-1" />
      <Button variant="ghost" size="icon-sm" aria-label="Agent details" aria-pressed={agentPanel} onClick={() => setAgentPanel(!agentPanel)}><PanelRight size={16} /></Button>
    </header>
    <div className="thread-body">
      <div className="thread-col">
        {!ci.on ? <p className="thread-note">Daily check-in is off. {a.name} only works when someone asks.</p> : null}
        {checkIns.map(c => <div key={c.day}>
          <p className="day-divider">{c.day}</p>
          <div className="msg">
            <div className="msg-avatar"><AgentAvatar id={agent} size={22} /></div>
            <div className="msg-body">
              <p className="msg-head"><strong>{a.name}</strong><span>{c.time}</span></p>
              <p className="msg-worked">Worked, called {c.tools} tools <ChevronRight size={12} /></p>
              <p>{c.intro}</p>
              {c.bullets.length ? <ul>{c.bullets.map(b => <li key={b}>{b}</li>)}</ul> : null}
              {c.items.length ? <div className="task-refs">{c.items.map(it => <button type="button" key={it.taskId + it.kind} className="task-ref" onClick={() => openTask(it.taskId)}>
                {it.kind === 'Proposed' ? <StatusIcon status="proposed" size={14} /> : it.kind === 'Scheduled' ? <Clock size={14} className="muted" /> : <StatusIcon status="progress" size={14} />}
                <span className="task-ref-kind">{it.kind}</span><span className="task-ref-title">{it.text}</span><ArrowUpRight size={13} className="muted" />
              </button>)}</div> : null}
            </div>
          </div>
        </div>)}
        <p className="quiet-note">Days with nothing to report send no message.</p>
      </div>
    </div>
    <div className="composer-wrap">
      <div className="composer composer-chat" data-slot="prompt-input">
        <Button variant="ghost" size="icon" className="composer-icon" aria-label="Add" onClick={() => unchanged('Attachments')}><Plus size={16} /></Button>
        <Textarea rows={1} aria-label="Message" placeholder={`Message ${a.name}`} value={draft} onChange={e => setDraft(e.target.value)} />
        <Button variant="primary" size="icon" className="send" aria-label="Send" disabled={!draft.trim()} onClick={() => { toast(`Sent to ${a.name}`); setDraft('') }}><ArrowUp size={17} strokeWidth={2} /></Button>
      </div>
    </div>
  </div>

  const agentDetails = agentPanel ? <aside data-slot="app-screen-right-panel" data-mode="docked" className="task-panel agent-panel" aria-label="Agent details">
    <header className="panel-header">
      {panelView !== 'main' ? <Button variant="ghost" size="icon-sm" aria-label="Back" onClick={() => setPanelView('main')}><ArrowLeft size={16} /></Button> : null}
      <span className="panel-title">{panelView === 'main' ? a.name : panelView === 'instructions' ? 'Instructions' : 'Daily check-in'}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Close agent details" onClick={() => setAgentPanel(false)}><X size={16} /></Button>
    </header>
    <div className="panel-body">
      {panelView === 'main' ? <>
        <div className="agent-card"><AgentAvatar id={agent} size={48} /><h2>{a.name}</h2><p className="agent-role">{a.isDefault && scope === 'personal' ? 'Chief of staff' : a.role}</p><p className="agent-about">{a.about}</p></div>
        <div className="setting-rows">
          <button type="button" className="setting-row" onClick={() => unchanged('Model')}><Cpu size={15} /><span>Model</span><em>Claude Opus 5.5</em><ChevronRight size={14} /></button>
          <button type="button" className="setting-row" onClick={() => setPanelView('instructions')}><FileText size={15} /><span>Instructions</span><em>Set</em><ChevronRight size={14} /></button>
          <button type="button" className="setting-row" onClick={() => unchanged('Tools')}><Wrench size={15} /><span>Tools</span><em>12 on</em><ChevronRight size={14} /></button>
          <button type="button" className="setting-row" onClick={() => setPanelView('checkin')}><Clock size={15} /><span>Daily check-in</span><em>{ci.on ? ci.time : 'Off'}</em><ChevronRight size={14} /></button>
          <button type="button" className="setting-row" onClick={() => unchanged('Advanced')}><SlidersHorizontal size={15} /><span>Advanced</span><em>Ask</em><ChevronRight size={14} /></button>
        </div>
      </> : panelView === 'instructions' ? <>
        <p className="setting-help">{a.name}’s job. It owns these outcomes and follows up without being asked.</p>
        <div className="instructions-box">{a.instructions}</div>
        <details className="employee-prompt">
          <summary><Sparkles size={14} />What every agent is told</summary>
          <p>{EMPLOYEE_PROMPT.replace('{name}', a.name).replace('{workspace}', scope === 'workspace' ? 'Northwind' : 'your personal space')}</p>
        </details>
      </> : <>
        <div className="switch-row">
          <div><p className="switch-title">Check in every day</p><p className="setting-help">{a.name} reviews its instructions, tasks and threads, then updates tasks, schedules follow-ups or proposes up to 3 tasks.</p></div>
          <Switch aria-label="Check in every day" checked={ci.on} onCheckedChange={on => setCheckIn(c => ({ ...c, [agent]: { ...c[agent], on } }))} />
        </div>
        <div className={'time-row' + (ci.on ? '' : ' disabled')}>
          <span>Time</span>
          <Select aria-label="Check-in time" disabled={!ci.on} value={ci.time} onChange={e => setCheckIn(c => ({ ...c, [agent]: { ...c[agent], time: e.target.value } }))}>
            {TIMES.map(t => <option key={t} value={t}>{t}</option>)}
          </Select>
        </div>
        <p className="setting-help">In your time zone, Pacific Time. Proposals show up in Work under Proposed. Quiet days send nothing.</p>
        <p className="setting-help last-run">Last check-in: today at {checkIns.at(-1)?.time ?? '9:00 AM'}</p>
      </>}
    </div>
  </aside> : null

  return <ShellAdapterProvider value={{ Link: (p) => <a {...p} />, rememberScope: s => changeScope(s as Scope) }}>
    <div className="preview-bar"><span>Design preview <span className="preview-muted">/ Proactive agents: proposed tasks, scheduled follow-ups, daily check-in</span></span><div>
      <Button variant="ghost" size="icon-sm" aria-label="Reset preview" onClick={reset}><RotateCcw size={14} /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Toggle theme" onClick={() => setDark(!dark)}><Sun size={15} /></Button>
    </div></div>
    <div data-app-shell className={'shell' + (sidebarOpen ? ' sidebar-open' : '')}>
      <div className="workspace-navigation">
        <DoubleSidebar
          brand={<OverlayMark size={24} />}
          railBrand={<OverlayMark size={24} />}
          title={page === 'work' ? 'Work' : 'Agents'}
          themePreset={dark ? 'default-dark' : 'default-light'}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          resizable
          keyboardShortcut
          panelKind={page === 'work' ? 'work' : 'agents'}
          scope={scope}
          panelNav={page === 'work' ? {
            activeId: scope,
            activeChildId: `${scope}:list`,
            onSelect: id => {
              if (id === 'personal' || id === 'workspace') changeScope(id)
              else if (!id.endsWith(':list')) unchanged('Other views')
            },
            items: (['personal', 'workspace'] as const).map(s => ({ id: s, label: s === 'personal' ? 'Personal' : 'Workspace', children: [
              { id: `${s}:list`, label: 'List', icon: List },
              { id: `${s}:board`, label: 'Board', icon: LayoutGrid },
              { id: `${s}:timeline`, label: 'Timeline', icon: CalendarRange },
              { id: `${s}:organization`, label: 'Organization', icon: Network },
            ] })),
          } : undefined}
          sectionRows={page === 'work' ? [{ id: `${scope}:needs-you`, label: 'Needs you', badgeCount: proposals.length + scoped.filter(t => t.status === 'review').length }, { id: `${scope}:mine`, label: 'Assigned to me' }, { id: `${scope}:all`, label: 'Everything' }] : undefined}
          renderSection={renderSection}
          onSearch={() => unchanged('Search')}
          items={[
            { id: 'agents', label: 'Agents', icon: Bot, active: page === 'agents', onSelect: () => openAgent(scope === 'workspace' ? 'scout' : 'overlay') },
            { id: 'chats', label: 'Chats', icon: MessageSquare, onSelect: () => unchanged('Chats') },
            { id: 'work', label: 'Work', icon: ListChecks, active: page === 'work', onSelect: () => { setPage('work'); setSidebarOpen(false) } },
            { id: 'files', label: 'Files', icon: Folder, onSelect: () => unchanged('Files') },
            { id: 'automations', label: 'Automations', icon: Workflow, onSelect: () => unchanged('Automations') },
          ]}
          footerItems={[
            { id: 'theme', label: 'Toggle theme', icon: Sun, onSelect: () => setDark(!dark) },
            { id: 'help', label: 'Help', icon: CircleHelp, onSelect: () => unchanged('Help') },
            { id: 'settings', label: 'Settings', icon: Settings, onSelect: () => unchanged('Settings') },
          ]}
          account={<Button variant="ghost" size="icon" className="account-avatar" aria-label="Workspace and account" onClick={() => unchanged('Account')}>DL</Button>}
        >{page === 'agents' ? agentsPanel : null}</DoubleSidebar>
        <Button className="mobile-sidebar-close" variant="ghost" size="icon-sm" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)}><X size={16} /></Button>
      </div>
      <main className="app-main">
        <div data-slot="app-screen-shell" className="screen-shell">
          <div data-slot="app-screen-layout" className="screen-layout">
            {page === 'work' ? <>{workMain}{taskPanel}</> : <>{agentsMain}{agentDetails}</>}
          </div>
        </div>
      </main>
    </div>
    <Toaster theme={dark ? 'dark' : 'light'} visibleToasts={3} />
  </ShellAdapterProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
