import type { Metadata } from 'next'
import Link from 'next/link'
import { MarketingPageHead, StaticMarketingShell } from '@/features/marketing/components/StaticMarketingShell'

export const metadata: Metadata = {
  title: 'Delete your Overlay account',
  description: 'Request deletion of your Overlay account and associated data without installing the app.',
  alternates: { canonical: '/delete-account' },
}

export default function DeleteAccountPage() {
  return (
    <StaticMarketingShell>
      <main>
        <MarketingPageHead
          label="LayerNorm Inc."
          title="Delete your Overlay account"
          lead={<>You can delete your account from a browser. <Link href="/account?delete=1" prefetch={false}>Open account settings</Link> and sign in to the account you want to delete. Opening the link does not delete anything.</>}
        />
        <div className="sec">
          <div className="doc-body">
            <section className="doc-sec">
              <h2>Confirm deletion</h2>
              <p>If the confirmation window is not open, choose Delete account. Review the details, type DELETE and select Delete account. This cannot be undone. Uninstalling Overlay does not delete your account.</p>
              <p>Can’t sign in? Email <a href="mailto:divyansh@layernorm.co?subject=Overlay%20account%20deletion">divyansh@layernorm.co</a> to request account and data deletion. Include your account email, never a password or sign-in code. We’ll need to verify your identity.</p>
            </section>
            <section className="doc-sec">
              <h2>What happens to your data</h2>
              <p>Deletion removes your account and personal data, including chats, notes, knowledge files, memories, automations and connected integrations.</p>
              <p>Backups and security logs may temporarily retain deleted data. Retention depends on the type of record and legal or security requirements. See our <Link href="/privacy">Privacy Policy</Link> for details.</p>
            </section>
            <section className="doc-sec">
              <h2>Check workspace billing first</h2>
              <p>Unpaid trials you started end immediately, as do plans where you’re the only owner or admin. Other workspaces keep their plans. If one uses your card, change the payment method or cancel that plan before deleting your account.</p>
            </section>
          </div>
        </div>
      </main>
    </StaticMarketingShell>
  )
}
