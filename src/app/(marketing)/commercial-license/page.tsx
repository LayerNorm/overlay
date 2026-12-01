import type { Metadata } from 'next'
import { LegalPageTemplate } from '@/features/marketing/components/LegalPageTemplate'

export const metadata: Metadata = {
  title: 'Commercial Licensing',
  description:
    'Who can self-host Overlay for free, and when an organization needs an Overlay self-host license.',
  alternates: { canonical: '/commercial-license' },
}

const LICENSE_UPDATED = 'November 29, 2026'

const sections = [
  { title: 'Free use', body: 'Overlay is source-available under the Business Source License 1.1. Non-production use is free for everyone. Production use is free for individuals using Overlay for personal purposes, and for internal use by organizations that, counting affiliates, have fewer than 10 people and less than US$100,000 in revenue over the previous 12 months. Work for an employer or client is not personal use.' },
  { title: 'Trials and growing organizations', body: 'Any organization can try Overlay in production for its own internal use for 30 days in a row. An organization and its affiliates share one trial. A small organization that passes either limit has 60 days to get a license or stop using Overlay in production.' },
  { title: 'When you need a license', body: 'Other production use by organizations over either limit requires an Overlay self-host license. This includes nonprofits, schools and government bodies. Selling, renting or sublicensing Overlay, or offering it to third parties as a hosted, managed or embedded product, requires an agreement at any size.' },
  { title: 'Hosted Overlay and official apps', body: 'You do not need a self-host license to use Overlay\'s hosted service, or to use its official desktop, mobile and Chrome apps and Agent Host with that service. The service\'s terms apply.' },
  { title: 'Other versions and terms', body: 'Each version becomes available under GPL-3.0-or-later four years after its first release under the Business Source License. Versions already released under AGPL-3.0 stay under that license. Third-party licenses and trademark rules also apply. This page is a summary; the LICENSE file in the public repository takes priority.' },
  { title: 'Commercial agreements', body: 'This page is not a license or offer. Commercial rights exist only in a definitive written agreement signed by LayerNorm Inc. An agreement can also cover support, maintenance, warranties, indemnities, service levels, or negotiated enterprise requirements.' },
  { title: 'Request a license', body: 'Contact divyansh@layernorm.co with the size of your organization, how you plan to deploy Overlay, the number of users, any plans to offer it to others, and your support and procurement needs.' },
]

export default function CommercialLicensePage() {
  return <LegalPageTemplate label="Licensing" title="Commercial Licensing" updated={LICENSE_UPDATED} intro="Overlay is free for personal use and for small organizations. Larger organizations need an Overlay self-host license for production use." sections={sections} crossLink={{ href: 'https://github.com/LayerNorm/overlay/blob/main/LICENSE', label: 'full license' }} />
}
