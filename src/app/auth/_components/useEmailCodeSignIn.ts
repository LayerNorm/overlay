'use client'

import { useCallback, useState } from 'react'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'
import { readAuthErrorMessage } from '@/shared/auth/auth-error-message'
import { useFinishSignIn } from './useFinishSignIn'

async function postEmailCode(body: { email: string; code?: string }, fallback: string): Promise<string | null> {
  try {
    const response = await fetch('/api/auth/email-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, ...currentLegalAcceptancePayload() }),
    })
    if (response.ok) return null
    return readAuthErrorMessage(await response.json().catch(() => null), fallback)
  } catch {
    return 'We could not reach Overlay. Check your connection and try again.'
  }
}

/** Email, then the emailed code. The same two steps sign in an existing person and create a new account. */
export function useEmailCodeSignIn({ redirectUrl, setError }: {
  redirectUrl: string
  setError: (error: string | null) => void
}) {
  const finishSignIn = useFinishSignIn(redirectUrl)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)

  const sendCode = useCallback(async (email: string) => {
    setSending(true)
    setError(null)
    const error = await postEmailCode({ email }, 'We could not send a code')
    setSending(false)
    if (error) {
      setError(error)
      return
    }
    setCode('')
    setSentTo(email)
  }, [setError])

  const verify = async (value: string) => {
    if (!sentTo || verifying) return
    setVerifying(true)
    setError(null)
    const error = await postEmailCode({ email: sentTo, code: value }, 'We could not sign you in')
    if (error) {
      setError(error)
      setCode('')
      setVerifying(false)
      return
    }
    // Stay busy until the next page replaces this one.
    await finishSignIn()
  }

  return {
    sending,
    sendCode,
    entry: sentTo
      ? {
          email: sentTo,
          code,
          verifying,
          resending: sending,
          // The last digit submits, so typing, pasting and autofill all finish the sign-in.
          onCodeChange: (digits: string) => {
            setCode(digits)
            if (digits.length === 6) void verify(digits)
          },
          onResend: () => void sendCode(sentTo),
          onBack: () => {
            setSentTo(null)
            setCode('')
            setError(null)
          },
        }
      : null,
  }
}
