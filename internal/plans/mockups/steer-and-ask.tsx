import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUp, ArrowUpRight, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, CornerDownLeft, Folder, LayoutGrid, List, ListChecks, ListEnd, MessageSquare, PanelLeft, Pencil, Plus, RotateCcw, Search, Settings, Square, Sun, Workflow, X } from 'lucide-react'
import { Button } from '../../../packages/overlay-ui/src/components/ui/button'
import { Textarea } from '../../../packages/overlay-ui/src/components/ui/textarea'
import { SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '../../../packages/overlay-ui/src/components/ui/sidebar'
import { Toaster, toast } from '../../../packages/overlay-ui/src/components/ui/sonner'
import { QuestionnairePanel, type QuestionnairePanelItem } from '../../../packages/overlay-ui/src/components/primitives/Questionnaire'
import { DoubleSidebar } from '../../../packages/overlay-shell-react/src/sidebar/DoubleSidebar'
import { ShellAdapterProvider } from '../../../packages/overlay-shell-react/src/adapter'
import { OverlayMark } from '../../../packages/overlay-ui/src/components/orb/OverlayMark'
import { Creature } from '../../../src/components/orb/Creature'

type View = 'steer' | 'ask' | 'mac'
type AgentId = 'overlay' | 'atlas' | 'quill' | 'scout'
const AGENTS: Record<AgentId, { name: string; role: string; shape?: string; color?: string; isDefault?: boolean }> = {
  overlay: { name: 'Overlay', role: 'Chief of staff', isDefault: true },
  atlas: { name: 'Atlas', role: 'Engineering', shape: 'hexagon', color: '#4f9a6a' },
  quill: { name: 'Quill', role: 'Writing', shape: 'droplet', color: '#d98b4a' },
  scout: { name: 'Scout', role: 'Customer research', shape: 'circle', color: '#7c8fc4' },
}
const THREAD_TITLE = 'Plan the iOS launch'
const isMac = typeof navigator === 'undefined' || /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl'

function Avatar({ id, size = 22 }: { id: AgentId; size?: number }) {
  const a = AGENTS[id]
  return a.isDefault ? <OverlayMark size={size} /> : <Creature size={size} shape={a.shape} color={a.color} animated={false} />
}
function Me({ size = 22 }: { size?: number }) { return <span className="initials" style={{ width: size, height: size }}>DL</span> }
const now = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/* ---------- Replies stream in whole sentences, so formatting never flickers. ---------- */
const FIRST_REPLY = [
  'Here’s a launch plan in three parts.',
  ' First, Atlas freezes main on Monday and builds the release candidate.',
  ' Second, Quill writes the App Store listing and the launch email while the build is in review.',
  ' Third, Scout lines up five customers for a launch-day call.',
  ' For the launch email, I’ll start with the long version that covers every feature, then a short one for social posts,',
  ' and after that I’ll draft a press note and a changelog for the website.',
]
function replyTo(text: string): string[] {
  const said = text.replace(/[.!?]*$/, '').replace(/^./, c => c.toLowerCase())
  if (/press|short|email/i.test(text)) return [
    `Got it: ${said}.`,
    ' I’ve dropped the long email and the press note.',
    ' The plan is now one short launch email from Quill, the listing, and Scout’s five customer calls.',
    ' Atlas still freezes main on Monday.',
  ]
  return [`Added to the plan: ${said.replace(/^also /, '')}.`, ' I’ve told whoever owns it.']
}

type Msg =
  | { id: string; kind: 'user'; time: string; text: string; steered?: boolean }
  | { id: string; kind: 'agent'; author: AgentId; time: string; chunks: string[]; shown: number; stopped?: boolean }
type Queued = { id: string; text: string }

let seq = 0
const nid = () => String(++seq)

/* ---------- Questions and finished tasks that come to you ---------- */
type Ask =
  | { id: string; kind: 'question'; agent: AgentId; title: string; items: QuestionnairePanelItem[] }
  | { id: string; kind: 'done'; agent: AgentId; title: string; summary: string }
const ASKS: Ask[] = [
  { id: 'q-tone', kind: 'question', agent: 'quill', title: 'Write the launch email', items: [
    { name: 'tone', prompt: 'Which tone should the launch email use?', description: 'Quill is waiting on this to finish the draft.', required: true,
      choices: [{ value: 'Plain and short', label: 'Plain and short', description: 'Three sentences and a link' }, { value: 'Warm and personal', label: 'Warm and personal', description: 'A note from you to customers' }, { value: 'Feature tour', label: 'Feature tour', description: 'One line per new feature' }],
      input: { label: 'Or write your own answer' } },
    { name: 'send', prompt: 'When should it go out?', required: true,
      choices: [{ value: 'When the app is approved', label: 'When the app is approved' }, { value: 'Tuesday 9:00 AM', label: 'Tuesday 9:00 AM' }] },
  ] },
  { id: 'd-build', kind: 'done', agent: 'atlas', title: 'Build the 1.0 release candidate', summary: 'Built 1.0 (14) from main, ran the test suite and uploaded it to TestFlight. It’s ready for your review.' },
  { id: 'q-calls', kind: 'question', agent: 'scout', title: 'Line up launch-day customer calls', items: [
    { name: 'who', prompt: 'Which customers should Scout invite?', required: true, multiple: true,
      choices: [{ value: 'Beta testers', label: 'Beta testers', description: '38 people' }, { value: 'Paying teams', label: 'Paying teams', description: '12 workspaces' }, { value: 'Waitlist', label: 'Waitlist', description: '410 people' }] },
  ] },
]

function AskCard({ asks, index, setIndex, onResolve, where }: {
  asks: Ask[]; index: number; setIndex: (n: number) => void; onResolve: (ask: Ask, note: string) => void; where: 'app' | 'mac'
}) {
  const [changing, setChanging] = React.useState(false)
  const [reply, setReply] = React.useState('')
  const ask = asks[Math.min(index, asks.length - 1)]
  React.useEffect(() => { setChanging(false); setReply('') }, [ask?.id])
  if (!ask) return null
  const agent = AGENTS[ask.agent]
  return <section className={'ask-card' + (where === 'mac' ? ' ask-mac' : '')} role="dialog" aria-label={ask.kind === 'question' ? `${agent.name} asks` : `${agent.name} finished a task`}>
    <header className="ask-head">
      <Avatar id={ask.agent} size={20} />
      <span className="ask-who"><strong>{agent.name}</strong> {ask.kind === 'question' ? 'needs an answer' : 'finished a task'}</span>
      <span className="flex-1" />
      {asks.length > 1 ? <span className="ask-count">
        <Button variant="ghost" size="icon-sm" aria-label="Previous" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft size={14} /></Button>
        {index + 1} of {asks.length}
        <Button variant="ghost" size="icon-sm" aria-label="Next" disabled={index >= asks.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={14} /></Button>
      </span> : null}
      <Button variant="ghost" size="icon-sm" aria-label="Answer later" onClick={() => onResolve(ask, 'later')}><X size={14} /></Button>
    </header>
    <button type="button" className="ask-source" onClick={() => toast('Opens the thread', { description: 'Your place here is kept.' })}>
      {ask.kind === 'done' ? <Check size={13} /> : <MessageSquare size={13} />}<span>{ask.title}</span><ArrowUpRight size={12} />
    </button>
    {ask.kind === 'question'
      ? <div className="ask-form"><QuestionnairePanel key={ask.id} items={ask.items} submitLabel={`Send to ${agent.name}`} onAnswers={() => onResolve(ask, 'answered')} /></div>
      : <div className="ask-done">
        <p className="ask-summary">{ask.summary}</p>
        {changing ? <div className="ask-reply">
          <Textarea autoFocus rows={2} value={reply} placeholder={`What should ${agent.name} change?`} aria-label="Changes to request"
            onChange={e => setReply(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && reply.trim()) { e.preventDefault(); onResolve(ask, 'changes') } }} />
          <div className="ask-actions"><Button variant="ghost" size="sm" onClick={() => setChanging(false)}>Cancel</Button><span className="flex-1" /><Button size="sm" disabled={!reply.trim()} onClick={() => onResolve(ask, 'changes')}>Send to {agent.name}</Button></div>
        </div> : <div className="ask-actions">
          <Button size="sm" onClick={() => onResolve(ask, 'approved')}>Approve</Button>
          <Button variant="ghost" size="sm" onClick={() => setChanging(true)}>Request changes</Button>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={() => toast('Opens the task', { description: 'Your place here is kept.' })}>Open</Button>
        </div>}
      </div>}
    <p className="ask-foot">{where === 'mac' ? 'Stays here until you answer or close it · Overlay keeps working in the background' : 'Answers go to the thread · You stay on this page'}</p>
  </section>
}

function App() {
  const [dark, setDark] = React.useState(true)
  const [view, setView] = React.useState<View>(() => (location.hash.slice(1) as View) || 'steer')
  const [collapsed, setCollapsed] = React.useState(false)
  const [sidebarOpen, setSidebarOpen] = React.useState(false)
  const [msgs, setMsgs] = React.useState<Msg[]>([])
  const [queue, setQueue] = React.useState<Queued[]>([])
  const [draft, setDraft] = React.useState('')
  const [asks, setAsks] = React.useState<Ask[]>([])
  const [askIndex, setAskIndex] = React.useState(0)
  const bodyRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLTextAreaElement>(null)

  const streaming = msgs.find(m => m.kind === 'agent' && !m.stopped && m.shown < m.chunks.length) as Extract<Msg, { kind: 'agent' }> | undefined
  const running = Boolean(streaming)

  React.useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  React.useEffect(() => { history.replaceState(null, '', '#' + view) }, [view])
  React.useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }) }, [msgs, view])

  // One sentence at a time; a slow first reply leaves room to steer it.
  React.useEffect(() => {
    if (!streaming) return
    const t = setTimeout(() => setMsgs(list => list.map(m => m.id === streaming.id && m.kind === 'agent' ? { ...m, shown: m.shown + 1 } : m)), streaming.shown === 0 ? 1200 : streaming.id === 'a0' ? 3500 : 1400)
    return () => clearTimeout(t)
  }, [streaming])

  function reset() {
    setMsgs([
      { id: 'u0', kind: 'user', time: '10:02 AM', text: 'Plan the iOS launch for next week. Use the team.' },
      { id: 'a0', kind: 'agent', author: 'overlay', time: '10:02 AM', chunks: FIRST_REPLY, shown: 0 },
    ])
    setQueue([]); setDraft(''); setAskIndex(0)
    setAsks(view === 'steer' ? [] : ASKS)
  }
  function replay() { reset(); setTimeout(() => inputRef.current?.focus(), 0) }

  /** Steer: the message lands in the thread now, the running reply stops where it is, and a new reply starts at once. */
  function sendNow(text: string, steered: boolean) {
    const time = now()
    setMsgs(list => [
      // A reply that hadn't said anything yet is dropped rather than left empty.
      ...list.flatMap(m => m.kind === 'agent' && !m.stopped && m.shown < m.chunks.length ? (m.shown === 0 ? [] : [{ ...m, stopped: true }]) : [m]),
      { id: nid(), kind: 'user', time, text, steered },
      { id: nid(), kind: 'agent', author: 'overlay', time, chunks: replyTo(text), shown: 0 },
    ])
  }
  function submit(mode: 'steer' | 'queue') {
    const text = draft.trim(); if (!text) return
    if (running && mode === 'queue') setQueue(q => [...q, { id: nid(), text }])
    else sendNow(text, running)
    setDraft('')
  }
  function stop() { setMsgs(list => list.map(m => m.kind === 'agent' && m.shown < m.chunks.length ? { ...m, stopped: true } : m)) }

  function resolve(ask: Ask, note: string) {
    const agent = AGENTS[ask.agent].name
    if (note === 'later') toast('Saved for later', { description: `It’s in Needs you, and ${agent} keeps waiting.` })
    else if (note === 'answered') toast(`Sent to ${agent}`, { description: `${agent} is continuing in “${ask.title}”.` })
    else if (note === 'approved') toast('Approved', { description: `${ask.title} is done.` })
    else toast(`Sent to ${agent}`, { description: `${agent} is back on “${ask.title}”.` })
    setAsks(list => { const next = list.filter(a => a.id !== ask.id); setAskIndex(i => Math.min(i, Math.max(next.length - 1, 0))); return next })
  }

  React.useEffect(() => { reset() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // A queued message sends when the response finishes.
  React.useEffect(() => {
    if (running || queue.length === 0) return
    const [next, ...rest] = queue
    const t = setTimeout(() => { setQueue(rest); sendNow(next.text, false) }, 600)
    return () => clearTimeout(t)
  }, [running, queue]) // eslint-disable-line react-hooks/exhaustive-deps

  const narrow = () => window.innerWidth < 768
  const toggleSidebar = () => { if (narrow()) { setCollapsed(false); setSidebarOpen(!sidebarOpen) } else setCollapsed(!collapsed) }
  const unchanged = (what: string) => toast(`${what} is unchanged in this proposal`)
  const goView = (next: View) => { setView(next); setSidebarOpen(false); setAskIndex(0); setAsks(next === 'steer' ? [] : ASKS) }

  /* ---------- The thread ---------- */
  const hasText = draft.trim().length > 0
  const threadMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={toggleSidebar}><PanelLeft size={16} /></Button>
      <span className="crumb">Workspace</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb">Agents</span><ChevronRight size={13} className="crumb-sep" />
      <span className="crumb crumb-agent"><OverlayMark size={16} />Overlay</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb-current">{THREAD_TITLE}</span>
      <span className="flex-1" />
      <Button variant="ghost" size="sm" className="replay" onClick={replay}><RotateCcw size={13} />Replay</Button>
    </header>
    <div className="thread-body" ref={bodyRef}>
      <div className="thread-col">
        <p className="day-divider">SAT, DEC 19, 2026</p>
        {msgs.map(m => m.kind === 'user'
          ? <div key={m.id} className="msg"><div className="msg-avatar"><Me /></div><div className="msg-body">
            <p className="msg-head"><strong>Divyansh</strong><span>{m.time}</span>{m.steered ? <span className="steer-tag"><CornerDownLeft size={11} />Steered</span> : null}</p>
            <p>{m.text}</p></div></div>
          : <div key={m.id} className="msg"><div className="msg-avatar"><Avatar id={m.author} /></div><div className="msg-body">
            <p className="msg-head"><strong>{AGENTS[m.author].name}</strong><span>{m.time}</span></p>
            {m.shown === 0 && !m.stopped ? <p className="thinking"><span className="dots" aria-hidden><i /><i /><i /></span>Thinking</p> : <p>{m.chunks.slice(0, m.shown).join('')}</p>}
            {m.stopped ? <p className="stopped-note">Stopped to read your message</p> : null}
          </div></div>)}
      </div>
    </div>
    <div className="composer-wrap">
      <div className="composer-anchor">
        {queue.length ? <div className="queue-tray" aria-label="Queued messages">
          <div className="queue-head"><ListEnd size={13} /><span>{queue.length} queued</span><span className="queue-status">{running ? 'Sends when the response finishes' : 'Sending'}</span></div>
          <ol>{queue.map((q, i) => <li key={q.id} className="queue-row">
            <span className="queue-n">{i + 1}</span><span className="queue-text">{q.text}</span>
            <span className="queue-actions">
              <Button variant="ghost" size="sm" className="queue-steer" onClick={() => { setQueue(list => list.filter(x => x.id !== q.id)); sendNow(q.text, running) }}><CornerDownLeft size={13} />{running ? 'Steer now' : 'Send now'}</Button>
              <Button variant="ghost" size="icon-sm" aria-label="Edit queued message" disabled={hasText} onClick={() => { setDraft(q.text); setQueue(list => list.filter(x => x.id !== q.id)) }}><Pencil size={13} /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Remove queued message" onClick={() => setQueue(list => list.filter(x => x.id !== q.id))}><X size={13} /></Button>
            </span>
          </li>)}</ol>
        </div> : null}
        <div className={'composer composer-chat' + (queue.length ? ' with-queue' : '')} data-slot="prompt-input">
          <Button variant="ghost" size="icon" className="composer-icon" aria-label="Add" onClick={() => unchanged('Attachments')}><Plus size={16} /></Button>
          <Textarea ref={inputRef} rows={1} aria-label="Message" value={draft}
            placeholder={running ? `Steer Overlay, or ${MOD}↵ to queue` : 'Message Overlay, or @ an agent to bring it in'}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(e.metaKey || e.ctrlKey ? 'queue' : 'steer') } }} />
          {running && hasText ? <span className="key-hint">↵ steer · {MOD}↵ queue</span> : null}
          {running && !hasText
            ? <Button variant="primary" size="icon" className="send" aria-label="Stop" onClick={stop}><Square size={13} fill="currentColor" /></Button>
            : <Button variant="primary" size="icon" className="send" aria-label={running ? 'Steer' : 'Send'} title={running ? `Steer (↵) · queue (${MOD}↵)` : 'Send (↵)'} disabled={!hasText} onClick={() => submit('steer')}><ArrowUp size={17} strokeWidth={2} /></Button>}
        </div>
      </div>
    </div>
  </div>

  /* ---------- Somewhere else in the app: the Work list ---------- */
  const workMain = <div data-slot="app-screen-main" className="screen-main">
    <header data-slot="app-screen-header" className="work-header">
      <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={toggleSidebar}><PanelLeft size={16} /></Button>
      <span className="crumb">Workspace</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb">Work</span><ChevronRight size={13} className="crumb-sep" /><span className="crumb-current">List</span>
      <span className="flex-1" />
      <Button variant="ghost" size="sm" className="replay" onClick={() => { setAsks(ASKS); setAskIndex(0) }}><RotateCcw size={13} />Replay</Button>
    </header>
    <div className="work-body"><div className="work-list">
      <div className="group-head"><ChevronDown size={14} /><span>In progress</span><span className="group-count">3</span></div>
      {[['Build the 1.0 release candidate', 'atlas'], ['Write the launch email', 'quill'], ['Line up launch-day customer calls', 'scout']].map(([t, a]) => <div key={t} className="work-row">
        <span className="dot-progress" /><span className="row-title">{t}</span>
        <span className="row-meta"><span className="parent">{THREAD_TITLE}</span>{asks.some(x => x.title === t) ? <span className="needs-pill">Needs you</span> : null}<Avatar id={a as AgentId} size={20} /></span>
      </div>)}
    </div></div>
    {asks.length ? <div className="ask-dock"><AskCard asks={asks} index={askIndex} setIndex={setAskIndex} onResolve={resolve} where="app" /></div> : null}
  </div>

  /* ---------- On the Mac, with Overlay in the background ---------- */
  const mac = <div className="mac">
    <div className="mac-menubar"><span className="mac-apple" aria-hidden></span><strong>Keynote</strong><span>File</span><span>Edit</span><span>View</span><span className="flex-1" />
      <span className="mac-overlay-item"><OverlayMark size={14} />{asks.length ? <em>{asks.length}</em> : null}</span><span>Sat 4:12 PM</span></div>
    <div className="mac-window"><div className="mac-titlebar"><i /><i /><i /><span>Launch keynote.key</span></div>
      <div className="mac-canvas"><div className="slide"><h2>Overlay 1.0</h2><p>Your company, with a team of agents</p></div></div></div>
    {asks.length ? <div className="mac-dock-panel"><AskCard asks={asks} index={askIndex} setIndex={setAskIndex} onResolve={resolve} where="mac" /></div>
      : <div className="mac-empty"><p>All answered. Overlay stayed in the background the whole time.</p><Button variant="secondary" size="sm" onClick={() => { setAsks(ASKS); setAskIndex(0) }}><RotateCcw size={13} />Replay</Button></div>}
  </div>

  const shell = <div data-app-shell className={'shell' + (sidebarOpen ? ' sidebar-open' : '')}>
    <div className="workspace-navigation">
      <DoubleSidebar brand={<OverlayMark size={24} />} railBrand={<OverlayMark size={24} />} title={view === 'ask' ? 'Work' : 'Agents'}
        themePreset={dark ? 'default-dark' : 'default-light'} collapsed={collapsed} onCollapsedChange={setCollapsed} resizable keyboardShortcut
        panelKind={view === 'ask' ? 'work' : 'agents'} scope="workspace"
        panelNav={view === 'ask' ? { activeId: 'workspace', activeChildId: 'workspace:list', onSelect: () => unchanged('Other views'),
          items: [{ id: 'workspace', label: 'Workspace', children: [{ id: 'workspace:list', label: 'List', icon: List }, { id: 'workspace:board', label: 'Board', icon: LayoutGrid }] }] } : undefined}
        sectionRows={view === 'ask' ? [{ id: 'needs-you', label: 'Needs you', badgeCount: asks.length || undefined }, { id: 'all', label: 'Everything' }] : undefined}
        renderSection={(id) => <SidebarMenuSub className="ml-0 border-l-0 pl-0">{(id === 'needs-you' ? asks : []).map((a, i) => <SidebarMenuSubItem key={a.id}>
          <SidebarMenuSubButton onClick={() => setAskIndex(i)} className="h-8 gap-2.5 text-sm"><Avatar id={a.agent} size={14} /><span className="flex-1 truncate">{a.title}</span></SidebarMenuSubButton></SidebarMenuSubItem>)}</SidebarMenuSub>}
        onSearch={() => unchanged('Search')}
        items={[
          { id: 'agents', label: 'Agents', icon: Bot, active: view === 'steer', onSelect: () => goView('steer') },
          { id: 'chats', label: 'Chats', icon: MessageSquare, onSelect: () => unchanged('Chats') },
          { id: 'work', label: 'Work', icon: ListChecks, active: view === 'ask', onSelect: () => goView('ask') },
          { id: 'files', label: 'Files', icon: Folder, onSelect: () => unchanged('Files') },
          { id: 'automations', label: 'Automations', icon: Workflow, onSelect: () => unchanged('Automations') },
        ]}
        footerItems={[{ id: 'theme', label: 'Toggle theme', icon: Sun, onSelect: () => setDark(!dark) }, { id: 'help', label: 'Help', icon: CircleHelp, onSelect: () => unchanged('Help') }, { id: 'settings', label: 'Settings', icon: Settings, onSelect: () => unchanged('Settings') }]}
        account={<Button variant="ghost" size="icon" className="account-avatar" aria-label="Workspace and account" onClick={() => unchanged('Account')}>DL</Button>}
      >{view === 'steer' ? <div className="agents-panel">
        <button type="button" className="agent-hero active"><OverlayMark size={30} /><span>Overlay</span></button>
        <div className="agent-threads"><button type="button" className="thread-row active"><span>{THREAD_TITLE}</span></button></div>
        {(['atlas', 'quill', 'scout'] as AgentId[]).map(id => <button type="button" key={id} className="agent-row" onClick={() => unchanged('Other agents’ threads')}>
          <Avatar id={id} /><span className="agent-row-text"><span>{AGENTS[id].name}</span><small>{AGENTS[id].role}</small></span><ChevronRight size={14} className="muted" /></button>)}
      </div> : null}</DoubleSidebar>
      <Button className="mobile-sidebar-close" variant="ghost" size="icon-sm" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)}><X size={16} /></Button>
    </div>
    <main className="app-main"><div data-slot="app-screen-shell" className="screen-shell"><div data-slot="app-screen-layout" className="screen-layout">{view === 'steer' ? threadMain : workMain}</div></div></main>
  </div>

  return <ShellAdapterProvider value={{ Link: (p) => <a {...p} />, rememberScope: () => undefined }}>
    <div className="preview-bar"><span>Design preview <span className="preview-muted">/ {view === 'steer' ? `Enter steers a running reply, ${MOD}+Enter queues` : view === 'ask' ? 'Questions and finished work come to you, wherever you are in Overlay' : 'The same card floats over other apps on your Mac'}</span></span><div>
      <span className="day-switch" role="group" aria-label="Screen">
        <Button variant="ghost" size="sm" aria-pressed={view === 'steer'} className={view === 'steer' ? 'on' : ''} onClick={() => goView('steer')}>Steer and queue</Button>
        <Button variant="ghost" size="sm" aria-pressed={view === 'ask'} className={view === 'ask' ? 'on' : ''} onClick={() => goView('ask')}>Questions in Overlay</Button>
        <Button variant="ghost" size="sm" aria-pressed={view === 'mac'} className={view === 'mac' ? 'on' : ''} onClick={() => goView('mac')}>On your Mac</Button>
      </span>
      <Button variant="ghost" size="icon-sm" aria-label="Toggle theme" onClick={() => setDark(!dark)}><Sun size={15} /></Button>
    </div></div>
    {view === 'mac' ? mac : shell}
    <Toaster theme={dark ? 'dark' : 'light'} position="top-center" visibleToasts={2} />
  </ShellAdapterProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
