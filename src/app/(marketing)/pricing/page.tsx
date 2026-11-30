import type { Metadata } from 'next'
import { PricingPage as WorkspacePricingPage } from '@/features/marketing/pricing/PricingPage'
import { getOverlayCapabilitiesSync } from '@/server/capabilities'

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Try Overlay free for 3 days with $1 of usage. You need a card, and plans start at $8 a month after the trial unless you cancel.',
  alternates: {
    canonical: '/pricing',
  },
  robots: {
    index: true,
    follow: true,
  },
}

/** Plans belong to workspaces; deployments without Overlay billing see the billing-unavailable notice. */
export default function PricingPage() {
  return <WorkspacePricingPage billingEnabled={getOverlayCapabilitiesSync().billing} />
}
