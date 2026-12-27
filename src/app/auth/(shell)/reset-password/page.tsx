'use client'

import { useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { cn } from '@overlay/ui'
import { readAuthErrorMessage } from '@/shared/auth/auth-error-message'
import { Input } from '@overlay/ui/primitives'
import { StageButton, StageScreen, stageField } from '@/components/stage/Stage'
import { LandingThemeProvider } from '@/contexts/LandingThemeContext'
import { AuthLoadingScreen } from '../../_components/AuthPageChrome'
import { AuthStage } from '../../_components/AuthStage'

function ResetPasswordContent() {
  const searchParams = useSearchParams()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const token = searchParams?.get('token') ?? null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      setLoading(false)
      return
    }

    if (password.length < 10) {
      setError('Use at least 10 characters.')
      setLoading(false)
      return
    }

    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })

      const data = await response.json().catch(() => null)
      if (response.ok && data?.success) setSuccess(true)
      else setError(readAuthErrorMessage(data, 'We could not save that password. Please try again.'))
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setLoading(false)
    }
  }

  const screen = () => {
    if (success) return (
      <StageScreen key="done" title="Your new password is set" subtitle="Use it the next time you sign in with a password.">
        <StageButton asChild variant="primary"><Link href="/auth/sign-in">Sign in</Link></StageButton>
      </StageScreen>
    )
    if (!token) return (
      <StageScreen key="no-token" title="This link doesn’t work" subtitle="Ask for a new one to set your password.">
        <StageButton asChild variant="primary"><Link href="/auth/forgot-password">Send a new link</Link></StageButton>
      </StageScreen>
    )
    return (
      <StageScreen key="form" title="Set a new password" subtitle="Use at least 10 characters." error={error}>
        <form onSubmit={handleSubmit}>
          <Input type="password" aria-label="New password" autoComplete="new-password" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} required minLength={10} placeholder="New password" className={stageField} />
          <Input type="password" aria-label="New password again" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required placeholder="New password again" className={cn(stageField, 'mt-2.5')} />
          <StageButton type="submit" variant="primary" disabled={loading}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}Save password</StageButton>
        </form>
      </StageScreen>
    )
  }
  return <AuthStage>{screen()}</AuthStage>
}

export default function ResetPasswordPage() {
  return (
    <LandingThemeProvider>
      <Suspense fallback={<AuthLoadingScreen />}>
        <ResetPasswordContent />
      </Suspense>
    </LandingThemeProvider>
  )
}
