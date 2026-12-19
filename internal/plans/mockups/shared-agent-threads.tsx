import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUp, AtSign, Bot, ChevronDown, ChevronRight, CircleHelp, Clock, Folder, ListChecks, Lock, LogOut, MessageSquare, PanelLeft, PanelRight, Plus, RotateCcw, Settings, Sun, Users, Workflow, X } from 'lucide-react'
import { Button } from '../../../packages/overlay-ui/src/components/ui/button'
import { Textarea } from '../../../packages/overlay-ui/src/components/ui/textarea'
import { Toaster, toast } from '../../../packages/overlay-ui/src/components/ui/sonner'
import { DoubleSidebar } from '../../../packages/overlay-shell-react/src/sidebar/DoubleSidebar'
import { ShellAdapterProvider } from '../../../packages/overlay-shell-react/src/adapter'
import { OverlayMark } from '../../../packages/overlay-ui/src/components/orb/OverlayMark'
import { Creature } from '../../../src/components/orb/Creature'

type Scope = 'workspace' | 'personal'
type AgentId = 'overlay' | 'atlas' | 'quill' | 'sage' | 'planner'
type PersonId = 'me' | 'priya' | 'marcus'
type Agent = { name: string; role: string; shape?: string; color?: string; isDefault?: boolean; scope: Scope }

const AGENTS: Record<AgentId, Agent> = {
  overlay: { name: 'Overlay', role: 'Chief of staff', isDefault: true, scope: 'workspace' },
  atlas: { name: 'Atlas', role: 'Engineering', shape: 'hexagon', color: '#4f9a6a', scope: 'workspace' },
  quill: { name: 'Quill', role: 'Writing', shape: 'droplet', color: '#d98b4a', scope: 'workspace' },
  sage: { name: 'Sage', role: 'Chief of staff', shape: 'blob', color: '#c9787a', scope: 'personal' },
  planner: { name: 'Planner', role: 'Travel and errands', shape: 'squircle', color: '#b49a4a', scope: 'personal' },
}
const PEOPLE: Record<PersonId, { name: string; initials: string; color: string }> = {
  me: { name: 'Divyansh', initials: 'DL', color: '#e8a33d' },
  priya: { name: 'Priya Shah', initials: 'PS', color: '#7fa7e0' },
  marcus: { name: 'Marcus Lee', initials: 'ML', color: '#b994e0' },
}

function Avatar({ id, size = 22 }: { id: AgentId; size?: number }) {
  const a = AGENTS[id]
  return a.isDefault ? <OverlayMark size={size} /> : <Creature size={size} shape={a.shape} color={a.color} animated={false} />
}
function Person({ id, size = 22 }: { id: PersonId; size?: number }) {
  const p = PEOPLE[id]
  return <span className="initials" style={{ width: size, height: size, background: p.color, fontSize: Math.max(8, size * 0.38) }} aria-hidden>{p.initials}</span>
}
function Rich({ text }: { text: string }) {
  // split with one capture group puts the matched mentions at the odd indexes.
  const parts = text.split(/(@(?:Atlas|Quill|Overlay|Priya|Marcus|Divyansh))/g)
  return <>{parts.map((part, i) => i % 2 ? <span key={i} className="mention">{part}</span> : part)}</>
}

type Msg =
  | { id: string; kind: 'human'; who: PersonId; time: string; text: string }
  | { id: string; kind: 'agent'; who: AgentId; time: string; text: string }
  | { id: string; kind: 'system'; text: string }
type Thread = {
  id: string; scope: Scope; agent: AgentId; title: string; startedBy: PersonId; people: PersonId[]; agents: AgentId[]
  messages: Msg[]; task?: { title: string; when: string; owner: AgentId }
}

const THREADS: Thread[] = [
  {
    id: 'webhooks', scope: 'workspace', agent: 'atlas', title: 'Move billing webhooks to the new queue', startedBy: 'priya', people: ['priya', 'marcus'], agents: ['atlas'],
    task: { title: 'Check webhook retries after the move', when: 'Fri, Dec 25, 9:00 AM', owner: 'atlas' },
    messages: [
      { id: 'w1', kind: 'human', who: 'priya', time: '9:12 AM', text: 'Move the Stripe and App Store webhooks onto the new job queue. Keep retries, and don’t drop anything during the switch.' },
      { id: 'w2', kind: 'agent', who: 'atlas', time: '9:20 AM', text: 'Both webhooks now write to the queue first and process from there, with up to 5 retries. I ran the old and new paths side by side for an hour: 214 events, none missed. I left a follow-up to check retries on Friday.' },
      { id: 'w3', kind: 'system', text: 'Marcus Lee joined this thread' },
      { id: 'w4', kind: 'human', who: 'marcus', time: '9:41 AM', text: '@Atlas does the App Store one still verify the signed payload before it queues?' },
      { id: 'w5', kind: 'agent', who: 'atlas', time: '9:42 AM', text: '@Marcus yes. It verifies the signature first and queues only verified events. Anything that fails is logged and answered with a 400, so Apple retries it.' },
    ],
  },
  {
    id: 'ipad', scope: 'workspace', agent: 'atlas', title: 'Fix the iPad sign-in layout', startedBy: 'me', people: ['me'], agents: ['atlas'],
    messages: [
      { id: 'i1', kind: 'human', who: 'me', time: 'Yesterday', text: 'The sign-in screen is cut off on iPad. Fix it and resubmit.' },
      { id: 'i2', kind: 'agent', who: 'atlas', time: 'Yesterday', text: 'Fixed the layout, checked it on an iPad simulator and resubmitted 1.0 (15). Waiting for Review.' },
    ],
  },
  {
    id: 'checkout', scope: 'workspace', agent: 'atlas', title: 'Flaky checkout test', startedBy: 'marcus', people: ['marcus'], agents: ['atlas'],
    messages: [
      { id: 'c1', kind: 'human', who: 'marcus', time: 'Mon', text: 'The checkout test fails about one run in ten. Find out why.' },
      { id: 'c2', kind: 'agent', who: 'atlas', time: 'Mon', text: 'It raced the price update. The test now waits for the price before paying; 200 runs, no failures.' },
    ],
  },
  {
    id: 'appstore', scope: 'workspace', agent: 'overlay', title: 'Ship the iOS app to the App Store', startedBy: 'me', people: ['me', 'priya'], agents: ['overlay', 'atlas', 'quill'],
    messages: [
      { id: 'a1', kind: 'human', who: 'me', time: 'Sat', text: 'Get the iOS app approved on the App Store. The build on main is ready.' },
      { id: 'a2', kind: 'agent', who: 'overlay', time: 'Sat', text: 'Atlas is building and submitting, Quill is writing the listing. I’ll come back only if something needs a decision.' },
      { id: 'a3', kind: 'system', text: 'Priya Shah joined this thread' },
      { id: 'a4', kind: 'human', who: 'priya', time: 'Sat', text: '@Quill keep the subtitle under 30 characters, the old one got truncated.' },
      { id: 'a5', kind: 'agent', who: 'quill', time: 'Sat', text: '@Priya done: “Your AI coworkers”, 19 characters.' },
    ],
  },
  {
    id: 'offsite', scope: 'workspace', agent: 'overlay', title: 'Plan the Q1 offsite', startedBy: 'priya', people: ['priya'], agents: ['overlay'],
    messages: [
      { id: 'o1', kind: 'human', who: 'priya', time: 'Fri', text: 'Find three places for a two-day offsite in March for 12 people, under $8k.' },
      { id: 'o2', kind: 'agent', who: 'overlay', time: 'Fri', text: 'Three options are in the shared Files folder “Q1 offsite”, each with dates that work and a total under $8k.' },
    ],
  },
  {
    id: 'launch', scope: 'workspace', agent: 'quill', title: 'Launch blog post', startedBy: 'marcus', people: ['marcus'], agents: ['quill'],
    messages: [
      { id: 'l1', kind: 'human', who: 'marcus', time: 'Thu', text: 'Draft the launch post for the iOS app. Short, no hype.' },
      { id: 'l2', kind: 'agent', who: 'quill', time: 'Thu', text: 'Draft is in Notes, 420 words. Two places need a screenshot.' },
    ],
  },
  {
    id: 'passport', scope: 'personal', agent: 'sage', title: 'Renew my passport before Tokyo', startedBy: 'me', people: ['me'], agents: ['sage', 'planner'],
    messages: [
      { id: 'p1', kind: 'human', who: 'me', time: 'Mon', text: 'My passport expires in April and I fly to Tokyo on Mar 2. Get it renewed in time.' },
      { id: 'p2', kind: 'agent', who: 'sage', time: 'Mon', text: 'Planner found expedited renewal by mail: 2 to 3 weeks. The form is filled in and needs your signature.' },
    ],
  },
  {
    id: 'dentist', scope: 'personal', agent: 'planner', title: 'Book a dentist appointment', startedBy: 'me', people: ['me'], agents: ['planner'],
    messages: [
      { id: 'd1', kind: 'human', who: 'me', time: 'Dec 2', text: 'Book a cleaning before the end of the year, mornings only.' },
      { id: 'd2', kind: 'agent', who: 'planner', time: 'Dec 2', text: 'Booked Dec 29 at 9:30 AM. It’s on your calendar.' },
    ],
  },
]

let seq = 0
const nextId = () => 'n' + String(++seq)

function App() {
  const [dark, setDark] = React.useState(true)
  const [scope, setScope] = React.useState<Scope>('workspace')
  const [openId, setOpenId] = React.useState('webhooks')
  const [collapsed, setCollapsed] = React.useState(false)
  const [sidebarOpen, setSidebarOpen] = React.useState(false)
  const [detailsOpen, setDetailsOpen] = React.useState(() => window.innerWidth >= 1024)
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({ atlas: true, overlay: true, quill: false, sage: true, planner: true })
  const [joined, setJoined] = React.useState<Record<string, boolean>>({})
  const [left, setLeft] = React.useState<Record<string, boolean>>({})
  const [extra, setExtra] = React.useState<Record<string, Msg[]>>({})
  const [draft, setDraft] = React.useState('')
  const bodyRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  React.useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }) }, [openId, extra])

  const narrow = () => window.innerWidth < 768
  const unchanged = (what: string) => toast(`${what} is unchanged in this proposal`)
  const thread = THREADS.find(t => t.id === openId)!
  const people = [...thread.people.filter(p => !(p === 'me' && left[thread.id])), ...(joined[thread.id] && !thread.people.includes('me') && !left[thread.id] ? ['me' as PersonId] : [])]
  const inThread = people.includes('me')
  const messages = [...thread.messages, ...(extra[thread.id] ?? [])]
  const scopeLabel = scope === 'workspace' ? 'Workspace' : 'Personal'
  const scopeAgents = (Object.keys(AGENTS) as AgentId[]).filter(id => AGENTS[id].scope === scope)

  function open(id: string) { setOpenId(id); setDraft(''); setSidebarOpen(false); if (narrow()) setDetailsOpen(false) }
  function changeScope(next: Scope) { setScope(next); open(next === 'workspace' ? 'webhooks' : 'passport') }
  function send() {
    const text = draft.trim(); if (!text) return
    const now = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const added: Msg[] = []
    if (!inThread) added.push({ id: nextId(), kind: 'system', text: 'You joined this thread' })
    added.push({ id: nextId(), kind: 'human', who: 'me', time: now, text })
    added.push({ id: nextId(), kind: 'agent', who: thread.agent, time: now, text: `@${PEOPLE.me.name} on it. I’ll answer here, where ${thread.startedBy === 'me' ? 'everyone in this thread' : PEOPLE[thread.startedBy].name.split(' ')[0] + ' and the others'} can see it too.` })
    setExtra(e => ({ ...e, [thread.id]: [...(e[thread.id] ?? []), ...added] }))
    if (!inThread) { setJoined(j => ({ ...j, [thread.id]: true })); setLeft(l => ({ ...l, [thread.id]: false })) }
    setDraft('')
  }
  function leave() {
    setLeft(l => ({ ...l, [thread.id]: true })); setJoined(j => ({ ...j, [thread.id]: false }))
    setExtra(e => ({ ...e, [thread.id]: [...(e[thread.id] ?? []), { id: nextId(), kind: 'system', text: 'You left this thread' }] }))
    toast('You left this thread', { description: 'You can still read it. Reply to join again.' })
  }
  function reset() { setScope('workspace'); open('webhooks'); setJoined({}); setLeft({}); setExtra({}); setExpanded({ atlas: true, overlay: true, quill: false, sage: true, planner: true }); setDetailsOpen(window.innerWidth >= 1024); setCollapsed(false) }
  const toggleSidebar = () => { if (narrow()) { setCollapsed(false); setSidebarOpen(!sidebarOpen) } else setCollapsed(!collapsed) }

  /* ---------- Agents sidebar panel: every agent of this scope, with its threads ---------- */
  const agentsPanel = <div className="agents-panel shared-panel">
    {scopeAgents.map(id => {
      const threads = THREADS.filter(t => t.agent === id && t.scope === scope)
      const isOpen = expanded[id]
      return <div key={id} className="agent-group">
        <button type="button" className="agent-row" aria-expanded={isOpen} onClick={() => setExpanded(x => ({ ...x, [id]: !x[id] }))}>
          <Avatar id={id} size={22} />
          <span className="agent-row-text"><span>{AGENTS[id].name}</span><small>{AGENTS[id].role}</small></span>
          {isOpen ? <ChevronDown size={14} className="muted" /> : <ChevronRight size={14} className="muted" />}
        </button>
        {isOpen ? <div className="agent-threads">{threads.map(t => {
          const mine = t.startedBy === 'me'
          return <button type="button" key={t.id} className={'thread-row' + (t.id === openId ? ' active' : '')} onClick={() => open(t.id)}
            aria-label={`${t.title}${mine ? '' : `, started by ${PEOPLE[t.startedBy].name}`}`}>
            <span className="thread-dot" /><span className="thread-title">{t.title}</span>
            {mine ? null : <span className="thread-starter" title={`Started by ${PEOPLE[t.startedBy].name}`}><Person id={t.startedBy} size={16} /></span>}
          </button>
        })}</div> : null}
      </div>
    })}
  </div>

  /* ---------- Thread ---------- */
  const shared = thread.scope === 'workspace'
  const threadMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={toggleSidebar}><PanelLeft size={16} /></Button>
      <span className="crumb">{scopeLabel}</span><ChevronRight size={13} className="crumb-sep" />
      <span className="crumb crumb-agent"><Avatar id={thread.agent} size={16} />{AGENTS[thread.agent].name}</span><ChevronRight size={13} className="crumb-sep" />
      <span className="crumb-current">{thread.title}</span>
      <span className="audience-chip" title={shared ? 'Everyone in Northwind can read this thread and reply to join it' : 'Only you can see this thread'}>
        {shared ? <Users size={12} /> : <Lock size={12} />}{shared ? 'Everyone in Northwind' : 'Only you'}
      </span>
      <span className="flex-1" />
      <span className="people-stack" aria-label={`${people.length} ${people.length === 1 ? 'person' : 'people'} in this thread`}>{people.map(p => <span key={p}><Person id={p} size={20} /></span>)}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Thread details" aria-pressed={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}><PanelRight size={16} /></Button>
    </header>
    <div className="thread-body" ref={bodyRef}>
      <div className="thread-col">
        <p className="day-divider">SAT, DEC 19, 2026</p>
        {messages.map(m => {
          if (m.kind === 'system') return <p key={m.id} className="system-line"><AtSign size={13} />{m.text}</p>
          const head = m.kind === 'human'
            ? <><strong>{m.who === 'me' ? 'You' : PEOPLE[m.who].name}</strong><span>{m.time}</span></>
            : <><strong>{AGENTS[m.who].name}</strong><span>{m.time}</span></>
          return <div key={m.id} className="msg">
            <div className="msg-avatar">{m.kind === 'human' ? <Person id={m.who} /> : <Avatar id={m.who} />}</div>
            <div className="msg-body"><p className="msg-head">{head}</p><p><Rich text={m.text} /></p></div>
          </div>
        })}
      </div>
    </div>
    <div className="composer-wrap">
      <div className="composer-anchor">
        {shared && !inThread ? <p className="join-note"><Person id={thread.startedBy} size={16} />{PEOPLE[thread.startedBy].name} started this thread. Reply to join it.</p> : null}
        <div className="composer composer-chat" data-slot="prompt-input">
          <Button variant="ghost" size="icon" className="composer-icon" aria-label="Add" onClick={() => unchanged('Attachments')}><Plus size={16} /></Button>
          <Textarea rows={1} aria-label="Message" placeholder={inThread ? `Message ${AGENTS[thread.agent].name}` : `Reply to join, or message ${AGENTS[thread.agent].name}`} value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
          <Button variant="primary" size="icon" className="send" aria-label="Send" disabled={!draft.trim()} onClick={send}><ArrowUp size={17} strokeWidth={2} /></Button>
        </div>
      </div>
    </div>
  </div>

  const details = detailsOpen ? <aside data-slot="app-screen-right-panel" data-mode="docked" className="task-panel agent-panel" aria-label="Thread details">
    <header className="panel-header">
      <span className="panel-title">Thread details</span>
      <Button variant="ghost" size="icon-sm" aria-label="Close thread details" onClick={() => setDetailsOpen(false)}><X size={16} /></Button>
    </header>
    <div className="panel-body">
      <section className="peek-section">
        <div className="section-head"><h3>Who can see this</h3></div>
        <p className="audience-line">{shared ? <Users size={14} className="muted" /> : <Lock size={14} className="muted" />}
          {shared ? 'Everyone in Northwind can read this thread. Replying joins it.' : 'Only you. Threads with your personal agents stay private.'}</p>
      </section>
      <section className="peek-section">
        <div className="section-head"><h3>People here</h3><span>{people.length}</span></div>
        <div className="team-list">{people.map(p => <div key={p} className="team-row">
          <Person id={p} size={26} />
          <div className="team-text"><span>{p === 'me' ? `${PEOPLE.me.name} (you)` : PEOPLE[p].name}</span><small>{p === thread.startedBy ? 'Started this thread' : 'Joined'}</small></div>
        </div>)}</div>
      </section>
      <section className="peek-section">
        <div className="section-head"><h3>Agents here</h3><span>{thread.agents.length}</span></div>
        <div className="team-list">{thread.agents.map(id => <div key={id} className="team-row">
          <Avatar id={id} size={26} />
          <div className="team-text"><span>{AGENTS[id].name}</span><small>{AGENTS[id].role}</small></div>
        </div>)}</div>
      </section>
      {thread.task ? <section className="peek-section">
        <div className="section-head"><h3>Waiting to start</h3><span>1</span></div>
        <div className="task-refs"><button type="button" className="task-ref two-line" onClick={() => unchanged('Work')}>
          <Clock size={14} className="muted" />
          <span className="ref-lines"><span className="task-ref-title">{thread.task.title}</span><small>Workspace task · {thread.task.when} · continues here</small></span>
          <Avatar id={thread.task.owner} size={18} />
        </button></div>
        <p className="setting-help">A Workspace task can continue in a Workspace thread, since everyone who can edit the task can read the thread.</p>
      </section> : null}
      {shared && inThread ? <section className="peek-section">
        <Button variant="ghost" size="sm" className="leave-button" onClick={leave}><LogOut size={14} />Leave thread</Button>
        <p className="setting-help">You stop getting notifications and it leaves your unread list. You can still read it.</p>
      </section> : null}
    </div>
  </aside> : null

  return <ShellAdapterProvider value={{ Link: (p) => <a {...p} />, rememberScope: s => changeScope(s as Scope) }}>
    <div className="preview-bar"><span>Design preview <span className="preview-muted">/ Workspace agent threads are shared like channels; personal ones stay private</span></span><div>
      <Button variant="ghost" size="icon-sm" aria-label="Reset preview" onClick={reset}><RotateCcw size={14} /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Toggle theme" onClick={() => setDark(!dark)}><Sun size={15} /></Button>
    </div></div>
    <div data-app-shell className={'shell' + (sidebarOpen ? ' sidebar-open' : '')}>
      <div className="workspace-navigation">
        <DoubleSidebar
          brand={<OverlayMark size={24} />}
          railBrand={<OverlayMark size={24} />}
          title="Agents"
          themePreset={dark ? 'default-dark' : 'default-light'}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          resizable
          keyboardShortcut
          panelKind="agents"
          scope={scope}
          onSearch={() => unchanged('Search')}
          items={[
            { id: 'agents', label: 'Agents', icon: Bot, active: true, onSelect: () => setSidebarOpen(false) },
            { id: 'chats', label: 'Chats', icon: MessageSquare, onSelect: () => unchanged('Chats') },
            { id: 'work', label: 'Work', icon: ListChecks, onSelect: () => unchanged('Work') },
            { id: 'files', label: 'Files', icon: Folder, onSelect: () => unchanged('Files') },
            { id: 'automations', label: 'Automations', icon: Workflow, onSelect: () => unchanged('Automations') },
          ]}
          footerItems={[
            { id: 'theme', label: 'Toggle theme', icon: Sun, onSelect: () => setDark(!dark) },
            { id: 'help', label: 'Help', icon: CircleHelp, onSelect: () => unchanged('Help') },
            { id: 'settings', label: 'Settings', icon: Settings, onSelect: () => unchanged('Settings') },
          ]}
          account={<Button variant="ghost" size="icon" className="account-avatar" aria-label="Workspace and account" onClick={() => unchanged('Account')}>DL</Button>}
        >{agentsPanel}</DoubleSidebar>
        <Button className="mobile-sidebar-close" variant="ghost" size="icon-sm" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)}><X size={16} /></Button>
      </div>
      <main className="app-main">
        <div data-slot="app-screen-shell" className="screen-shell">
          <div data-slot="app-screen-layout" className="screen-layout">{threadMain}{details}</div>
        </div>
      </main>
    </div>
    <Toaster position="bottom-center" />
  </ShellAdapterProvider>
}

createRoot(document.getElementById('root')!).render(<App />)
