import type { Metadata } from 'next'
import Link from 'next/link'
import { MarketingPageHead, StaticMarketingShell } from '@/features/marketing/components/StaticMarketingShell'

export const metadata: Metadata = {
  title: 'Support',
  description: 'Get help with Overlay: contact support, read the help center, report a person or message, or delete your account.',
  alternates: { canonical: '/support' },
}

export default function SupportPage() {
  return (
    <StaticMarketingShell>
      <main>
        <MarketingPageHead
          label="Support"
          title="How can we help?"
          lead="Email us about your account, the app, or someone’s behavior in Overlay."
        />
        <section className="sec">
          <div className="doc-body">
            <section className="doc-sec">
              <h2>Contact us</h2>
              <p>
                Email <a href="mailto:support@overlay.works">support@overlay.works</a>. Tell us which device you use and
                what happened. Please don’t send passwords or API keys.
              </p>
            </section>
            <section className="doc-sec">
              <h2>Guides</h2>
              <p>
                The <a href="/docs/help">help center</a> explains how Overlay works.
              </p>
            </section>
            <section className="doc-sec">
              <h2>Report or block someone</h2>
              <p>
                In the iPhone or iPad app, touch and hold a message in a direct message or channel, then choose Report
                or Block. Reports are emailed to the owners and admins of your workspace. If they can’t help, or the
                report is about them, email us.
              </p>
            </section>
            <section className="doc-sec">
              <h2>Delete your account</h2>
              <p>
                On the web, open your <Link href="/account">account page</Link> and choose to delete your account. In
                the iPhone or iPad app, go to Settings, then Account, then Delete account. If you can’t sign in, email
                us.
              </p>
            </section>
            <section className="doc-sec">
              <h2>Privacy</h2>
              <p>
                Read the <Link href="/privacy">Privacy Policy</Link> and <Link href="/terms">Terms of Service</Link>.
              </p>
            </section>
          </div>
        </section>
      </main>
    </StaticMarketingShell>
  )
}
