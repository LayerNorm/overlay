'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { Input } from '@overlay/ui/primitives'
import { StageButton, StageScreen, stageField } from '@/components/stage/Stage'
import { LandingThemeProvider } from '@/contexts/LandingThemeContext'
import { AuthStage } from '../../_components/AuthStage'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const router = useRouter()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })

      const data = await response.json().catch(() => ({}))
      if (response.status === 429) {
        setError('Too many attempts. Please wait a while and try again.')
      } else if (response.ok && data.success) {
        setSent(true)
      } else {
        setError(data.error || 'Failed to send reset email')
      }
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setLoading(false)
    }
  }

  return (
    <LandingThemeProvider>
      <AuthStage onBack={sent ? () => setSent(false) : () => router.push('/auth/sign-in')}>
        {sent ? (
          <StageScreen key="sent" title="Check your email" subtitle={<>If <b>{email}</b> has an account, a reset link is on its way. It works for 15 minutes.</>}>
            <p className="mb-5 text-[13px] leading-5 text-(--muted)">
              Nothing after a few minutes? Check spam for an email from LayerNorm, or go back and try another address. If you
              use Apple or Google, sign in with that button instead.
            </p>
            <StageButton asChild variant="primary"><Link href="/auth/sign-in">Back to sign in</Link></StageButton>
          </StageScreen>
        ) : (
          <StageScreen key="email" title="Forgot your password?" subtitle="I’ll email you a link to set a new one." error={error}>
            <form onSubmit={handleSubmit}>
              <Input type="email" aria-label="Email" autoComplete="email" autoFocus value={email} onChange={(event) => setEmail(event.target.value)} required placeholder="Email address" className={stageField} />
              <StageButton type="submit" variant="primary" disabled={loading}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}Send reset link</StageButton>
            </form>
          </StageScreen>
        )}
      </AuthStage>
    </LandingThemeProvider>
  )
}
