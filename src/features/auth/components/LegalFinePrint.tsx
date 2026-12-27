import Link from 'next/link'
import { LEGAL_DOCUMENTS } from '@/shared/legal/legal-documents'

/** Signing in can create an account, so every sign-in form shows what continuing agrees to. */
export function LegalFinePrint({ className = 'mt-8' }: { className?: string }) {
  return (
    <p className={`${className} text-center text-xs leading-5 text-(--muted-light)`}>
      By continuing, you agree to the{' '}
      <Link href={LEGAL_DOCUMENTS.terms.href} className="underline hover:text-(--foreground)">
        Terms of Service
      </Link>{' '}
      and acknowledge the{' '}
      <Link href={LEGAL_DOCUMENTS.privacy.href} className="underline hover:text-(--foreground)">
        Privacy Policy
      </Link>
      .
    </p>
  )
}
