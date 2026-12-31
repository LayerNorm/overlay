export const OVERLAY_LINK_HOSTS: ReadonlySet<string> = new Set([
  'overlay.works',
  'getoverlay.io',
  'www.getoverlay.io',
])
const SECTIONS = new Set([
  'memories',
  'members',
  'models',
  'billing',
  'notifications',
  'webhooks',
  'voice',
  'account',
  'help',
  'import',
])

export async function activateLinkWorkspace(
  target: unknown,
  active: string | null,
  switchWorkspace: (id: string) => Promise<void>,
): Promise<boolean> {
  if (typeof target !== 'string' || !target.trim() || target.length > 256 || target === active)
    return false
  await switchWorkspace(target)
  return true
}

/** On the web a chat or agent is named in the query: /chat?view=dms&id=…, /agents?agent=…&id=… */
function webConversation(path: string, params: URLSearchParams): string | null {
  const id = params.get('id') ?? (path === '/agents' ? params.get('agent') : null)
  if ((path !== '/chat' && path !== '/agents') || !id || !/^[A-Za-z0-9_-]+$/.test(id)) return null
  const view = params.get('view') ?? ''
  const kind = path === '/agents' ? params.get('id') ? 'dm' : 'agent' : view === 'dms' ? 'dm' : /channels$/.test(view) ? 'channel' : 'chat'
  const workspaceId = params.get('workspaceId')
  const message = params.get('message')
  const place = [
    ...(workspaceId ? [`workspaceId=${encodeURIComponent(workspaceId)}`] : []),
    ...(kind !== 'agent' && message && /^[A-Za-z0-9_-]+$/.test(message) ? [`message=${message}`] : []),
  ]
  return `/${kind}/${id}${place.length ? `?${place.join('&')}` : ''}`
}

/** On the web a file or note is named in the query of its page: /files?file=…, /notes?id=… */
function webFile(path: string, params: URLSearchParams): string | null {
  const content = /^\/api\/v1\/(?:files|outputs)\/([A-Za-z0-9_-]+)\/content\/?$/.exec(path)
  const id = content?.[1] ?? (path === '/files' ? params.get('file') : path === '/notes' ? params.get('id') : null)
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return null
  const workspaceId = params.get('workspaceId')
  return `/${path === '/notes' ? 'note' : 'file'}/${id}${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''}`
}

const PLACE = ['workspaceId', 'conversation', 'type', 'message', 'thread'] as const

/** The page of this app a tapped link stands for, or null when it belongs in the browser. */
export function inAppRoute(url: string): string | null {
  const [path, search] = incomingRoute(url).split('?')
  if (!/^\/(?:file|note|memory|work|agent|dm|chat|channel|thread)\/[A-Za-z0-9_-]+$/.test(path!)) return null
  // Someone else may have written the link, so a page is only told what it needs to find its place.
  const given = new URLSearchParams(search)
  const kept = PLACE.flatMap((name) => { const value = given.get(name); return value && /^[A-Za-z0-9_-]+$/.test(value) ? [`${name}=${value}`] : [] })
  return kept.length ? `${path}?${kept.join('&')}` : path!
}

export function incomingRoute(value: string): string {
  try {
    const url = new URL(value, 'https://overlay.works')
    if (url.protocol !== 'overlay:' && (url.protocol !== 'https:' || !OVERLAY_LINK_HOSTS.has(url.hostname)))
      return '/'
    const incomingPath =
      url.protocol === 'overlay:' && url.host ? `/${url.host}${url.pathname}` : url.pathname
    // The web's own addresses name the workspace first: /app/w/<workspace>/chat?id=…
    const scoped = /^\/app\/w\/([A-Za-z0-9_-]+)(\/.+)$/.exec(incomingPath)
    if (scoped) url.searchParams.set('workspaceId', scoped[1])
    const path = (scoped ? scoped[2] : incomingPath).replace(/^\/app(?=\/)/, '').replace(/^\/agents\//, '/agent/')
    if (path === '/dictate') return '/voice?autoEnable=1'
    if (path === '/auth/mcp-callback') return '/tools'
    if (path === '/account') return '/account'
    if (path === '/workspace' || path === '/settings/workspace') return '/workspace' + url.search
    const memory = path === '/settings' && url.searchParams.get('section') === 'memories' ? url.searchParams.get('memory') : null
    if (memory && /^[A-Za-z0-9_-]+$/.test(memory)) return `/memory/${memory}`
    if (path === '/chat' && url.searchParams.get('view') === 'imported') {
      const chat = url.searchParams.get('imported') ?? '', from = url.searchParams.get('from') ?? ''
      // Coding chats have ids like `codex:<id>` and stay on the computer they came from.
      if (/^[A-Za-z0-9_-]+$/.test(chat)) return `/imported/${chat}`
      return /^[a-z-]+$/.test(from) ? `/imported?from=${from}` : '/imported'
    }
    const opened = webFile(path, url.searchParams) ?? webConversation(path, url.searchParams)
    if (opened) return opened
    const miniApp = path === '/tools' && url.searchParams.get('view') === 'apps' ? url.searchParams.get('id') : null
    if (miniApp && /^[A-Za-z0-9_-]+$/.test(miniApp)) return `/mini-app/${miniApp}`
    if (path === '/extensions' || path === '/integrations' || path === '/tools') return '/tools' + url.search
    if (/^\/auth\/(?:native\/callback|callback|transfer)$/.test(path)) return path + url.search
    const invite = /^\/(?:app\/)?invitations\/([A-Za-z0-9_-]+)$/.exec(path)
    if (invite) return `/invitations/${invite[1]}${url.search}`
    if (/^\/share\/c\/[A-Za-z0-9_-]+$/.test(path)) return path + url.search
    const settings = /^\/settings\/([a-z-]+)$/.exec(path)
    if (settings && SECTIONS.has(settings[1])) {
      url.searchParams.set('section', settings[1])
      return `/settings?${url.searchParams}`
    }
    const automation = /^\/automations\/([A-Za-z0-9_-]+)$/.exec(path)
    if (automation) {
      url.searchParams.set('id', automation[1])
      return `/automations?${url.searchParams}`
    }
    const remembered = /^\/files\/memory\/([A-Za-z0-9_-]+)$/.exec(path)
    if (remembered) return `/memory/${remembered[1]}`
    const file = /^\/files\/(?:file|output)\/([A-Za-z0-9_-]+)$/.exec(path)
    if (file) return `/file/${file[1]}${url.search}`
    if (
      /^\/(?:work|agents|chat|files|memories|automations|settings|activity|search)$/.test(path) ||
      /^\/(?:work|agent|dm|chat|channel|thread|note|file|memory)\/[A-Za-z0-9_-]+$/.test(path)
    )
      return path + url.search
    return '/'
  } catch {
    return '/'
  }
}
