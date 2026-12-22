import { Building2, User } from '@overlay/ui/icons'
import type { InlineNavItem } from '@/components/layout/AppSidebarInlinePanels'
import { rememberPanelScope } from '@/hooks/use-panel-scope'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import type { SecondaryPanelNav } from '@overlay/shell-react'

/** The two rows every scoped secondary panel starts with, in this order. Archived items live in Settings → Archived. */
const SCOPE_ROWS: ReadonlyArray<{ id: PanelScope; label: string; icon: InlineNavItem['icon'] }> = [
  { id: 'personal', label: 'Personal', icon: User },
  { id: 'workspace', label: 'Workspace', icon: Building2 },
]

/** Sub-rows per scope. A scope with none shows no children. */
export type ScopedSubItems = Partial<Record<'personal' | 'workspace', ReadonlyArray<InlineNavItem>>>

const childId = (scope: PanelScope, sub: string) => `${scope}:${sub}`

function parseChildId(id: string): { scope: PanelScope; sub: string } | null {
  const [scope, ...rest] = id.split(':')
  if ((scope === 'personal' || scope === 'workspace') && rest.length > 0) return { scope, sub: rest.join(':') }
  return null
}

function pendingScopeTarget(id: string): { scope: PanelScope; sub: string | null } | null {
  if (id === 'personal' || id === 'workspace') return { scope: id, sub: null }
  return parseChildId(id)
}

/** The highlighted sub-row: the one being opened, else the current one when it also exists in the shown scope. */
function shownActiveChildId({
  scope,
  sub,
  shownScope,
  pending,
  subItems,
}: {
  scope: PanelScope
  sub: string | null
  shownScope: PanelScope
  pending: { scope: PanelScope; sub: string | null } | null
  subItems: ScopedSubItems
}): string | undefined {
  if (pending?.sub) return childId(pending.scope, pending.sub)
  if (!sub) return undefined
  if (shownScope === scope) return childId(scope, sub)
  return (subItems[shownScope] ?? []).some((kid) => kid.id === sub) ? childId(shownScope, sub) : undefined
}

/**
 * Builds the shared panel navigation: Personal and Workspace, with the page's sub-rows opened beneath the
 * selected scope. `onSelect` gets the scope and, for a sub-row, its id (null for a scope row). The choice is
 * remembered here so the next page opens on the same scope.
 */
export function buildScopedPanelNav({
  scope,
  sub,
  subItems,
  pendingId,
  badges,
  onSelect,
}: {
  scope: PanelScope
  /** The selected sub-row id within `scope`; null when the page has none. */
  sub: string | null
  subItems: ScopedSubItems
  pendingId: string | null
  /** Unread counts shown on a scope row, which matter while its sub-rows are collapsed. */
  badges?: Partial<Record<PanelScope, number>>
  onSelect: (scope: PanelScope, sub: string | null) => void
}): SecondaryPanelNav {
  // While a scope switch is in flight, show the scope being opened right away: the row is highlighted and expanded
  // on click instead of after the next page has loaded. The pending id is a scope row (`workspace`) or one of its
  // sub-rows (`workspace:files`); it is cleared as soon as the route changes, and the URL's scope takes over again.
  const pending = pendingId ? pendingScopeTarget(pendingId) : null
  const shownScope = pending?.scope ?? scope
  const items: InlineNavItem[] = SCOPE_ROWS.map((row) => {
    const kids = subItems[row.id] ?? []
    const expanded = row.id === shownScope && kids.length > 0
    return {
      id: row.id,
      label: row.label,
      icon: row.icon,
      badgeCount: expanded ? undefined : badges?.[row.id] || undefined,
      expanded,
      children: expanded ? kids.map((kid) => ({ ...kid, id: childId(row.id, kid.id) })) : undefined,
    }
  })
  return {
    items,
    activeId: shownScope,
    activeChildId: shownActiveChildId({ scope, sub, shownScope, pending, subItems }),
    pendingId,
    onSelect: (id) => {
      const child = parseChildId(id)
      const next = child ? child.scope : (id as PanelScope)
      rememberPanelScope(next)
      onSelect(next, child ? child.sub : null)
    },
  }
}
