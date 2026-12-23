'use client'

import { Button } from '@overlay/ui/primitives'
import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { usePlatformActions } from '@overlay/ui/platform-actions'

export function FlashCopyIconButton({
  copyText,
  disabled,
  ariaLabel = 'Copy',
}: {
  copyText: string
  disabled?: boolean
  ariaLabel?: string
}) {
  const [showCheck, setShowCheck] = useState(false)
  const timerRef = useRef<number | null>(null)
  const { copyText: copyPlatformText } = usePlatformActions()

  useEffect(() => () => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current)
  }, [])

  const handleClick = async () => {
    if (disabled || !copyText) return
    try {
      await copyPlatformText(copyText)
    } catch {
      return
    }
    setShowCheck(true)
    if (timerRef.current != null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setShowCheck(false)
      timerRef.current = null
    }, 2000)
  }

  return (
    <Button variant="ghost"
      size="icon-sm"
      type="button"
      onClick={() => void handleClick()}
      disabled={disabled || !copyText}
      className="size-7 text-(--muted) hover:text-(--foreground) disabled:opacity-30"
      aria-label={ariaLabel}
    >
      {showCheck ? <Check size={14} strokeWidth={1.75} /> : <Copy size={14} strokeWidth={1.75} />}
    </Button>
  )
}
