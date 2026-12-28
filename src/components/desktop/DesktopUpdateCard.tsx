'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { OverlayMark } from '@/components/brand/OverlayMark'

/**
 * A downloaded desktop update, waiting for a restart. It sits in the bottom-right corner, and the message box makes room
 * for it (needs-you.css). The top of the window is its drag strip, which takes the clicks meant for anything under it.
 */
export function DesktopUpdateCard({ onRestart, onLater }: { onRestart(): Promise<unknown>; onLater(): void }) {
  const [restarting, setRestarting] = useState(false)
  const restart = () => {
    setRestarting(true)
    // The app quits here. If it can't, the buttons come back.
    void onRestart().catch(() => setRestarting(false))
  }
  return (
    <div role="status" className="desktop-update needs-you needs-you-pop">
      <div className="flex gap-3">
        <OverlayMark size={34} label="" className="shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-medium leading-5 text-(--foreground)">{restarting ? 'Restarting Overlay…' : 'An Overlay update is ready'}</p>
          <p className="text-[12.5px] leading-[18px] text-(--muted)">{restarting ? 'It opens again in a moment.' : 'Restarting takes a few seconds.'}</p>
        </div>
      </div>
      <div className="ml-[46px] mt-3 flex gap-1">
        <Button variant="primary" disabled={restarting} onClick={restart}>
          {restarting ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}Restart to update
        </Button>
        <Button variant="ghost" disabled={restarting} onClick={onLater}>Later</Button>
      </div>
    </div>
  )
}
