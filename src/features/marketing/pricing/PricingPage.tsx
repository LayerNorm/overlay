'use client'

import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import { MarketingPageHead, StaticMarketingShell } from '@/features/marketing/components/StaticMarketingShell'
import { getMarketingAppHref } from '@/shared/marketing/marketing'
import { PricingPlans } from './PricingPlans'
import { PricingCompare, PricingEnd, PricingFaq, PricingHero, PricingScopes, PricingTrust } from './PricingSections'
import s from './pricing.module.css'

/**
 * Free, Personal (from $8), Teams (from $50) and Enterprise. Paid plans turn their monthly
 * amount into usage credit; Teams alone has the workspace scope.
 */
export function PricingPage({ billingEnabled }: { billingEnabled: boolean }) {
  const { isAuthenticated } = useAuth()
  const appHref = getMarketingAppHref(isAuthenticated)
  return (
    <StaticMarketingShell>
      {billingEnabled ? (
        <main>
          <PricingHero />
          <div className={s.root}>
            <PricingPlans appHref={appHref} />
            <PricingScopes />
            <PricingCompare />
            <PricingTrust />
            <PricingFaq />
          </div>
          <PricingEnd />
        </main>
      ) : (
        <main>
          <MarketingPageHead
            label="Pricing"
            title="Billing unavailable"
            lead="This deployment does not use Overlay-managed billing. Workspace access is controlled by the deployment administrator."
            tall
          >
            <div className="actions"><Link className="btn primary" href="/app/chat">Open app</Link></div>
          </MarketingPageHead>
        </main>
      )}
    </StaticMarketingShell>
  )
}
