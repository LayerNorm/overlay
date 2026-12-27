'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { StageButton, StageScreen } from '@/components/stage/Stage'
import { CodeField } from './AuthStage'
import { readAuthErrorMessage } from '@/shared/auth/auth-error-message'

export { readAuthErrorMessage }

export async function postVerifyEmail(
  body: Record<string, string>,
  fallbackError: string,
): Promise<{ error?: string }> {
  try {
    const response = await fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    const data = await response.json()

    if (!response.ok) {
      return { error: readAuthErrorMessage(data, fallbackError) }
    }
    return {}
  } catch {
    return { error: 'An unexpected error occurred' }
  }
}

export function CheckEmailScreen({ email, code, error, verifying, resending, onCodeChange, onResend, onUsePassword }: {
  email: string
  code: string
  error: string | null
  verifying: boolean
  resending: boolean
  onCodeChange: (code: string) => void
  onResend: () => void
  onUsePassword?: () => void
}) {
  // Says so once a new one is on its way, until the next request.
  const [resent, setResent] = useState(false)
  return (
    <StageScreen title="Check your email" subtitle={<>We sent a six-digit code to <b>{email}</b></>} error={error}>
      <CodeField code={code} busy={verifying} onChange={onCodeChange} />
      <StageButton variant="ghost" disabled={resending || verifying} onClick={() => { setResent(true); onResend() }}>
        {resending ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}{resent && !resending && !error ? 'Sent again' : 'Send a new code'}
      </StageButton>
      {onUsePassword ? <StageButton variant="ghost" className="mt-0!" disabled={verifying} onClick={onUsePassword}>Use a password instead</StageButton> : null}
    </StageScreen>
  )
}
