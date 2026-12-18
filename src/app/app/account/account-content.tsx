'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, LogOut, SquareArrowOutUpRight } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { AccountMessageBanner } from '@overlay/modules-react/settings'
import { BrandLockup } from '@/components/brand/BrandLockup'
import { useAppSettings } from '@/components/providers/AppSettingsProvider'
import { useAuth } from '@/contexts/AuthContext'
import { AccountIdentity } from '@/features/account/components/AccountIdentity'
import { AccountWorkspaces } from '@/features/account/components/AccountWorkspaces'
import { DeleteAccountSection } from '@/features/account/components/DeleteAccountSection'
import { useAccountBillingState } from '@/features/account/hooks/useAccountBillingState'
import { useAccountHandoffs, useSessionCheckOnMount } from './account-handoffs'

export function AccountPageContent() {
  const { settings } = useAppSettings()
  const { user, isLoading, isAuthenticated, signOut, refreshSession } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const billing = useAccountBillingState()
  const sessionCheckComplete = useSessionCheckOnMount(isAuthenticated, isLoading, refreshSession)
  const { accountSignInHref, handleOpenInApp, desktopSignInDone, reopenDesktop, needsDesktopLogin } = useAccountHandoffs({ searchParams, isAuthenticated, currentUserId: user?.id ?? null, sessionCheckComplete, billing })
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  if (needsDesktopLogin) return <div className="flex min-h-dvh flex-col bg-background text-foreground">
    <header className="px-6 py-6 sm:px-10"><BrandLockup className="text-2xl" /></header>
    <main className="flex flex-1 flex-col items-center justify-center px-6 pb-32 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Sign in again to open Overlay</h1>
      <p className="mt-2 max-w-[340px] text-sm text-muted-foreground">Your browser session couldn&rsquo;t be used on this computer.</p>
      <Button asChild variant="secondary" className="mt-8"><Link prefetch={false} href={accountSignInHref + '&force=true'}>Sign in again</Link></Button>
    </main>
  </div>

  // The desktop app opened this tab to sign in. Once it is handed back, the tab only says where to go next.
  if (desktopSignInDone) return <div className="flex min-h-dvh flex-col bg-background text-foreground">
    <header className="px-6 py-6 sm:px-10"><BrandLockup className="text-2xl" /></header>
    <main className="flex flex-1 flex-col items-center justify-center px-6 pb-32 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">You&rsquo;re signed in</h1>
      <p className="mt-2 max-w-[340px] text-sm text-muted-foreground">Overlay is opening on your computer. You can close this tab.</p>
      <Button variant="secondary" className="mt-8" onClick={reopenDesktop}><SquareArrowOutUpRight className="size-4" />Open Overlay</Button>
    </main>
  </div>

  return <div className="min-h-dvh bg-background text-foreground">
    <header className="flex items-center justify-between px-6 py-6 sm:px-10"><BrandLockup className="text-2xl" /><Button asChild variant="ghost" size="sm"><Link href="/app"><ArrowLeft className="size-4" />Back to app</Link></Button></header>
    <main className="mx-auto w-full max-w-[636px] px-6 pb-20 pt-12 sm:pt-16">
      {billing.message ? <div className="mb-6"><AccountMessageBanner message={billing.message} onOpenDesktop={handleOpenInApp} onOpenWeb={() => router.push('/app')} onDismiss={() => billing.setMessage(null)} /></div> : null}
      <h1 className="text-2xl font-semibold tracking-tight">Account</h1><p className="mt-2 text-sm text-muted-foreground">Your identity across Overlay.</p>
      {isLoading || !sessionCheckComplete ? <p role="status" className="py-8 text-sm text-muted-foreground">Loading your account...</p> : !isAuthenticated ? <Button asChild variant="secondary" className="mt-8"><Link href={accountSignInHref}>Sign in</Link></Button> : <>
        <AccountIdentity />
        <AccountWorkspaces />
        {signOutError ? <p role="alert" className="mt-8 text-sm text-destructive">{signOutError}</p> : null}
        <div className="mt-14 flex items-center justify-between gap-4"><Button variant="ghost" size="sm" disabled={signingOut} onClick={() => {
          setSigningOut(true)
          setSignOutError(null)
          void signOut().catch(() => { setSigningOut(false); setSignOutError('Could not sign out. Please try again.') })
        }}><LogOut className="size-4" />{signingOut ? 'Signing out...' : 'Sign out'}</Button><DeleteAccountSection isLandingDark={settings.theme === 'dark'} /></div>
      </>}
    </main>
  </div>
}

export default function AccountPage() {
  return <Suspense fallback={<div className="min-h-dvh bg-background" />}><AccountPageContent /></Suspense>
}
