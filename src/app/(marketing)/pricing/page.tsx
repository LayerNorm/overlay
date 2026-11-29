import type { Metadata } from 'next'
import { PricingPage as WorkspacePricingPage } from '@/features/marketing/pricing/PricingPage'
import { getOverlayCapabilitiesSync } from '@/server/capabilities'

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Start with a 3-day trial and $1 of usage, no card needed. Then plans start at $8 a month, converted into usage credit.',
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
