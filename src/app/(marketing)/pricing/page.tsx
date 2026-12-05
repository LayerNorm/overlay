import type { Metadata } from 'next'
import { PricingPage as WorkspacePricingPage } from '@/features/marketing/pricing/PricingPage'
import { getOverlayCapabilitiesSync } from '@/server/capabilities'

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Overlay Desktop is free with your own models. Personal plans start at $8 a month and Teams at $50, paid as usage credit. Enterprise is self-hosted.',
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
