'use client'

import type { ReactNode } from 'react'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '../shell'

export interface SettingsPageShellProps {
  title?: string
  activeLabel: string
  activeDetail?: ReactNode
  actions?: ReactNode
  /** Breadcrumbs between Settings and the active page, such as Connected apps on an app's own page. */
  parents?: { label: string; href: string }[]
  /**
   * When true, children fill the body directly without the centered
   * max-width padding wrapper. Used by sections that manage their own
   * full-height layout and scrolling (e.g. Memories).
   */
  fullBleed?: boolean
  children: ReactNode
}

export function SettingsPageShell({
  title = 'Settings',
  activeLabel,
  activeDetail,
  actions,
  parents = [],
  fullBleed = false,
  children,
}: SettingsPageShellProps) {
  return (
    <AppScreenShell
      header={
        <AppScreenHeader
          title={activeLabel}
          breadcrumbs={[{ label: title }, ...parents]}
          metadata={activeDetail}
          actions={actions}
        />
      }
    >
      <AppScreenBody
        padding="none"
        maxWidth="none"
        scroll={fullBleed ? 'hidden' : 'auto'}
        className={fullBleed ? '' : 'px-6 py-6'}
      >
        {fullBleed ? (
          children
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">{children}</div>
        )}
      </AppScreenBody>
    </AppScreenShell>
  )
}

export function SettingsGroup({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)">
      {children}
    </div>
  )
}

export function SettingsCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-[18px] bg-(--soft-group) p-4">
      <h2 className="text-sm font-medium text-(--foreground)">{title}</h2>
      <div className="mt-3 text-sm leading-relaxed text-(--muted)">{children}</div>
    </div>
  )
}

export function SettingsTopUpCard({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-[18px] bg-(--soft-group) p-4">
      {children}
    </div>
  )
}
