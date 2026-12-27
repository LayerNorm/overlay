'use client'

import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { Plug } from 'lucide-react'
import { AuthBoundary } from '@/contexts/AuthContext'
import { LandingThemeProvider } from '@/contexts/LandingThemeContext'
import { BrandLockup } from '@/components/brand/BrandLockup'
import { AuthStage } from './AuthStage'

function AuthBrandMark({ className = '' }: { className?: string }) {
  return (
    <Link href="/" className={`inline-flex text-(--foreground) ${className}`}>
      <BrandLockup style={{ fontSize: 20 }} />
    </Link>
  )
}

/** Signing in on the way to `/oauth/authorize`: an AI app sent the person here to connect to Overlay. */
export function isConnectingAppRedirect(redirectUrl: string): boolean {
  return redirectUrl.startsWith('/oauth/authorize?') || redirectUrl.startsWith('/oauth/approve?')
}

/** Tells someone an AI app sent here why they're signing in, and that they come back to it after. */
export function ConnectingAppNotice({ redirectUrl }: { redirectUrl: string }) {
  if (!isConnectingAppRedirect(redirectUrl)) return null
  const approving = redirectUrl.startsWith('/oauth/approve?')
  return (
    <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-(--border) bg-(--surface-subtle) px-3 py-1.5 text-xs text-(--muted)">
      <Plug size={13} strokeWidth={1.8} aria-hidden />
      {approving ? 'An AI app is asking you to approve a change' : 'An AI app is connecting to Overlay'}
    </p>
  )
}

/**
 * Split chrome for approving an AI app (`/oauth/*`): a quiet brand panel on the left (desktop only) and a flat
 * form column on the right. Children render the heading + form content inside
 * the column — no floating card.
 */
export function LandingAuthPageChrome({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen bg-(--background) text-(--foreground)">
      <aside className="relative hidden w-[45%] flex-col justify-between overflow-hidden border-r border-(--border) bg-(--surface-subtle) px-12 py-12 lg:flex xl:px-16">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_50%_at_50%_0%,var(--surface-muted),transparent)]"
        />
        <AuthBrandMark className="relative" />
        <div className="relative">
          <p className="max-w-md font-serif text-3xl leading-snug text-(--foreground) xl:text-4xl">
            The control plane for AI employees.

          </p>
          <p className="mt-5 max-w-sm text-sm leading-6 text-(--muted)">
            Create, deploy, and manage your agents in one workspace — or bring
            the ones you already trust.
          </p>
        </div>
        <div className="relative flex items-center gap-5 text-xs text-(--muted-light)">
          <Link href="/terms" className="transition-colors hover:text-(--foreground)">
            Terms
          </Link>
          <Link href="/privacy" className="transition-colors hover:text-(--foreground)">
            Privacy
          </Link>
        </div>
      </aside>
      <main className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-16 sm:px-10">
        <div className="my-auto w-full max-w-sm">
          <AuthBrandMark className="mb-10 justify-center lg:hidden" />
          {children}
        </div>
      </main>
    </div>
  )
}

/** While a sign-in page loads: its page with the mark, which stays where it is when the first screen arrives. */
export function AuthLoadingScreen() {
  return <div role="status" aria-label="Loading"><AuthStage /></div>
}

export function LandingAuthBoundary({ children }: { children: ReactNode }) {
  return (
    <AuthBoundary>
      <LandingThemeProvider>
        <Suspense fallback={<AuthLoadingScreen />}>
          {children}
        </Suspense>
      </LandingThemeProvider>
    </AuthBoundary>
  )
}
