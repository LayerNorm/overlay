'use client'
import { Button } from '@overlay/ui/primitives'

import { useEffect } from 'react'
import { AlertCircle } from 'lucide-react'
import { ReloadButton } from '../../_components/ReloadOverlay'

export function AppRouteErrorState({
  error,
  reset,
  title,
}: {
  error: Error & { digest?: string }
  reset: () => void
  title: string
}) {
  useEffect(() => {
    console.error(`[app route error] ${title}`, error)
  }, [error, title])

  return (
    <div
      data-testid="app-route-error"
      className="flex h-full min-h-[40vh] items-center justify-center bg-(--background) px-4"
    >
      <div className="w-full max-w-md rounded-lg border border-(--border) bg-(--surface-elevated) p-5 shadow-xs">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-md border border-(--border) bg-(--surface-subtle) text-(--muted)">
          <AlertCircle size={18} strokeWidth={1.8} />
        </div>
        <h2 className="text-base font-medium text-(--foreground)">{title}</h2>
        <p className="mt-2 text-sm text-(--muted)">
          Please try again. If the page still won’t open, reload Overlay.
        </p>
        <div className="mt-5 flex items-center gap-2">
          <Button variant="outline" onClick={reset}>Try again</Button>
          <ReloadButton />
        </div>
      </div>
    </div>
  )
}
