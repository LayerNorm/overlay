import * as React from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUp, Bell, Bot, ChevronDown, ChevronRight, Chrome, Cloud, CloudOff, FolderPlus, Globe2, ImagePlay, Laptop,
  ListChecks, MessageSquare, Monitor, MonitorSmartphone, MoreHorizontal, MousePointerClick, PanelLeft, Plus, RotateCcw,
  Server, Settings, Sun, Workflow, X,
} from 'lucide-react'
import { Button } from '../../../packages/overlay-ui/src/components/ui/button'
import { Switch } from '../../../packages/overlay-ui/src/components/ui/switch'
import { Toaster, toast } from '../../../packages/overlay-ui/src/components/ui/sonner'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../../packages/overlay-ui/src/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../../packages/overlay-ui/src/components/ui/dropdown-menu'
import { DoubleSidebar } from '../../../packages/overlay-shell-react/src/sidebar/DoubleSidebar'
import { OverlayMark } from '../../../packages/overlay-ui/src/components/orb/OverlayMark'
import { PromptInput, PromptInputBody, PromptInputButton } from '../../../packages/overlay-chat-react/src/components/ai-elements/prompt-input'
import { ComposerMenu, ComposerMenuChip, ComposerMenuRow, FolderMenu, PlusMenu } from '../../../src/features/chat/components/ComposerMenus'
import { Creature } from '../../../src/components/orb/Creature'

/*
 * Proposal: two places a thread runs (This computer, Cloud), one Sync toggle for local threads, and computers as a
 * resource any thread can use with the person's permission. Only these parts are new; the shell and composer are the
 * production components.
 */

const COMPUTER = 'MacBook Pro'
const AGENTS = [
  { name: 'Atlas', shape: 'hexagon', color: '#4f8a5b', summary: '1 needs you', tone: 'attention' },
  { name: 'Ledger', shape: 'squircle', color: '#7c5cc4', summary: '' },
  { name: 'Quill', shape: 'triangle', color: '#c8873a', summary: '1 ready', tone: 'ready' },
  { name: 'Scout', shape: 'blob', color: '#5a72b8', summary: '1 working' },
]

type ThreadId = 'new' | 'local' | 'cloud'
type Place = 'local' | 'cloud'
type Viewer = 'this' | 'other'
type Folder = 'overlay' | 'files' | 'none'
type Ask = 'asking' | 'once' | 'thread' | 'denied'

const FOLDER_LABEL: Record<Folder, string> = { overlay: 'overlay', files: 'Overlay Files', none: 'No folder' }

function MiniSwitch({ on }: { on: boolean }) {
  return <span aria-hidden className={'mini-switch' + (on ? ' on' : '')}><span /></span>
}

/** The Sync toggle: last on the right under the message box of a local thread. */
function SyncToggle({ on, onChange }: { on: boolean; onChange(next: boolean): void }) {
  return (
    <Button variant="ghost" size="xs" role="switch" aria-checked={on} aria-label="Sync this thread to the cloud"
      title={on ? 'Saved to your workspace. Readable on any device.' : 'Saved only on this computer.'}
      className="sync-toggle h-6 gap-1.5 px-1.5 text-[11px] font-normal text-(--muted)" onClick={() => onChange(!on)}>
      {on ? <Cloud size={12} strokeWidth={1.75} /> : <CloudOff size={12} strokeWidth={1.75} />}
      <span>{on ? 'Synced' : 'Sync'}</span>
      <MiniSwitch on={on} />
    </Button>
  )
}

function RunsOn({ place, onChange, onSettings }: { place: Place; onChange(place: Place): void; onSettings(): void }) {
  return (
    <ComposerMenu width="w-72" trigger={<ComposerMenuChip Icon={place === 'local' ? Laptop : Cloud} label={place === 'local' ? 'This computer' : 'Cloud'} name="Where this thread runs" />}>
      <ComposerMenuRow Icon={Laptop} label="This computer" note={COMPUTER} selected={place === 'local'} onSelect={() => onChange('local')}
        info="The agent runs here, with every Overlay tool. You can turn on Sync to read it on other devices." />
      <ComposerMenuRow Icon={Cloud} label="Cloud" selected={place === 'cloud'} onSelect={() => onChange('cloud')}
        info="The agent runs in Overlay and keeps going when this computer sleeps. Continue it on any device." />
      <ComposerMenuRow Icon={Settings} label="Computers" onSelect={onSettings} />
    </ComposerMenu>
  )
}

function Composer({ placeholder, footer }: { placeholder: string; footer: React.ReactNode }) {
  const [draft, setDraft] = React.useState('')
  const [tools, setTools] = React.useState<Record<string, boolean>>({})
  const [memory, setMemory] = React.useState(true)
  return (
    <div className="composer-wrap" data-chat-composer>
      <PromptInput>
        <PromptInputBody className="flex items-end gap-1 p-1.5!">
          <PlusMenu
            files
            memory={memory}
            tools={[
              { id: 'web_search', label: 'Web search', Icon: Globe2, selected: Boolean(tools.web_search) },
              { id: 'browser', label: 'Computer browser', Icon: MousePointerClick, selected: Boolean(tools.browser) },
              { id: 'media', label: 'Generate media', Icon: ImagePlay, selected: Boolean(tools.media) },
            ]}
            onAttach={() => toast('Attach files works in every thread, local or cloud.')}
            onMention={() => toast('Mentions work in every thread, local or cloud.')}
            onToggleTool={id => setTools(current => ({ ...current, [id]: !current[id] }))}
            onToggleMemory={() => setMemory(!memory)}
          />
          {/* overlay:raw-control: a mockup stand-in for the production MentionInput. */}
          {/* eslint-disable-next-line no-restricted-syntax */}
          <textarea className="composer-field" rows={1} aria-label="Message" placeholder={placeholder} value={draft} onChange={e => setDraft(e.target.value)} />
          <PromptInputButton aria-label="Send" className="send" onClick={() => { if (draft.trim()) { setDraft(''); toast('Sent (mockup)') } }}><ArrowUp size={18} strokeWidth={1.75} /></PromptInputButton>
        </PromptInputBody>
      </PromptInput>
      <div className="composer-footer">{footer}</div>
    </div>
  )
}

function Fixed({ children, title = 'Set when the thread started' }: { children: React.ReactNode; title?: string }) {
  return <span title={title} className="fixed-chip">{children}</span>
}

function ToolRows({ label, rows }: { label: string; rows: Array<[string, string, string?]> }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="tool-group">
      <Button variant="ghost" className="tool-group-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span>{label}</span></Button>
      {open && <div className="tool-lines">{rows.map(([verb, target, detail], i) => <div key={i} className="tool-line"><span>{verb}</span><span className="tool-target">{target}</span>{detail && <span className="tool-detail">{detail}</span>}</div>)}</div>}
    </div>
  )
}

function Reply({ time, children }: { time: string; children: React.ReactNode }) {
  return <div className="reply"><div className="assistant-label"><OverlayMark size={22} /><strong>Overlay</strong><span className="message-time">{time}</span></div><div className="reply-body">{children}</div></div>
}

function EmptyHero() {
  return <div className="empty-hero"><OverlayMark size={64} motion="blink" /><h1>Overlay</h1><p>Your AI Chief of Staff.</p></div>
}

/** A cloud thread asks before it uses one of the person's computers. The same card shows on that computer. */
function ComputerAsk({ state, onAnswer, onSettings }: { state: Ask; onAnswer(answer: Ask): void; onSettings(): void }) {
  if (state !== 'asking') {
    return <div className="ask-done"><Laptop size={13} strokeWidth={1.75} />{state === 'denied' ? `Not allowed to use ${COMPUTER}` : `Allowed to use ${COMPUTER} ${state === 'thread' ? 'in this thread' : 'once'}`}</div>
  }
  return (
    <div className="ask-card" role="group" aria-label={`Use ${COMPUTER}?`}>
      <div className="ask-head"><span className="ask-icon"><Laptop size={16} strokeWidth={1.75} /></span><div><strong>Use your {COMPUTER}?</strong><p>To open <code>~/Documents/Finance/pricing-2026.xlsx</code> and compare it with what it found.</p></div></div>
      <div className="ask-meta"><span className="online-dot" />Online<span>·</span>Folders: Overlay Files, overlay, Finance<Button variant="ghost" size="xs" className="ask-settings" onClick={onSettings}>Computers</Button></div>
      <div className="ask-actions">
        <Button variant="secondary" size="sm" onClick={() => onAnswer('thread')}>Allow in this thread</Button>
        <Button variant="ghost" size="sm" onClick={() => onAnswer('once')}>Allow once</Button>
        <span className="grow" />
        <Button variant="ghost" size="sm" onClick={() => onAnswer('denied')}>Don’t allow</Button>
      </div>
      <p className="ask-note">Also shown on {COMPUTER}.</p>
    </div>
  )
}

type Device = { id: string; name: string; kind: 'this' | 'mac' | 'cloud' | 'browser'; status: string; online: boolean; detail: string }
const DEVICES: Device[] = [
  { id: 'mbp', name: COMPUTER, kind: 'this', status: 'This computer · Online', online: true, detail: 'macOS · Overlay Desktop 0.12' },
  { id: 'mini', name: 'Mac mini', kind: 'mac', status: 'Last seen 2 hours ago', online: false, detail: 'macOS · Overlay Desktop 0.12' },
  { id: 'chrome', name: 'Chrome', kind: 'browser', status: 'Online', online: true, detail: 'Overlay for Chrome · Your browser, with your sign-ins' },
  { id: 'cloud', name: 'Cloud computer', kind: 'cloud', status: 'Stopped · starts when a thread needs it', online: false, detail: 'Linux · billed by the minute while running' },
]

function DeviceIcon({ kind }: { kind: Device['kind'] }) {
  const Icon = kind === 'cloud' ? Server : kind === 'browser' ? Chrome : kind === 'mac' ? Monitor : Laptop
  return <span className="device-icon"><Icon size={16} strokeWidth={1.75} /></span>
}

function ComputersPage({ viewer }: { viewer: Viewer }) {
  const [open, setOpen] = React.useState<string | null>('mbp')
  const [enabled, setEnabled] = React.useState<Record<string, boolean>>({ mbp: true, mini: true, chrome: true, cloud: true })
  const [standing, setStanding] = React.useState<Record<string, boolean>>({ 'mbp:Overlay': true, 'mini:Overlay': true })
  return (
    <div className="computers">
      <div className="computers-head">
        <div><h1>Computers</h1><p>Where agents can act. Any thread, chat or automation can use them, with your permission.</p></div>
        <Button variant="secondary" size="sm" onClick={() => toast('Add a computer', { description: 'Install Overlay on the device, sign in and turn on “Let agents use this computer”.' })}><Plus size={14} />Add a computer</Button>
      </div>
      <div className="device-list">
        {DEVICES.map(device => {
          const expanded = open === device.id
          return (
            <div key={device.id} className={'device' + (expanded ? ' expanded' : '')}>
              <div className="device-row">
                <Button variant="ghost" className="device-main" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : device.id)}>
                  <DeviceIcon kind={device.kind} />
                  <span className="device-copy"><strong>{device.name}</strong><small>{device.online ? <span className="online-dot" /> : null}{viewer === 'other' && device.kind === 'this' ? 'Online' : device.status}</small></span>
                  <ChevronDown size={14} className={'device-chevron' + (expanded ? '' : ' closed')} />
                </Button>
                <Switch aria-label={device.kind === 'cloud' ? 'Let agents start the cloud computer' : `Let agents use ${device.name}`} checked={enabled[device.id]} onCheckedChange={v => setEnabled({ ...enabled, [device.id]: v })} className="device-switch" />
              </div>
              {expanded && (
                <div className="device-details">
                  <p className="device-detail">{device.detail}</p>
                  {device.kind === 'this' || device.kind === 'mac' ? (
                    <section>
                      <h3>Folders</h3>
                      {['Overlay Files', 'overlay', 'Finance'].slice(0, device.kind === 'this' ? 3 : 1).map(name => <div key={name} className="folder-row"><span>{name}</span><small>{name === 'Overlay Files' ? '~/Overlay Files' : name === 'overlay' ? '~/Downloads/overlay' : '~/Documents/Finance'}</small></div>)}
                      <Button variant="ghost" size="sm" className="add-folder" onClick={() => toast('Opens the system folder dialog on that computer')}><FolderPlus size={14} />Add folder</Button>
                    </section>
                  ) : null}
                  {device.kind !== 'cloud' ? (
                    <section>
                      <h3>Automations may use it without asking</h3>
                      {[{ name: 'Overlay' }, ...AGENTS].map(agent => {
                        const key = `${device.id}:${agent.name}`
                        return (
                          <div key={key} className="toggle-row">
                            {agent.name === 'Overlay' ? <OverlayMark size={18} /> : <Creature shape={(agent as typeof AGENTS[number]).shape} color={(agent as typeof AGENTS[number]).color} size={18} animated={false} label={agent.name} />}
                            <span className="toggle-name">{agent.name}</span>
                            <Switch aria-label={`${agent.name}'s automations may use ${device.name}`} checked={Boolean(standing[key])} onCheckedChange={v => setStanding({ ...standing, [key]: v })} />
                          </div>
                        )
                      })}
                      <p className="device-note">Threads and chats always ask first. Only your own agents are listed: nobody else’s agent can use your computers.</p>
                    </section>
                  ) : <p className="device-note">Belongs to the workspace. Any agent with Cloud computer on can start it.</p>}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function App() {
  const [dark, setDark] = React.useState(() => new URLSearchParams(location.search).get('theme') === 'dark')
  const [collapsed, setCollapsed] = React.useState(false)
  const [sidebarOpen, setSidebarOpen] = React.useState(false)
  const [page, setPage] = React.useState<'thread' | 'computers'>('thread')
  const [thread, setThread] = React.useState<ThreadId>('new')
  const [viewer, setViewer] = React.useState<Viewer>('this')
  // The new thread
  const [place, setPlace] = React.useState<Place>('local')
  const [folder, setFolder] = React.useState<Folder>('overlay')
  const [newSynced, setNewSynced] = React.useState(false)
  // The started local thread
  const [localSynced, setLocalSynced] = React.useState(false)
  const [localFolderInFiles, setLocalFolderInFiles] = React.useState(false)
  // Sync dialogs
  const [asking, setAsking] = React.useState<null | 'new' | 'local'>(null)
  const [choice, setChoice] = React.useState<'folder' | 'thread'>('folder')
  const [stopping, setStopping] = React.useState<null | 'new' | 'local'>(null)
  const [ask, setAsk] = React.useState<Ask>('asking')
  React.useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])

  function go(next: ThreadId) { setPage('thread'); setThread(next); setSidebarOpen(false) }
  function reset() { setPage('thread'); setThread('new'); setViewer('this'); setPlace('local'); setFolder('overlay'); setNewSynced(false); setLocalSynced(false); setLocalFolderInFiles(false); setAsk('asking'); setCollapsed(false); setSidebarOpen(false); toast.dismiss() }
  function changeSync(which: 'new' | 'local', next: boolean) {
    if (!next) { setStopping(which); return }
    const onMac = which === 'local' || folder === 'overlay'
    if (onMac) { setChoice('folder'); setAsking(which); return }
    if (which === 'new') setNewSynced(true)
    toast('This thread now syncs to your workspace.')
  }
  function confirmSync() {
    const which = asking
    setAsking(null)
    if (which === 'new') setNewSynced(true)
    if (which === 'local') { setLocalSynced(true); setLocalFolderInFiles(choice === 'folder') }
    toast(choice === 'folder' ? 'Thread synced. Uploading overlay to Overlay Files…' : 'Thread synced. The folder stays on this computer.',
      choice === 'folder' ? { description: 'The cloud copy is updated after each turn.' } : undefined)
  }
  function confirmStop() {
    if (stopping === 'new') setNewSynced(false)
    if (stopping === 'local') { setLocalSynced(false); setLocalFolderInFiles(false) }
    setStopping(null)
    toast('The cloud copy was deleted. The thread stays on this computer.')
  }
  function openComputers() { setPage('computers'); setSidebarOpen(false) }

  const other = viewer === 'other'
  const localVisible = !other || localSynced
  const title = page === 'computers' ? 'Computers' : thread === 'new' ? 'New thread' : thread === 'local' ? 'Refactor the billing page' : 'Benchmark competitor pricing'

  const threadRow = (id: ThreadId, label: string, meta: React.ReactNode, mark: React.ReactNode) => (
    <Button variant="ghost" className={'thread-row' + (page === 'thread' && thread === id ? ' active' : '')} aria-current={page === 'thread' && thread === id ? 'page' : undefined} onClick={() => go(id)}>
      <span className="thread-mark">{mark}</span><span className="thread-title">{label}</span><span className="thread-meta">{meta}</span>
    </Button>
  )

  let body: React.ReactNode
  if (page === 'computers') body = <ComputersPage viewer={viewer} />
  else if (thread === 'new') {
    const footer = other || place === 'cloud' ? (
      <>
        <RunsOn place={other ? 'cloud' : place} onChange={next => { if (other && next === 'local') { toast('Runs on this device', { description: 'On another device, “This computer” means that device.' }); return } setPlace(next); if (next === 'cloud' && folder === 'overlay') setFolder('files') }} onSettings={openComputers} />
        <FolderMenu label={FOLDER_LABEL[folder === 'overlay' ? 'files' : folder]} disabled={false}
          items={[{ key: 'files', title: 'Overlay Files', selected: folder === 'files', onSelect: () => setFolder('files') }, { key: 'none', title: 'No folder', selected: folder === 'none', onSelect: () => setFolder('none') }]}
          onGitHub={() => toast('GitHub repositories are cloned on the cloud computer')} />
        <span className="grow" />
        <Fixed title="Cloud threads are always saved to your workspace"><Cloud size={12} strokeWidth={1.75} />Synced</Fixed>
      </>
    ) : (
      <>
        <RunsOn place={place} onChange={next => { setPlace(next); if (next === 'cloud' && folder === 'overlay') setFolder('files') }} onSettings={openComputers} />
        <FolderMenu label={FOLDER_LABEL[folder]} disabled={false}
          items={[
            { key: 'overlay', title: 'overlay', note: 'Downloads', path: '~/Downloads/overlay', selected: folder === 'overlay', onSelect: () => setFolder('overlay') },
            { key: 'files', title: 'Overlay Files', note: 'Overlay Files', selected: folder === 'files', onSelect: () => setFolder('files') },
            { key: 'none', title: 'No folder', selected: folder === 'none', onSelect: () => setFolder('none') },
          ]}
          onChoose={() => toast('Opens the system folder dialog')} />
        <span className="grow" />
        <SyncToggle on={newSynced} onChange={next => changeSync('new', next)} />
      </>
    )
    body = (
      <section className="conversation new">
        <EmptyHero />
        <Composer placeholder="What do you want to get done?" footer={footer} />
      </section>
    )
  } else if (thread === 'local') {
    body = (
      <section className="conversation">
        <div className="messages">
          <div className="user-message">The billing page jumps when the plan table loads. Fix it and run the tests.</div>
          <Reply time="10:12 AM">
            <ToolRows label={`Worked for 3m 40s on ${COMPUTER}`} rows={[['Read', 'src/features/billing/PlanTable.tsx'], ['Searched', 'src/features/billing', 'for "useLayoutEffect"'], ['Edited', 'PlanTable.tsx', '+18 −9'], ['Ran', 'bun test src/features/billing', '42 passed']]} />
            <p>The table now reserves its height while plans load, so nothing below it moves. All 42 billing tests pass.</p>
          </Reply>
          <div className="user-message">Nice. Check how the pricing page looks on mobile too.</div>
          <Reply time="10:19 AM">
            <ToolRows label={`Worked for 1m 05s on ${COMPUTER}`} rows={[['Opened', 'localhost:3000/pricing', 'in Computer browser'], ['Took', 'a screenshot', '375 × 812']]} />
            <p>On a phone the plan cards stack cleanly. The only issue is the annual/monthly switch wrapping onto two lines; want me to shorten the labels?</p>
          </Reply>
        </div>
        {other ? (
          <div className="elsewhere" role="note">
            <Laptop size={14} strokeWidth={1.75} />
            <p>This thread runs on {COMPUTER}. Continue it there, or carry it on in the cloud{localFolderInFiles ? ' with the uploaded overlay folder' : ''}.</p>
            <Button variant="secondary" size="sm" onClick={() => { toast('Started a cloud thread from this history', { description: localFolderInFiles ? 'It works in Overlay Files › overlay.' : 'It has no folder.' }); go('cloud') }}><Cloud size={14} />Continue in the cloud</Button>
          </div>
        ) : (
          <Composer placeholder="Add a follow-up..." footer={(
            <>
              <Fixed><Laptop size={12} strokeWidth={1.75} />This computer</Fixed>
              <Fixed><span className="folder-glyph" />overlay{localFolderInFiles ? <span className="also">· also in Overlay Files</span> : null}</Fixed>
              <span className="grow" />
              <SyncToggle on={localSynced} onChange={next => changeSync('local', next)} />
            </>
          )} />
        )}
      </section>
    )
  } else {
    body = (
      <section className="conversation">
        <div className="messages">
          <div className="user-message">Benchmark our pricing against Linear, Notion and Asana, and compare with our 2026 pricing sheet.</div>
          <Reply time="9:41 AM">
            <ToolRows label="Worked for 2m 12s in the cloud" rows={[['Searched the web', 'Linear pricing 2026'], ['Searched the web', 'Notion plans per seat'], ['Read', 'asana.com/pricing']]} />
            <p>I have current list prices for all three. Your 2026 pricing sheet is on your Mac, not in Overlay Files, so I need your computer to read it.</p>
            <ComputerAsk state={ask} onAnswer={setAsk} onSettings={openComputers} />
            {ask === 'once' || ask === 'thread' ? <>
              <ToolRows label={`Worked for 0m 48s on ${COMPUTER}`} rows={[['Opened', '~/Documents/Finance/pricing-2026.xlsx'], ['Read', 'sheet “Plans”', 'rows 1–40']]} />
              <p>Your Business plan sits 18% above Notion and 6% under Asana per seat. The full table is below.</p>
            </> : null}
            {ask === 'denied' ? <p>No problem. Upload the sheet to Overlay Files, or paste the numbers, and I’ll finish the comparison.</p> : null}
          </Reply>
        </div>
        <Composer placeholder="Add a follow-up..." footer={(
          <>
            <Fixed><Cloud size={12} strokeWidth={1.75} />Cloud</Fixed>
            <Fixed><span className="folder-glyph" />No folder</Fixed>
            <span className="grow" />
            {ask === 'thread' ? <Fixed title="Allowed for this thread"><Laptop size={12} strokeWidth={1.75} />Using {COMPUTER}</Fixed> : null}
          </>
        )} />
      </section>
    )
  }

  return <>
    <div className="preview-bar"><span>Design preview <span className="preview-muted">/ Local and cloud threads</span></span><div>
      <span className="preview-label">Viewing on</span>
      <Button variant={other ? 'ghost' : 'secondary'} size="sm" onClick={() => setViewer('this')}>{COMPUTER}</Button>
      <Button variant={other ? 'secondary' : 'ghost'} size="sm" onClick={() => { setViewer('other'); if (thread === 'local' && !localSynced) go('new') }}>Another device</Button>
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
          scope="workspace"
          onSearch={() => toast('Search is unchanged in this proposal')}
          panelAction={{ label: 'New thread', onClick: () => { setPlace('local'); setFolder('overlay'); setNewSynced(false); go('new') } }}
          items={[
            { id: 'agents', label: 'Agents', icon: Bot, active: page === 'thread', onSelect: () => go(thread) },
            { id: 'chats', label: 'Chats', icon: MessageSquare, onSelect: () => toast('Chats get the same Runs on, Sync and computers') },
            { id: 'work', label: 'Work', icon: ListChecks, onSelect: () => toast('Work is unchanged in this proposal') },
            { id: 'automations', label: 'Automations', icon: Workflow, onSelect: () => toast('Automations run in the cloud and use computers only with standing permission (Computers)') },
          ]}
          account={(
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="account-avatar" aria-label="Workspace and account">M</Button></DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="end" className="account-menu">
                <DropdownMenuItem onSelect={openComputers}><MonitorSmartphone size={15} />Computers</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDark(!dark)}><Sun size={15} />Toggle theme</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => toast('Other settings are unchanged')}><Settings size={15} />Settings</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        >
          <div className="agent-card"><OverlayMark size={30} motion="blink" /><span>Overlay</span></div>
          <div className="thread-list">
            {localVisible ? threadRow('local', 'Refactor the billing page', null, localSynced ? <Laptop size={13} strokeWidth={1.75} aria-label="Runs on MacBook Pro" /> : <span className="marks"><Laptop size={13} strokeWidth={1.75} aria-label="Runs on this computer" /><CloudOff size={12} strokeWidth={1.75} aria-label="Not synced" /></span>) : null}
            {threadRow('cloud', 'Benchmark competitor pricing', ask === 'asking' ? <span className="needs">Needs you</span> : null, <Cloud size={13} strokeWidth={1.75} aria-label="Runs in the cloud" />)}
          </div>
          <div className="agent-list">
            {AGENTS.map(agent => (
              <div key={agent.name} className="agent-row">
                <Creature shape={agent.shape} color={agent.color} size={20} animated={false} label={agent.name} />
                <span className="agent-copy">{agent.name}{agent.summary ? <small className={agent.tone ?? ''}>{agent.summary}</small> : null}</span>
                <Button variant="ghost" size="icon-xs" aria-label={`New thread with ${agent.name}`} onClick={() => toast('Only Overlay is interactive in this preview')}><Plus size={14} /></Button>
                <ChevronRight size={13} className="agent-chevron" />
              </div>
            ))}
          </div>
        </DoubleSidebar>
        <Button className="mobile-sidebar-close" variant="ghost" size="icon-sm" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)}><X size={16} /></Button>
      </div>
      <main className="main app-main">
        <header className="header" data-slot="app-screen-header">
          <Button variant="ghost" size="icon-sm" aria-label="Toggle sidebar" onClick={() => { if (window.innerWidth < 768) { setCollapsed(false); setSidebarOpen(!sidebarOpen) } else setCollapsed(!collapsed) }}><PanelLeft size={16} /></Button>
          {page === 'computers' ? <><span className="crumb">Settings</span><ChevronRight size={13} /><span className="breadcrumb-title">Computers</span></> : <>
            <span className="crumb">Workspace</span><ChevronRight size={13} /><span className="crumb">Agents</span><ChevronRight size={13} /><OverlayMark size={18} /><span className="crumb-agent">Overlay</span><ChevronRight size={13} /><span className="breadcrumb-title">{title}</span>
          </>}
          <span className="grow" />
          {page === 'thread' && thread !== 'new' ? <Button variant="ghost" size="icon-sm" aria-label="Thread options" onClick={() => toast('Thread options are unchanged')}><MoreHorizontal size={16} /></Button> : null}
          <Button variant="ghost" size="icon-sm" aria-label="Notifications" onClick={() => toast('Notifications are unchanged')}><Bell size={16} /></Button>
        </header>
        {body}
      </main>
    </div>
    <Dialog open={asking !== null} onOpenChange={open => { if (!open) setAsking(null) }}>
      <DialogContent className="sync-dialog" showCloseButton>
        <DialogTitle>Sync this thread</DialogTitle>
        <DialogDescription>It works in <strong>overlay</strong>, a folder on this computer.</DialogDescription>
        <div className="option-rows" role="radiogroup" aria-label="What to sync">
          {([
            ['folder', 'Thread and folder', 'Uploads overlay to Overlay Files and updates it after each turn. The thread keeps working in the folder on this computer.'],
            ['thread', 'Thread only', 'The folder stays on this computer. Elsewhere the thread can be read, not its files.'],
          ] as const).map(([id, label, text]) => (
            <Button key={id} variant="ghost" role="radio" aria-checked={choice === id} className={'option-row' + (choice === id ? ' selected' : '')} onClick={() => setChoice(id)}>
              <span className="radio" aria-hidden>{choice === id ? <span /> : null}</span>
              <span className="option-copy"><strong>{label}</strong><small>{text}</small></span>
            </Button>
          ))}
        </div>
        <div className="dialog-actions"><Button variant="ghost" size="sm" onClick={() => setAsking(null)}>Cancel</Button><Button size="sm" onClick={confirmSync}>Sync</Button></div>
      </DialogContent>
    </Dialog>
    <Dialog open={stopping !== null} onOpenChange={open => { if (!open) setStopping(null) }}>
      <DialogContent className="sync-dialog" showCloseButton>
        <DialogTitle>Stop syncing?</DialogTitle>
        <DialogDescription>The copy in your workspace is deleted, including any uploaded folder. The thread stays on this computer.</DialogDescription>
        <div className="dialog-actions"><Button variant="ghost" size="sm" onClick={() => setStopping(null)}>Cancel</Button><Button variant="danger" size="sm" onClick={confirmStop}>Stop syncing</Button></div>
      </DialogContent>
    </Dialog>
    <Toaster theme={dark ? "dark" : "light"} position="top-center" visibleToasts={3} />
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
