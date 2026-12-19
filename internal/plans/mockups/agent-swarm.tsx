import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Archive, ArrowUp, ArrowUpRight, AtSign, Bot, CalendarDays, CalendarRange, Check, ChevronDown, ChevronRight, CircleDot, CircleHelp, Clock, Cpu, Folder, FolderTree, LayoutGrid, List, ListChecks, LoaderCircle, Mail, MessageSquare, Network, PanelLeft, PanelRight, Plus, Repeat, RotateCcw, Search, Settings, Sun, User, UserCheck, Users, Workflow, X } from 'lucide-react'
import { Button } from '../../../packages/overlay-ui/src/components/ui/button'
import { Textarea } from '../../../packages/overlay-ui/src/components/ui/textarea'
import { SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '../../../packages/overlay-ui/src/components/ui/sidebar'
import { Toaster, toast } from '../../../packages/overlay-ui/src/components/ui/sonner'
import { DoubleSidebar } from '../../../packages/overlay-shell-react/src/sidebar/DoubleSidebar'
import { ShellAdapterProvider } from '../../../packages/overlay-shell-react/src/adapter'
import { OverlayMark } from '../../../packages/overlay-ui/src/components/orb/OverlayMark'
import { Creature } from '../../../src/components/orb/Creature'

type Scope = 'workspace' | 'personal'
type Day = 'today' | 'later'
type AgentId = 'overlay' | 'atlas' | 'quill' | 'postbox' | 'scout' | 'ledger' | 'reviewer' | 'sage' | 'planner' | 'inbox'
type Agent = { name: string; role: string; shape?: string; color?: string; isDefault?: boolean; chief?: boolean; scope: Scope; temporary?: boolean }

const AGENTS: Record<AgentId, Agent> = {
  overlay: { name: 'Overlay', role: 'Chief of staff', isDefault: true, chief: true, scope: 'workspace' },
  atlas: { name: 'Atlas', role: 'Engineering', shape: 'hexagon', color: '#4f9a6a', scope: 'workspace' },
  quill: { name: 'Quill', role: 'Writing', shape: 'droplet', color: '#d98b4a', scope: 'workspace' },
  postbox: { name: 'Postbox', role: 'Email', shape: 'pill', color: '#5b8fd6', scope: 'workspace' },
  scout: { name: 'Scout', role: 'Customer research', shape: 'circle', color: '#7c8fc4', scope: 'workspace' },
  ledger: { name: 'Ledger', role: 'Finance', shape: 'squircle', color: '#8f6fd1', scope: 'workspace' },
  reviewer: { name: 'Review checker', role: 'Checks the app against Apple’s review guidelines', shape: 'blob', color: '#6fa3a8', scope: 'workspace', temporary: true },
  sage: { name: 'Sage', role: 'Chief of staff', shape: 'blob', color: '#c9787a', chief: true, scope: 'personal' },
  planner: { name: 'Planner', role: 'Travel and errands', shape: 'squircle', color: '#b49a4a', scope: 'personal' },
  inbox: { name: 'Inbox', role: 'Your email', shape: 'pill', color: '#5f9ea0', scope: 'personal' },
}


let messageSeq = 0
const nextId = () => String(++messageSeq)

function Avatar({ id, size = 22, working = false }: { id: AgentId; size?: number; working?: boolean }) {
  const a = AGENTS[id]
  return a.isDefault ? <OverlayMark size={size} /> : <Creature size={size} shape={a.shape} color={a.color} animated={false} working={working} />
}
function Me({ size = 22 }: { size?: number }) { return <span className="initials" style={{ width: size, height: size }}>DL</span> }

/** Renders @Name as a mention chip. */
function Rich({ text }: { text: string }) {
  const names = Object.values(AGENTS).map(a => a.name).sort((a, b) => b.length - a.length)
  const re = new RegExp(`@(${names.map(n => n.replace(/ /g, '\\s')).join('|')})`, 'g')
  const out: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    out.push(text.slice(last, m.index)); out.push(<span key={m.index} className="mention">@{m[1]}</span>); last = m.index! + m[0].length
  }
  out.push(text.slice(last))
  return <>{out}</>
}

type Ref = { kind: 'Follow-up' | 'Review' | 'Assigned'; taskId: string; text: string; icon: 'clock' | 'mail' | 'review' | 'progress' }
type Msg =
  | { id: string; kind: 'user'; time: string; text: string }
  | { id: string; kind: 'agent'; author: AgentId; time: string; text: string; tools?: string[]; refs?: Ref[]; decision?: boolean; outro?: string }
  | { id: string; kind: 'system'; text: string; icon?: 'join' | 'clock' | 'mail' }
  | { id: string; kind: 'day'; text: string }

type Task = { id: string; scope: Scope; title: string; status: 'review' | 'progress' | 'todo' | 'done'; owner: AgentId; startsAt?: string; startsLong?: string; onEmail?: string; repeats?: boolean; objective: string; createdBy: AgentId }

const TASKS: Task[] = [
  { id: 'listing', scope: 'workspace', title: 'Write the App Store listing', status: 'review', owner: 'quill', createdBy: 'overlay', objective: 'Name, subtitle, description, keywords and captions for six screenshots, in plain language.' },
  { id: 'submit', scope: 'workspace', title: 'Build 1.0 from main and submit it to App Review', status: 'progress', owner: 'atlas', createdBy: 'overlay', objective: 'The current main build is in App Review with review notes and a working demo account.' },
  { id: 'email-watch', scope: 'workspace', title: 'Tell Atlas about App Store Connect emails', status: 'todo', owner: 'postbox', createdBy: 'overlay', onEmail: 'From App Store Connect', repeats: true, objective: 'Post every App Store Connect email about the iOS app in this thread and @mention Atlas.' },
  { id: 'check-status', scope: 'workspace', title: 'Check App Review status', status: 'todo', owner: 'overlay', createdBy: 'overlay', startsAt: 'Wed 9:00 AM', startsLong: 'Wed, Dec 23, 9:00 AM', objective: 'If the app is still waiting for review, check whether anything is blocking it. If it is approved, plan the release with Atlas and Quill.' },
  { id: 'guidelines', scope: 'workspace', title: 'Check the app against App Review guidelines', status: 'done', owner: 'reviewer', createdBy: 'overlay', objective: 'A short list of anything in the app that could get it rejected.' },
  { id: 'renewal', scope: 'personal', title: 'Find the fastest passport renewal before Mar 2', status: 'done', owner: 'planner', createdBy: 'sage', objective: 'The fastest renewal option that arrives before the Tokyo trip, with the forms filled in.' },
  { id: 'passport-email', scope: 'personal', title: 'Tell Sage when the passport agency emails', status: 'todo', owner: 'inbox', createdBy: 'sage', onEmail: 'From the passport agency', repeats: true, objective: 'Post every email about the renewal in this thread.' },
  { id: 'passport-check', scope: 'personal', title: 'Check that the passport arrived', status: 'todo', owner: 'sage', createdBy: 'sage', startsAt: 'Jan 20, 9:00 AM', startsLong: 'Tue, Jan 20, 9:00 AM', objective: 'If the passport hasn’t arrived, call the agency with the application number.' },
]

const THREAD: Record<Scope, { title: string; chief: AgentId; team: AgentId[]; today: Msg[]; later: Msg[] }> = {
  workspace: {
    title: 'Ship the iOS app to the App Store', chief: 'overlay', team: ['overlay', 'atlas', 'quill', 'reviewer', 'postbox'],
    today: [
      { id: 'u1', kind: 'user', time: '10:02 AM', text: 'Get the iOS app approved on the App Store. The build on main is ready.' },
      { id: 'o1', kind: 'agent', author: 'overlay', time: '10:03 AM', tools: ['Asking Atlas: Build 1.0 from main and submit it to App Review', 'Asking Quill: Write the App Store listing', 'Started a temporary agent, Review checker: check the app against App Review guidelines', 'Added Postbox to this thread', 'Created 2 follow-ups'],
        text: 'On it. Atlas is building and submitting, Quill is writing the listing, and a temporary Review checker is going through Apple’s guidelines against our app. All three run at the same time.',
        outro: 'Review takes a few days, so I left two follow-ups. I’ll only come back to you if something needs your decision.',
        refs: [{ kind: 'Follow-up', taskId: 'email-watch', text: 'When an App Store Connect email arrives · Every time', icon: 'mail' }, { kind: 'Follow-up', taskId: 'check-status', text: 'Check App Review status · Wed 9:00 AM', icon: 'clock' }] },
      { id: 's1', kind: 'system', icon: 'join', text: 'Overlay added Postbox to this thread' },
      { id: 'p1', kind: 'agent', author: 'postbox', time: '10:03 AM', text: '@Overlay I’m watching App Store Connect emails. When one arrives I’ll post it here for @Atlas.' },
      { id: 'r1', kind: 'agent', author: 'reviewer', time: '10:09 AM', tools: ['Read App Review guidelines', 'Opened the TestFlight build', 'Read the sign-up and account screens'], text: '@Atlas Two things could get us rejected. Review needs a demo account (2.1), and there isn’t one in the review notes. Deleting an account must work inside the app (5.1.1), and it does.' },
      { id: 'a1', kind: 'agent', author: 'atlas', time: '10:31 AM', tools: ['Built 1.0 (14) from main', 'Created a demo account', 'Submitted 1.0 (14) to App Review'], text: 'Built 1.0 (14), added the demo account to the review notes and submitted it. Status: Waiting for Review.' },
      { id: 'q1', kind: 'agent', author: 'quill', time: '10:34 AM', text: 'The listing and screenshot captions are ready for your review.', refs: [{ kind: 'Review', taskId: 'listing', text: 'Write the App Store listing', icon: 'review' }] },
      { id: 'o2', kind: 'agent', author: 'overlay', time: '10:36 AM', text: 'Submitted, and Review checker’s note is fixed. One decision only you can make:', decision: true },
    ],
    later: [
      { id: 'd2', kind: 'day', text: 'MON, DEC 21, 2026' },
      { id: 's2', kind: 'system', icon: 'mail', text: 'Follow-up started: an App Store Connect email arrived' },
      { id: 'p2', kind: 'agent', author: 'postbox', time: '2:14 PM', text: '@Atlas App Store Connect says the app was rejected: “Guideline 4.0, Design. The sign-in screen is cut off on iPad.”' },
      { id: 'a2', kind: 'agent', author: 'atlas', time: '2:31 PM', tools: ['Fixed the sign-in layout on iPad', 'Checked it on an iPad simulator', 'Submitted 1.0 (15) to App Review'], text: 'Fixed the sign-in layout on iPad, checked it on an iPad simulator and resubmitted 1.0 (15). Waiting for Review again.' },
      { id: 'o3', kind: 'agent', author: 'overlay', time: '2:32 PM', text: 'Rejected once for an iPad layout bug. Atlas fixed it and resubmitted the same afternoon. Nothing needs you. The Wednesday check still stands.' },
    ],
  },
  personal: {
    title: 'Renew my passport before the Tokyo trip', chief: 'sage', team: ['sage', 'planner', 'inbox'],
    today: [
      { id: 'u1', kind: 'user', time: '8:40 AM', text: 'My passport expires in April and I fly to Tokyo on Mar 2. Get it renewed in time.' },
      { id: 'g1', kind: 'agent', author: 'sage', time: '8:41 AM', tools: ['Asking Planner: Find the fastest passport renewal before Mar 2', 'Added Inbox to this thread', 'Created 2 follow-ups'],
        text: 'Planner is finding the fastest way to renew before Mar 2. Inbox will watch for emails from the passport agency.',
        refs: [{ kind: 'Follow-up', taskId: 'passport-email', text: 'When the passport agency emails · Every time', icon: 'mail' }, { kind: 'Follow-up', taskId: 'passport-check', text: 'Check that the passport arrived · Jan 20', icon: 'clock' }] },
      { id: 's1', kind: 'system', icon: 'join', text: 'Sage added Inbox to this thread' },
      { id: 'n1', kind: 'agent', author: 'inbox', time: '8:41 AM', text: '@Sage I’m watching for emails from the passport agency and will post them here.' },
      { id: 'l1', kind: 'agent', author: 'planner', time: '8:52 AM', tools: ['Searched renewal options', 'Filled in the renewal form'], text: 'Expedited renewal by mail arrives in 2 to 3 weeks, well before Mar 2. The form is filled in and in your Files. It needs your signature and a new photo.' },
    ],
    later: [
      { id: 'd2', kind: 'day', text: 'WED, JAN 7, 2027' },
      { id: 's2', kind: 'system', icon: 'mail', text: 'Follow-up started: the passport agency emailed' },
      { id: 'n2', kind: 'agent', author: 'inbox', time: '11:05 AM', text: '@Sage The passport agency says your renewal is approved and the passport ships on Jan 9.' },
      { id: 'g2', kind: 'agent', author: 'sage', time: '11:06 AM', text: 'Approved, shipping Jan 9. I’ll check on Jan 20 that it arrived. Nothing needs you.' },
    ],
  },
}

function RefIcon({ icon }: { icon: Ref['icon'] }) {
  if (icon === 'mail') return <Mail size={14} className="muted" />
  if (icon === 'clock') return <Clock size={14} className="muted" />
  if (icon === 'review') return <StatusIcon status="review" size={14} />
  return <StatusIcon status="progress" size={14} />
}
function StatusIcon({ status, size = 16 }: { status: Task['status']; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" className={'status-icon st-' + status} aria-hidden>
    <circle cx="8" cy="8" r="6" fill={status === 'done' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" />
    {status === 'progress' ? <path d="M8 4a4 4 0 0 1 0 8Z" fill="currentColor" /> : null}
    {status === 'review' ? <path d="M8 4a4 4 0 0 1 0 8a4 4 0 0 1 0-8Z" fill="currentColor" /> : null}
    {status === 'done' ? <path d="M5.5 8.2l1.7 1.7 3.3-3.6" fill="none" stroke="var(--surface-elevated)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /> : null}
  </svg>
}
const STATUS_LABEL: Record<Task['status'], string> = { review: 'In review', progress: 'In progress', todo: 'Todo', done: 'Done' }

function Tools({ tools }: { tools: string[] }) {
  const [open, setOpen] = React.useState(false)
  return <div className="tools">
    <Button variant="ghost" size="sm" className="msg-worked" aria-expanded={open} onClick={() => setOpen(!open)}>Worked, called {tools.length} tools {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</Button>
    {open ? <ol className="tool-rows">{tools.map(t => <li key={t}><Check size={12} className="muted" />{t}</li>)}</ol> : null}
  </div>
}

function App() {
  const [dark, setDark] = React.useState(true)
  const [scope, setScope] = React.useState<Scope>('workspace')
  const [page, setPage] = React.useState<'agents' | 'work'>('agents')
  const [day, setDay] = React.useState<Day>('today')
  const [collapsed, setCollapsed] = React.useState(false)
  const [sidebarOpen, setSidebarOpen] = React.useState(false)
  const [detailsOpen, setDetailsOpen] = React.useState(() => window.innerWidth >= 1024)
  const [kept, setKept] = React.useState(false)
  const [price, setPrice] = React.useState<string | null>(null)
  const [extra, setExtra] = React.useState<Record<Scope, Array<{ at: Day; msg: Msg }>>>({ workspace: [], personal: [] })
  const [joined, setJoined] = React.useState<Record<Scope, AgentId[]>>({ workspace: [], personal: [] })
  const [draft, setDraft] = React.useState('')
  const [mentionOpen, setMentionOpen] = React.useState(false)
  const [openTaskId, setOpenTaskId] = React.useState<string | null>('email-watch')
  const bodyRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  React.useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }) }, [day, extra, price, scope, page])

  const thread = THREAD[scope]
  const team = [...thread.team.filter(id => id !== 'reviewer' || scope === 'workspace'), ...joined[scope]]
  const scopeLabel = scope === 'workspace' ? 'Workspace' : 'Personal'
  const scopedAgents = (Object.keys(AGENTS) as AgentId[]).filter(id => AGENTS[id].scope === scope && (!AGENTS[id].temporary || kept))
  const chief = thread.chief
  const tasks = TASKS.filter(t => t.scope === scope)
  const openTask = tasks.find(t => t.id === openTaskId) ?? null
  const unchanged = (what: string) => toast(`${what} is unchanged in this proposal`)
  const narrow = () => window.innerWidth < 768

  const messages: Msg[] = [
    ...thread.today,
    ...(scope === 'workspace' && price ? [{ id: 'up', kind: 'user', time: '10:38 AM', text: price } as Msg, { id: 'o-price', kind: 'agent', author: 'overlay', time: '10:38 AM', tools: ['Asking Atlas: Set the price to ' + price], text: `Done. Atlas set the price to ${price} in App Store Connect.` } as Msg] : []),
    ...extra[scope].filter(e => e.at === 'today').map(e => e.msg),
    ...(day === 'later' ? thread.later : []),
    ...extra[scope].filter(e => e.at === 'later' && day === 'later').map(e => e.msg),
  ]

  function changeScope(next: Scope) {
    setScope(next); setMentionOpen(false); setDraft('')
    setOpenTaskId(next === 'workspace' ? 'email-watch' : 'passport-email')
  }
  function goTask(id: string) { setPage('work'); setOpenTaskId(id); setSidebarOpen(false) }
  function goThread() { setPage('agents'); setSidebarOpen(false); if (narrow()) setDetailsOpen(false) }
  function insertMention(id: AgentId) {
    const base = draft.replace(/@\w*$/, '')
    setDraft(`${base}${base && !base.endsWith(' ') ? ' ' : ''}@${AGENTS[id].name} `); setMentionOpen(false)
    document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()
  }
  function send() {
    const text = draft.trim(); if (!text) return
    const mentioned = scopedAgents.filter(id => text.includes('@' + AGENTS[id].name))
    const newcomers = mentioned.filter(id => !team.includes(id))
    const now = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const added: Msg[] = [{ id: 'x' + nextId(), kind: 'user', time: now, text }]
    newcomers.forEach(id => added.push({ id: 'j' + id + nextId(), kind: 'system', icon: 'join', text: `${AGENTS[id].name} joined this thread` }))
    const responder = mentioned[0] ?? chief
    added.push({ id: 'r' + nextId(), kind: 'agent', author: responder, time: now, text: mentioned.length ? `On it. I’ll work on this here and post what I find in this thread.` : 'Got it. I’ll fold that into the plan and hand it to whoever owns it.' })
    setExtra(e => ({ ...e, [scope]: [...e[scope], ...added.map(msg => ({ at: day, msg }))] }))
    if (newcomers.length) setJoined(j => ({ ...j, [scope]: [...j[scope], ...newcomers] }))
    setDraft(''); setMentionOpen(false)
  }
  function keep() {
    setKept(true)
    toast('Review checker is now an agent', { description: 'Same name, instructions, tools and model. It’s in your agents list.' })
  }
  function reset() {
    setScope('workspace'); setPage('agents'); setDay('today'); setKept(false); setPrice(null); setExtra({ workspace: [], personal: [] }); setJoined({ workspace: [], personal: [] }); setDraft(''); setMentionOpen(false); setOpenTaskId('email-watch'); setDetailsOpen(window.innerWidth >= 1024); setCollapsed(false)
  }

  const toggleSidebar = () => { if (narrow()) { setCollapsed(false); setSidebarOpen(!sidebarOpen) } else setCollapsed(!collapsed) }

  /* ---------- Agents sidebar panel ---------- */
  const agentsPanel = <div className="agents-panel">
    <button type="button" className="agent-hero active" onClick={goThread}><Avatar id={chief} size={30} /><span>{AGENTS[chief].name}</span></button>
    <div className="agent-threads"><button type="button" className="thread-row active" onClick={goThread}><span className="thread-dot" /><span>{thread.title}</span></button></div>
    {scopedAgents.filter(id => id !== chief).map(id => <button type="button" key={id} className="agent-row" onClick={() => unchanged('Other agents’ threads')}>
      <Avatar id={id} size={22} />
      <span className="agent-row-text"><span>{AGENTS[id].name}</span><small>{team.includes(id) ? 'In this thread' : AGENTS[id].role}</small></span>
      <ChevronRight size={14} className="muted" />
    </button>)}
  </div>

  /* ---------- Thread ---------- */
  const inThread = team
  const others = scopedAgents.filter(id => !team.includes(id))
  const query = (draft.match(/@(\w*)$/)?.[1] ?? '').toLowerCase()
  const match = (id: AgentId) => AGENTS[id].name.toLowerCase().startsWith(query)

  const threadMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={toggleSidebar}><PanelLeft size={16} /></Button>
      <span className="crumb">{scopeLabel}</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb">Agents</span><ChevronRight size={13} className="crumb-sep" />
      <span className="crumb crumb-agent"><Avatar id={chief} size={16} />{AGENTS[chief].name}</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb-current">{thread.title}</span>
      <span className="flex-1" />
      <span className="team-stack" aria-label={`${team.length} agents in this thread`}>{team.slice(0, 5).map(id => <span key={id}><Avatar id={id} size={18} /></span>)}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Thread details" aria-pressed={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}><PanelRight size={16} /></Button>
    </header>
    <div className="thread-body" ref={bodyRef}>
      <div className="thread-col">
        <p className="day-divider">{scope === 'workspace' ? 'SAT, DEC 19, 2026' : 'MON, DEC 21, 2026'}</p>
        {messages.map(m => {
          if (m.kind === 'day') return <p key={m.id} className="day-divider">{m.text}</p>
          if (m.kind === 'system') return <p key={m.id} className="system-line">{m.icon === 'mail' ? <Mail size={13} /> : m.icon === 'clock' ? <Clock size={13} /> : <AtSign size={13} />}{m.text}</p>
          if (m.kind === 'user') return <div key={m.id} className="msg"><div className="msg-avatar"><Me /></div><div className="msg-body"><p className="msg-head"><strong>Divyansh</strong><span>{m.time}</span></p><p><Rich text={m.text} /></p></div></div>
          const a = AGENTS[m.author]
          return <div key={m.id} className="msg">
            <div className="msg-avatar"><Avatar id={m.author} size={22} /></div>
            <div className="msg-body">
              <p className="msg-head"><strong>{a.name}</strong>{a.temporary && !kept ? <em className="temp-badge">Temporary</em> : null}<span>{m.time}</span></p>
              {m.tools ? <Tools tools={m.tools} /> : null}
              <p><Rich text={m.text} /></p>
              {m.refs ? <div className="task-refs">{m.refs.map(r => <button type="button" key={r.taskId} className="task-ref" onClick={() => goTask(r.taskId)}>
                <RefIcon icon={r.icon} /><span className="task-ref-kind">{r.kind}</span><span className="task-ref-title">{r.text}</span><ArrowUpRight size={13} className="muted" />
              </button>)}</div> : null}
              {m.outro ? <p className="msg-outro">{m.outro}</p> : null}
              {m.decision ? <div className="decision-card">
                <p className="decision-title">What should the app cost at launch?</p>
                {price ? <p className="decision-answer"><Check size={13} />You chose {price}</p> : <div className="decision-actions">
                  <Button variant="secondary" size="sm" onClick={() => setPrice('Free')}>Free</Button>
                  <Button variant="ghost" size="sm" onClick={() => setPrice('$4.99')}>$4.99</Button>
                  <span className="flex-1" /><span className="decision-note">Or reply with something else</span>
                </div>}
              </div> : null}
            </div>
          </div>
        })}
        {day === 'today' ? <p className="quiet-note">Overlay comes back only when it needs a decision or a review. <Button variant="ghost" size="sm" className="inline-link" onClick={() => setDay('later')}>Skip to two days later</Button></p> : null}
      </div>
    </div>
    <div className="composer-wrap">
      <div className="composer-anchor">
        {mentionOpen ? <div className="mention-menu" role="listbox" aria-label="Mention an agent">
          {inThread.filter(match).length ? <p className="mention-head">In this thread</p> : null}
          {inThread.filter(match).map(id => <button type="button" role="option" aria-selected={false} key={id} className="mention-row" onClick={() => insertMention(id)}><Avatar id={id} size={20} /><span>{AGENTS[id].name}</span><small>{AGENTS[id].role}</small></button>)}
          {others.filter(match).length ? <p className="mention-head">Add to this thread</p> : null}
          {others.filter(match).map(id => <button type="button" role="option" aria-selected={false} key={id} className="mention-row" onClick={() => insertMention(id)}><Avatar id={id} size={20} /><span>{AGENTS[id].name}</span><small>{AGENTS[id].role}</small><Plus size={13} className="muted" /></button>)}
          <p className="mention-foot">{scope === 'workspace' ? 'Only workspace agents can join workspace threads.' : 'Only your personal agents can join personal threads.'}</p>
        </div> : null}
        <div className="composer composer-chat" data-slot="prompt-input">
          <Button variant="ghost" size="icon" className="composer-icon" aria-label="Add" onClick={() => unchanged('Attachments')}><Plus size={16} /></Button>
          <Textarea rows={1} aria-label="Message" placeholder={`Message ${AGENTS[chief].name}, or @ an agent to bring it in`} value={draft}
            onChange={e => { setDraft(e.target.value); setMentionOpen(/@\w*$/.test(e.target.value)) }}
            onKeyDown={e => { if (e.key === 'Escape') setMentionOpen(false); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
          <Button variant="ghost" size="icon" className="composer-icon" aria-label="Mention an agent" aria-expanded={mentionOpen} onClick={() => { if (!mentionOpen && !/@\w*$/.test(draft)) setDraft(d => d + (d && !d.endsWith(' ') ? ' @' : '@')); setMentionOpen(!mentionOpen) }}><AtSign size={16} /></Button>
          <Button variant="primary" size="icon" className="send" aria-label="Send" disabled={!draft.trim()} onClick={send}><ArrowUp size={17} strokeWidth={2} /></Button>
        </div>
      </div>
    </div>
  </div>

  const followUps = tasks.filter(t => t.status === 'todo')
  const assignments = tasks.filter(t => t.status !== 'todo')
  const threadDetails = detailsOpen ? <aside data-slot="app-screen-right-panel" data-mode="docked" className="task-panel agent-panel" aria-label="Thread details">
    <header className="panel-header">
      <span className="panel-title">Thread details</span>
      <Button variant="ghost" size="icon-sm" aria-label="Close thread details" onClick={() => setDetailsOpen(false)}><X size={16} /></Button>
    </header>
    <div className="panel-body">
      <section className="peek-section">
        <div className="section-head"><h3>Agents here</h3><span>{team.length}</span></div>
        <div className="team-list">{team.map(id => {
          const a = AGENTS[id]
          const working = scope === 'workspace' && day === 'today' && id === 'atlas'
          return <div key={id} className="team-row">
            <Avatar id={id} size={26} working={working} />
            <div className="team-text"><span>{a.name}{a.temporary && !kept ? <em className="temp-badge">Temporary</em> : null}</span><small>{a.chief ? 'Chief of staff · started this thread' : a.role}</small></div>
            {a.temporary && !kept ? <Button variant="secondary" size="sm" onClick={keep}>Keep as agent</Button>
              : working ? <span className="team-state"><LoaderCircle size={12} className="spin" />Working</span> : null}
          </div>
        })}</div>
      </section>
      <section className="peek-section">
        <div className="section-head"><h3>Model</h3></div>
        <p className="model-row"><Cpu size={14} className="muted" />Claude Opus 5.5<span className="muted">· Claude subscription</span></p>
        <p className="setting-help">Agents {AGENTS[chief].name} creates here, temporary or kept, use its model.</p>
      </section>
      <section className="peek-section">
        <div className="section-head"><h3>Waiting to start</h3><span>{followUps.length}</span></div>
        <div className="task-refs">{followUps.map(t => <button type="button" key={t.id} className="task-ref two-line" onClick={() => goTask(t.id)}>
          {t.onEmail ? <Mail size={14} className="muted" /> : <Clock size={14} className="muted" />}
          <span className="ref-lines"><span className="task-ref-title">{t.title}</span><small>{t.onEmail ? `When an email arrives · ${t.onEmail}` : t.startsLong}{t.repeats ? ' · Every time' : ''}</small></span>
          <Avatar id={t.owner} size={18} />
        </button>)}</div>
      </section>
      <section className="peek-section">
        <div className="section-head"><h3>Assignments</h3><span>{assignments.length}</span></div>
        <div className="task-refs">{assignments.map(t => <button type="button" key={t.id} className="task-ref" onClick={() => goTask(t.id)}>
          <StatusIcon status={t.status === 'progress' && day === 'later' ? 'progress' : t.status} size={14} /><span className="task-ref-title">{t.title}</span><Avatar id={t.owner} size={18} />
        </button>)}</div>
      </section>
    </div>
  </aside> : null

  /* ---------- Work ---------- */
  const workMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={toggleSidebar}><PanelLeft size={16} /></Button>
      <span className="crumb">{scopeLabel}</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb">Work</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb-current">List</span>
      <span className="header-meta">{tasks.filter(t => t.status !== 'done').length} open</span>
      <span className="flex-1" />
      <Button variant="ghost" size="icon-sm" aria-label="Search tasks" onClick={() => unchanged('Search')}><Search size={16} /></Button>
    </header>
    <div className="work-body"><div className="work-list" role="table" aria-label="Tasks">
      {(['review', 'progress', 'todo', 'done'] as const).map(s => {
        const rows = tasks.filter(t => t.status === s); if (!rows.length) return null
        return <section key={s}>
          <div className="group-head"><ChevronDown size={14} /><StatusIcon status={s} size={14} /><span>{STATUS_LABEL[s]}</span><span className="group-count">{rows.length}</span>{s === 'todo' ? <span className="group-hint">Follow-ups start on their own</span> : null}</div>
          {rows.map(t => <div key={t.id} role="row" className={'work-row' + (openTaskId === t.id ? ' selected' : '')} onClick={() => setOpenTaskId(t.id)}>
            <StatusIcon status={t.status} size={15} /><span className="row-title">{t.title}</span>
            <span className="row-meta">
              {t.status === 'review' ? <span className="review-pill">Ready for review</span> : null}
              <span className="parent">{thread.title}</span>
              {t.onEmail ? <span className="starts"><Mail size={12} />On email</span> : t.startsAt ? <span className="starts"><Clock size={12} />{t.startsAt}</span> : null}
              <Avatar id={t.owner} size={20} />
            </span>
          </div>)}
        </section>
      })}
    </div></div>
  </div>

  const taskPanel = openTask ? <aside data-slot="app-screen-right-panel" data-mode="docked" className="task-panel" aria-label="Task details">
    <header className="panel-header">
      <span className="panel-title">{openTask.title}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Members" onClick={() => unchanged('Members')}><Users size={16} /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Archive task" onClick={() => unchanged('Archive')}><Archive size={16} /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Close task" onClick={() => setOpenTaskId(null)}><X size={16} /></Button>
    </header>
    <div className="panel-body">
      <dl className="props">
        <dt><CircleDot size={15} />Status</dt><dd><StatusIcon status={openTask.status} size={15} />{STATUS_LABEL[openTask.status]}</dd>
        <dt><User size={15} />Owner</dt><dd><Avatar id={openTask.owner} size={18} />{AGENTS[openTask.owner].name}{AGENTS[openTask.owner].temporary && !kept ? <em className="temp-badge">Temporary</em> : null}</dd>
        <dt><CalendarDays size={15} />Starts</dt><dd>{openTask.onEmail ? <span className="starts-long"><Mail size={13} />When an email arrives</span> : openTask.startsLong ? <span className="starts-long"><Clock size={13} />{openTask.startsLong}</span> : <span className="muted">Started when assigned</span>}</dd>
        {openTask.onEmail ? <><dt><Mail size={15} />Email</dt><dd>{openTask.onEmail}</dd></> : null}
        <dt><Repeat size={15} />Repeats</dt><dd>{openTask.repeats ? 'Every time' : 'Once'}</dd>
        <dt><MessageSquare size={15} />Thread</dt><dd><Button variant="ghost" size="sm" className="thread-link" onClick={goThread}><span className="thread-link-title">{thread.title}</span><ArrowUpRight size={14} className="thread-arrow" /></Button></dd>
        <dt><UserCheck size={15} />Reviewer</dt><dd><Me size={18} />Divyansh</dd>
        <dt><FolderTree size={15} />Inside</dt><dd><span className="muted">Not inside another task</span></dd>
      </dl>
      {openTask.status === 'todo' ? <div className="scheduled-card">
        <p className="proposal-title">{openTask.onEmail ? <Mail size={15} /> : <Clock size={15} />}{AGENTS[openTask.createdBy].name} left this follow-up</p>
        <p className="proposal-why">{openTask.onEmail
          ? `${AGENTS[openTask.owner].name} starts ${openTask.repeats ? 'every time' : 'once'} an email arrives ${openTask.onEmail[0].toLowerCase() + openTask.onEmail.slice(1)}, and continues in “${thread.title}”.`
          : `${AGENTS[openTask.owner].name} starts on its own at ${openTask.startsLong} and continues in “${thread.title}”.`}</p>
        <div className="proposal-actions"><Button variant="secondary" size="sm" onClick={() => toast(`${AGENTS[openTask.owner].name} is starting now`, { description: `In “${thread.title}”` })}>Start now</Button><Button variant="ghost" size="sm" onClick={() => unchanged('Change')}>Change</Button></div>
      </div> : null}
      {openTask.status === 'review' ? <div className="review-card">
        <p className="review-title"><StatusIcon status="review" size={15} />Waiting for your review</p>
        <p className="review-copy">Approve it to mark it done, or send it back to keep working.</p>
        <div className="review-actions"><Button variant="secondary" size="sm" onClick={() => unchanged('Approve')}>Approve</Button><Button variant="ghost" size="sm" onClick={() => unchanged('Request changes')}>Request changes</Button></div>
      </div> : null}
      <section className="peek-section"><div className="section-head"><h3>Objective</h3></div><p className="body-copy">{openTask.objective}</p></section>
      <section className="peek-section"><div className="section-head"><h3>Activity</h3></div><ol className="activity">
        <li><strong>{AGENTS[openTask.createdBy].name}</strong> created this from “{thread.title}” <span>{scope === 'workspace' ? 'Dec 19' : 'Dec 21'}</span></li>
        {openTask.status === 'todo' ? <li><strong>{AGENTS[openTask.createdBy].name}</strong> set it to start {openTask.onEmail ? 'when an email arrives' : openTask.startsLong} <span>{scope === 'workspace' ? 'Dec 19' : 'Dec 21'}</span></li>
          : <li><strong>{AGENTS[openTask.owner].name}</strong> started working <span>{scope === 'workspace' ? 'Dec 19' : 'Dec 21'}</span></li>}
        {openTask.repeats && day === 'later' ? <li><strong>{AGENTS[openTask.owner].name}</strong> started after an email arrived <span>{scope === 'workspace' ? 'Dec 21' : 'Jan 7'}</span></li> : null}
      </ol></section>
    </div>
  </aside> : null

  function renderSection(id: string) {
    const rows = tasks.filter(t => id.endsWith('needs-you') ? t.status === 'review' : id.endsWith('waiting') ? t.status === 'todo' : true)
    return <SidebarMenuSub className="ml-0 border-l-0 pl-0">{rows.map(t => <SidebarMenuSubItem key={t.id}>
      <SidebarMenuSubButton isActive={page === 'work' && openTaskId === t.id} onClick={() => goTask(t.id)} className="h-8 gap-2.5 text-sm"><StatusIcon status={t.status} size={14} /><span className="flex-1 truncate">{t.title}</span></SidebarMenuSubButton>
    </SidebarMenuSubItem>)}</SidebarMenuSub>
  }

  return <ShellAdapterProvider value={{ Link: (p) => <a {...p} />, rememberScope: s => changeScope(s as Scope) }}>
    <div className="preview-bar"><span>Design preview <span className="preview-muted">/ Agent swarm: the Chief delegates, agents join by @mention, follow-ups keep work going</span></span><div>
      <span className="day-switch" role="group" aria-label="When">
        <Button variant="ghost" size="sm" aria-pressed={day === 'today'} className={day === 'today' ? 'on' : ''} onClick={() => setDay('today')}>Today</Button>
        <Button variant="ghost" size="sm" aria-pressed={day === 'later'} className={day === 'later' ? 'on' : ''} onClick={() => setDay('later')}>Two days later</Button>
      </span>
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
            onSelect: id => { if (id === 'personal' || id === 'workspace') changeScope(id); else if (!id.endsWith(':list')) unchanged('Other views') },
            items: (['personal', 'workspace'] as const).map(s => ({ id: s, label: s === 'personal' ? 'Personal' : 'Workspace', children: [
              { id: `${s}:list`, label: 'List', icon: List }, { id: `${s}:board`, label: 'Board', icon: LayoutGrid },
              { id: `${s}:timeline`, label: 'Timeline', icon: CalendarRange }, { id: `${s}:organization`, label: 'Organization', icon: Network },
            ] })),
          } : undefined}
          sectionRows={page === 'work' ? [{ id: `${scope}:needs-you`, label: 'Needs you', badgeCount: tasks.filter(t => t.status === 'review').length }, { id: `${scope}:waiting`, label: 'Waiting to start' }, { id: `${scope}:all`, label: 'Everything' }] : undefined}
          renderSection={renderSection}
          onSearch={() => unchanged('Search')}
          items={[
            { id: 'agents', label: 'Agents', icon: Bot, active: page === 'agents', onSelect: goThread },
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
            {page === 'agents' ? <>{threadMain}{threadDetails}</> : <>{workMain}{taskPanel}</>}
          </div>
        </div>
      </main>
    </div>
    <Toaster theme={dark ? 'dark' : 'light'} visibleToasts={3} />
  </ShellAdapterProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
