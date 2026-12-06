'use client'

// Extensions > Apps: small single-file HTML apps (custom UI) that people and agents build, opened in Overlay.
import { useMemo, useState } from 'react'
import { AppWindow, ArrowLeft, Code, Eye, Maximize2, PenLine, Sparkles, Trash2 } from 'lucide-react'
import { Button, Input, Textarea, toast } from '@overlay/ui'
import { ExtensionCatalogDeleteDialog, ExtensionCatalogPage, type ExtensionCatalogEntry } from '@overlay/modules-react/extensions'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { ExtensionsScreen } from '@/components/layout/extensions/ExtensionsScreen'
import { PageSubviewTabs } from '@/components/layout/PageSubviewTabs'
import { ScopeItemActions } from '@/components/layout/ScopeItemActions'
import { useExtensionsIntent, useExtensionsRoute } from '@/hooks/use-extensions-route'
import { usePanelListView, usePanelScope } from '@/hooks/use-panel-scope'
import { useWorkspaceCreateAccess } from '@/hooks/use-workspace-create-access'
import { newItemScope, scopeForNewItem } from '@/shared/workspaces/panel-scope'
import { useAppCommands, useLiveApp, useLiveApps, type AppSummary } from '@/hooks/use-apps'
import { APP_TEMPLATES, BLANK_APP_HTML, type AppTemplate } from '@/features/extension-apps/lib/app-templates'
import { AppFrame } from '@/features/extension-apps/components/AppFrame'

type Screen =
  | { kind: 'catalog' }
  | { kind: 'open'; appId: string }
  | { kind: 'edit'; appId?: string; preset?: { name: string; description: string; html: string } }

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export default function AppsView() {
  const scope = usePanelScope()
  const listView = usePanelListView()
  const { canCreate } = useWorkspaceCreateAccess()
  const canAdd = canCreate('extension', scopeForNewItem(scope))
  const route = useExtensionsRoute()
  const live = useLiveApps(listView)
  const apps = useMemo<AppSummary[]>(() => live ?? [], [live])
  const loading = live === undefined
  const commands = useAppCommands()
  const [screen, setScreen] = useState<Screen>({ kind: 'catalog' })
  const [deleting, setDeleting] = useState<AppSummary | null>(null)

  // Agents link to ?view=apps&id=<appId> (save_app returns that url); ?add=1 opens a new app.
  useExtensionsIntent<Screen>(route, ({ add, id }) => {
    if (add) return canAdd ? { kind: 'edit', preset: { name: '', description: '', html: BLANK_APP_HTML } } : null
    if (!id) return null
    return { kind: 'open', appId: id }
  }, setScreen)

  function removeApp(app: AppSummary) {
    void commands.remove(app._id).then(
      () => toast(`${app.name || 'App'} deleted`),
      () => toast.error('Could not delete this app.'),
    )
  }

  if (screen.kind === 'open') {
    return <AppRunner appId={screen.appId} onBack={() => setScreen({ kind: 'catalog' })} onEdit={() => setScreen({ kind: 'edit', appId: screen.appId })} />
  }
  if (screen.kind === 'edit') {
    return (
      <AppEditor
        appId={screen.appId}
        preset={screen.preset}
        onClose={(savedId) => setScreen(savedId ? { kind: 'open', appId: savedId } : { kind: 'catalog' })}
        onCreate={async (values) => String(await commands.create({ ...values, scope: newItemScope(scope) }))}
        onUpdate={async (appId, values, expectedUpdatedAt) => { await commands.update({ appId, ...values, expectedUpdatedAt }) }}
      />
    )
  }

  const appEntry = (app: AppSummary): ExtensionCatalogEntry => ({
    id: app._id,
    name: app.name || 'Untitled app',
    description: app.description || (app.origin === 'agent' ? 'Built by an agent' : undefined),
    logo: { kind: 'icon', icon: AppWindow },
    onOpen: () => setScreen({ kind: 'open', appId: app._id }),
    menu: app.canEdit
      ? [
        { label: 'Open', icon: Maximize2, onSelect: () => setScreen({ kind: 'open', appId: app._id }) },
        { label: 'Edit', icon: PenLine, onSelect: () => setScreen({ kind: 'edit', appId: app._id }) },
        { label: 'Delete', icon: Trash2, onSelect: () => setDeleting(app) },
      ]
      : [{ label: 'Open', icon: Maximize2, onSelect: () => setScreen({ kind: 'open', appId: app._id }) }],
  })

  const templateEntry = (template: AppTemplate): ExtensionCatalogEntry => {
    const added = apps.find(app => sameName(app.name, template.name))
    if (added) return appEntry(added)
    const open = () => setScreen({ kind: 'edit', preset: { name: template.name, description: template.description, html: template.html } })
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      logo: { kind: 'icon', icon: Sparkles },
      onOpen: open,
      onAdd: canAdd ? open : undefined,
    }
  }

  const agentBuilt = apps.filter(app => app.origin === 'agent')
  const created = apps.filter(app => app.origin !== 'agent')
  const yours = [
    { id: 'created', title: scope === 'workspace' ? 'Shared in workspace' : 'Created by you', items: created.map(appEntry) },
    { id: 'agents', title: 'Built by agents', items: agentBuilt.map(appEntry) },
  ]
  const browse = [{ id: 'templates', title: 'Templates', items: APP_TEMPLATES.map(templateEntry) }]
  const openSection = route.category ? browse.find(section => section.id === route.category) : undefined
  const newApp = () => setScreen({ kind: 'edit', preset: { name: '', description: '', html: BLANK_APP_HTML } })

  return (
    <ExtensionsScreen title="Apps" sectionTitle={openSection?.title} overviewHref={route.overviewHref}>
      <ExtensionCatalogPage
        title="Apps"
        subtitle="Mini apps with their own UI. Ask an agent to build one, or write your own."
        noun="apps"
        icon={AppWindow}
        yoursLabel={scope === 'workspace' ? 'Workspace' : 'Yours'}
        loading={loading}
        browse={browse}
        yours={yours}
        yoursEmpty={{ title: 'No apps yet', body: 'Ask an agent to "build me an app that…", or start from a template.' }}
        addOptions={canAdd ? [{ id: 'write', label: 'New app', icon: Code, onSelect: newApp }] : undefined}
        category={route.category}
        onCategoryChange={route.openCategory}
        noResults={canAdd
          ? { body: 'Check the spelling, or build a new app.', action: { label: 'New app', onSelect: newApp } }
          : { body: 'Check the spelling and try again.' }}
      />
      {deleting ? (
        <ExtensionCatalogDeleteDialog
          name={deleting.name || 'this app'}
          kind="app"
          onCancel={() => setDeleting(null)}
          onConfirm={() => { const app = deleting; setDeleting(null); removeApp(app) }}
        />
      ) : null}
    </ExtensionsScreen>
  )
}

/** An app open full size, like an app window, with its scope actions. */
function AppRunner({ appId, onBack, onEdit }: { appId: string; onBack: () => void; onEdit: () => void }) {
  const app = useLiveApp(appId)
  const title = app?.name ?? 'App'
  return (
    <AppScreenShell
      header={(
        <AppScreenHeader
          title={title}
          leading={<Button variant="ghost" size="icon-sm" aria-label="Back to Apps" onClick={onBack}><ArrowLeft size={16} /></Button>}
          tabs={<PageSubviewTabs />}
          actions={app ? (
            <div className="flex items-center gap-2">
              <ScopeItemActions kind="extension" resource="apps" item={app} variant="header" />
              {app.canEdit && app.archivedAt === undefined ? <Button variant="outline" size="sm" onClick={onEdit}><PenLine size={14} />Edit</Button> : null}
            </div>
          ) : null}
        />
      )}
    >
      <AppScreenBody padding="none" maxWidth="none" className="h-full">
        {app === undefined ? <div className="p-6 text-sm text-(--muted)">Loading app…</div> : null}
        {app === null ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-(--muted)">
            <p>This app doesn&apos;t exist or isn&apos;t shared with you.</p>
            <Button variant="outline" onClick={onBack}><ArrowLeft size={14} />Back to Apps</Button>
          </div>
        ) : null}
        {app ? <AppFrame title={app.name} appId={app._id} version={app.updatedAt} /> : null}
      </AppScreenBody>
    </AppScreenShell>
  )
}

interface AppValues { name: string; description: string; html: string }

/** Code on the left, live sandboxed preview on the right. */
function AppEditor({ appId, preset, onClose, onCreate, onUpdate }: {
  appId?: string
  preset?: AppValues
  onClose: (savedId?: string) => void
  onCreate: (values: AppValues) => Promise<string>
  onUpdate: (appId: string, values: AppValues, expectedUpdatedAt: number) => Promise<void>
}) {
  const existing = useLiveApp(appId ?? null)
  const loaded = !appId || existing !== undefined
  const [values, setValues] = useState<AppValues | null>(preset ?? null)
  const [preview, setPreview] = useState(preset?.html ?? '')
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [view, setView] = useState<'split' | 'preview'>('split')
  if (appId && existing && values === null) {
    setValues({ name: existing.name, description: existing.description, html: existing.html })
    setPreview(existing.html)
    setBaseUpdatedAt(existing.updatedAt)
  }
  const readOnly = Boolean(appId && existing && !existing.canEdit)

  async function save() {
    if (!values || saving) return
    setSaving(true)
    try {
      if (appId) {
        await onUpdate(appId, values, baseUpdatedAt ?? 0)
        toast('App saved')
        onClose(appId)
      } else {
        onClose(await onCreate(values))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      toast.error(message.includes('APP_INVALID:conflict') ? 'This app changed elsewhere. Reopen it to edit the newest version.' : 'Could not save this app.')
    } finally {
      setSaving(false)
    }
  }

  const set = (key: keyof AppValues, value: string) => setValues(current => (current ? { ...current, [key]: value } : current))

  return (
    <AppScreenShell
      header={(
        <AppScreenHeader
          title={appId ? `Edit ${values?.name || 'app'}` : 'New app'}
          leading={<Button variant="ghost" size="icon-sm" aria-label="Back to Apps" onClick={() => onClose()}><ArrowLeft size={16} /></Button>}
          tabs={<PageSubviewTabs />}
          actions={(
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setView(view === 'split' ? 'preview' : 'split')}>
                {view === 'split' ? <><Eye size={14} />Preview only</> : <><Code size={14} />Show code</>}
              </Button>
              <Button variant="outline" size="sm" onClick={() => onClose()}>Cancel</Button>
              {readOnly ? null : (
                <Button variant="primary" size="sm" disabled={!values?.name.trim() || !values?.html.trim() || saving} onClick={() => void save()}>
                  {saving ? 'Saving…' : appId ? 'Save' : 'Create app'}
                </Button>
              )}
            </div>
          )}
        />
      )}
    >
      <AppScreenBody padding="none" maxWidth="none" className="h-full">
        {!loaded || !values ? <div className="p-6 text-sm text-(--muted)">Loading app…</div> : (
          <div className="flex h-full min-h-0 flex-col md:flex-row">
            {view === 'split' ? (
              <div className="flex min-h-0 flex-col gap-3 border-(--border) p-4 md:w-[44%] md:border-r">
                <Input aria-label="Name" placeholder="App name" readOnly={readOnly} value={values.name} onChange={event => set('name', event.target.value)} />
                <Input aria-label="Description" placeholder="What does it do?" readOnly={readOnly} value={values.description} onChange={event => set('description', event.target.value)} />
                <Textarea
                  aria-label="HTML"
                  spellCheck={false}
                  readOnly={readOnly}
                  value={values.html}
                  onChange={event => set('html', event.target.value)}
                  onBlur={() => setPreview(values.html)}
                  className="min-h-[240px] flex-1 resize-none font-mono text-xs leading-relaxed"
                />
                <div className="flex items-center justify-between text-xs text-(--muted)">
                  <span>One HTML file with inline CSS and JS. It runs sandboxed.</span>
                  <Button variant="ghost" size="sm" onClick={() => setPreview(values.html)}>Run</Button>
                </div>
              </div>
            ) : null}
            <div className="min-h-[320px] flex-1">
              <AppFrame title={`${values.name || 'App'} preview`} draftHtml={preview} />
            </div>
          </div>
        )}
      </AppScreenBody>
    </AppScreenShell>
  )
}
