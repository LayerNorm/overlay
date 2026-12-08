import type { Metadata } from 'next'
import { MarketingPlaceholderPage } from '@/features/marketing/pages/MarketingPlaceholderPage'

export const metadata: Metadata = {
  alternates: { canonical: '/self-hosting' },
  title: 'Self-hosting',
  description: 'Run Overlay, the control plane for AI employees, on infrastructure you control. Source-available, and free for personal use and small organizations.',
}

export default function SelfHostingPage() {
  return (
    <MarketingPlaceholderPage
      title="Self-hosting"
      description="Overlay is source-available. Self-hosting is free for personal use, and for organizations with fewer than 10 people and under $100K in yearly revenue. Larger organizations need a self-host license. Deployment guides are being written."
    />
  )
}
