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

export function incomingRoute(value: string): string {
  try {
    const url = new URL(value, 'https://overlay.works')
    if (url.protocol !== 'overlay:' && (url.protocol !== 'https:' || !OVERLAY_LINK_HOSTS.has(url.hostname)))
      return '/'
    const incomingPath =
      url.protocol === 'overlay:' && url.host ? `/${url.host}${url.pathname}` : url.pathname
    const path = incomingPath.replace(/^\/app(?=\/)/, '').replace(/^\/agents\//, '/agent/')
    if (path === '/dictate') return '/voice?autoEnable=1'
    if (path === '/auth/mcp-callback') return '/tools'
    if (path === '/account') return '/account'
    if (path === '/workspace' || path === '/settings/workspace') return '/workspace' + url.search
    const memory = path === '/settings' && url.searchParams.get('section') === 'memories' ? url.searchParams.get('memory') : null
    if (memory && /^[A-Za-z0-9_-]+$/.test(memory)) return `/files/memory/${memory}`
    if (path === '/chat' && url.searchParams.get('view') === 'imported') {
      const chat = url.searchParams.get('imported') ?? '', from = url.searchParams.get('from') ?? ''
      // Coding chats have ids like `codex:<id>` and stay on the computer they came from.
      if (/^[A-Za-z0-9_-]+$/.test(chat)) return `/imported/${chat}`
      return /^[a-z-]+$/.test(from) ? `/imported?from=${from}` : '/imported'
    }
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
    const file = /^\/files\/(?:file|output)\/([A-Za-z0-9_-]+)$/.exec(path)
    if (file) return `/file/${file[1]}${url.search}`
    if (
      /^\/(?:work|agents|chat|files|automations|settings|activity|search)$/.test(path) ||
      /^\/(?:work|agent|dm|chat|channel|thread|note|file)\/[A-Za-z0-9_-]+$/.test(path) ||
      /^\/files\/memory\/[A-Za-z0-9_-]+$/.test(path)
    )
      return path + url.search
    return '/'
  } catch {
    return '/'
  }
}
