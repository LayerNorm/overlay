'use client'

import { useEffect, useRef, useState } from 'react'
import { useMutation } from 'convex/react'
import { Copy } from 'lucide-react'
import { Button, DialogFrame, toast } from '@overlay/ui/primitives'
import { api } from '../../../../../convex/_generated/api'

/**
 * Links whichever Slack account sends the code to Overlay, for when Slack in the browser is signed in to another
 * account than the Slack app. Closes itself once the account is linked.
 */
export function SlackCodeDialog({ workspaceId, wrongAccount, linkedAt, onClose }: {
  workspaceId: string
  /** Opened because the browser's Slack account isn't the one that asked. */
  wrongAccount: boolean
  linkedAt: number | null
  onClose: () => void
}) {
  const createCode = useMutation(api.integrations.slack.createLinkCode)
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'expired' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [linkedBefore] = useState(linkedAt)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose }, [onClose])

  useEffect(() => {
    let current = true
    createCode({ workspaceId }).then(
      (next) => { if (current) { setCode(next); setState('ready') } },
      () => { if (current) setState('failed') },
    )
    return () => { current = false }
  }, [attempt, createCode, workspaceId])

  useEffect(() => {
    if (!code) return
    const timer = setTimeout(() => setState('expired'), Math.max(0, code.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [code])

  useEffect(() => {
    if (linkedAt === null || linkedAt === linkedBefore) return
    toast.success('Your Slack account is linked.')
    closeRef.current()
  }, [linkedAt, linkedBefore])

  const message = code ? 'link ' + code.code : ''
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message)
      toast.success('Copied')
    } catch {
      toast.error('Couldn’t copy. Select the message instead.')
    }
  }

  return (
    <DialogFrame
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={wrongAccount ? 'Slack is signed in to another account here' : 'Link with a code'}
      description={wrongAccount
        ? 'This browser uses a different Slack account than the one that asked Overlay, so nothing was changed. Send this as a direct message to Overlay from the account that asked.'
        : 'Send this as a direct message to Overlay from the Slack account you want to link. It replaces the account linked now.'}
      footer={<Button variant="secondary" size="sm" onClick={onClose}>Close</Button>}
    >
      <div className="mt-4 flex min-h-12 items-center justify-between gap-3 rounded-lg border border-(--border) bg-(--surface-subtle) px-3 py-2" aria-live="polite">
        {state === 'ready' ? (
          <>
            <code className="select-all font-mono text-base text-(--foreground)">{message}</code>
            <Button variant="ghost" size="sm" onClick={() => void copy()}><Copy size={14} />Copy</Button>
          </>
        ) : state === 'loading' ? (
          <span className="text-sm text-(--muted)">Getting a code…</span>
        ) : (
          <>
            <span className="text-sm text-(--muted)">{state === 'expired' ? 'This code expired.' : 'Couldn’t get a code.'}</span>
            <Button variant="secondary" size="sm" onClick={() => { setState('loading'); setAttempt((value) => value + 1) }}>
              {state === 'expired' ? 'New code' : 'Try again'}
            </Button>
          </>
        )}
      </div>
      <p className="mt-2 text-xs text-(--muted)">Works once, for 10 minutes. Don’t share it: whoever sends it can use Overlay as you.</p>
    </DialogFrame>
  )
}
