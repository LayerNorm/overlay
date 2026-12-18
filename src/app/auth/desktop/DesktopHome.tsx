'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, SquareArrowOutUpRight } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { BrandLockup } from '@/components/brand/BrandLockup'
import { loadDesktopBridgeContract } from '@/components/desktop/desktop-bridge-loader'
import { requestSessionState } from '@/shared/auth/browser-session'
import { ROOT_APP_DESTINATION } from '@/shared/auth/root-entry'
import { MARKETING_DOCS_URL } from '@/shared/marketing/marketing'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { LandingAgent, type LandingAgentId } from '@/features/marketing/landing/LandingAgent'

/** The landing page's agents around the Overlay mark, smallest at the edges. */
const CREW: { id: LandingAgentId; size: number }[] = [
  { id: 'growth', size: 30 }, { id: 'engineering', size: 34 }, { id: 'support', size: 38 },
  { id: 'overlay', size: 60 },
  { id: 'operations', size: 38 }, { id: 'finance', size: 34 }, { id: 'docs', size: 30 },
]

type Phase = 'checking' | 'signed-out' | 'waiting' | 'opening'

/**
 * The desktop app's signed-out screen, on first launch and after signing out:
 * the agents, a welcome, and Create account or Sign in. Both happen in the
 * browser and return through the app's own sign-in handoff, which replaces this page.
 */
export function DesktopHome() {
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('checking')
  const [bridge, setBridge] = useState<DesktopBridge | null>(null)
  const [canSignUp, setCanSignUp] = useState(false)
  const [signingUp, setSigningUp] = useState(false)
  const [version, setVersion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      const contract = loadDesktopBridgeContract()
      const desktop = contract ? (await contract.catch(() => null))?.getDesktopBridge() ?? null : null
      const info = desktop ? await desktop.handshake().catch(() => null) : null
      if (!active) return
      // Outside the app, or an app that cannot start sign-in: the website's sign-in works everywhere.
      if (!desktop || !info?.capabilities.includes('auth')) {
        router.replace('/auth/sign-in')
        return
      }
      setBridge(desktop)
      setVersion(info.appVersion)
      setCanSignUp(info.capabilities.includes('authSignUp'))
      const session = await requestSessionState()
      if (!active) return
      if (session.status === 'authenticated') {
        setPhase('opening')
        router.replace(ROOT_APP_DESTINATION)
      } else {
        setPhase('signed-out')
      }
    })()
    return () => { active = false }
  }, [router])

  const openBrowser = (signUp: boolean) => {
    if (!bridge) return
    setError(null)
    setSigningUp(signUp)
    setPhase('waiting')
    // Older apps reject options they do not know, so sign-up is asked for only when the app supports it.
    void bridge.call('auth.signIn', signUp && canSignUp ? { signUp: true } : {}).catch((error: unknown) => {
      setPhase('signed-out')
      setError(error instanceof Error && error.message.includes('native_auth_secure_storage_unavailable')
        ? 'Secure storage is unavailable. Unlock your desktop keyring and restart Overlay.'
        : 'Could not open your browser. Try again.')
    })
  }

  const busy = phase === 'checking' || phase === 'opening'

  return (
    <div className="relative flex h-screen flex-col items-center justify-center overflow-hidden bg-background px-6 pb-10 text-center text-foreground">
      <div className="desktop-home-drag absolute inset-x-0 top-0 h-10" aria-hidden />

      {busy ? (
        <>
          <BrandLockup className="app-brand-loader-lockup" motion="look" />
          <div className="mt-[30px] flex min-h-[21px] items-center justify-center text-sm text-(--muted)" role="status" aria-live="polite">
            {phase === 'opening' ? <span className="inline-flex items-center gap-2"><Loader2 size={16} className="animate-spin" />Opening Workspace&hellip;</span> : null}
          </div>
        </>
      ) : null}

      {phase === 'signed-out' ? (
        <>
          <div className="desktop-home-enter desktop-home-crew flex h-16 items-end justify-center gap-[18px]" aria-hidden>
            {CREW.map(({ id, size }) => <LandingAgent key={id} id={id} size={size} />)}
          </div>
          <h1 className="desktop-home-enter mt-7 text-[28px] font-semibold leading-[34px] tracking-[-0.02em]">Welcome to Overlay</h1>
          <p className="desktop-home-enter mt-2.5 max-w-[420px] text-[15px] leading-[22px] text-(--muted)">Your AI chief of staff, and the team of agents it runs for you.</p>
          <div className="desktop-home-enter mt-7 flex w-[280px] flex-col gap-2">
            <Button variant="primary" className="w-full" onClick={() => openBrowser(true)}>Create account</Button>
            <Button variant="secondary" className="w-full" onClick={() => openBrowser(false)}>Sign in</Button>
          </div>
          {error ? (
            <p className="mt-3.5 text-xs text-destructive" role="alert">{error}</p>
          ) : (
            <p className="desktop-home-enter mt-3.5 text-xs text-(--muted-light)">Both open your browser, then bring you back here.</p>
          )}
        </>
      ) : null}

      {phase === 'waiting' ? (
        <>
          <OverlayMark size={48} motion="look" label="Overlay" />
          <h1 className="mt-[22px] text-[28px] font-semibold leading-[34px] tracking-[-0.02em]" role="status" aria-live="polite">
            {signingUp ? 'Finish creating your account in your browser' : 'Finish signing in in your browser'}
          </h1>
          <p className="mt-2.5 max-w-[420px] text-[15px] leading-[22px] text-(--muted)">We opened Overlay in your browser. When you&rsquo;re done, it brings you back here.</p>
          <div className="desktop-home-enter mt-7 flex w-[280px] flex-col gap-2">
            <Button variant="secondary" className="w-full" onClick={() => openBrowser(signingUp)}>
              <SquareArrowOutUpRight size={16} strokeWidth={1.75} />Open browser again
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => setPhase('signed-out')}>Cancel</Button>
          </div>
        </>
      ) : null}

      {!busy ? (
        <p className="absolute inset-x-0 bottom-4 text-xs text-(--muted-light)">
          {version ? <>Overlay {version} &middot; </> : null}
          <a href={`${MARKETING_DOCS_URL}/help`} className="hover:text-(--muted)">Help</a>
        </p>
      ) : null}
    </div>
  )
}
