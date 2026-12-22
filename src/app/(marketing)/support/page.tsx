import type { Metadata } from 'next'
import Link from 'next/link'
import { MarketingPageHead, StaticMarketingShell } from '@/features/marketing/components/StaticMarketingShell'

export const metadata: Metadata = {
  title: 'Support',
  description: 'Get help with Overlay on the web, iPhone, iPad and desktop: contact us, manage a plan, or delete your account.',
  alternates: { canonical: '/support' },
}

/** The Support URL in the App Store listing, so it must always load and show how to reach us. */
export default function SupportPage() {
  return (
    <StaticMarketingShell>
      <main>
        <MarketingPageHead
          label="Help"
          title="Support"
          lead={<>Email <a href="mailto:support@overlay.works">support@overlay.works</a> with any question or problem. Tell us which device you use and what you were doing.</>}
        />
        <section className="sec">
          <div className="doc-body">
            <section className="doc-sec">
              <h2>Find an answer</h2>
              <p>The <Link href="/docs/help">help centre</Link> covers agents, chats, tasks, files, connected apps and billing.</p>
            </section>
            <section className="doc-sec">
              <h2>Change or cancel a plan</h2>
              <p>Bought on iPhone or iPad: open the Settings app on your device, tap your name, then Subscriptions, then Overlay. Apple handles refunds at <a href="https://reportaproblem.apple.com">reportaproblem.apple.com</a>.</p>
              <p>Bought on the web: open Settings, then Billing, at overlay.works. See the <Link href="/refunds">refund terms</Link>.</p>
            </section>
            <section className="doc-sec">
              <h2>Delete your account</h2>
              <p>On iPhone or iPad, open Settings, then Account, then Delete account. If Apple bills your plan, cancel it in Subscriptions too.</p>
            </section>
            <section className="doc-sec">
              <h2>Report content</h2>
              <p>In a channel or group chat, hold a message and choose Report message. You can also email us.</p>
            </section>
          </div>
        </section>
      </main>
    </StaticMarketingShell>
  )
}
