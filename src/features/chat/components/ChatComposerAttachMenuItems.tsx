'use client'

import { useEffect, useState } from 'react'
import { AppWindow } from 'lucide-react'
import { toast } from '@overlay/ui/primitives'
import { pageContextFile, type ChromePage } from '@overlay/chrome-bridge'
import { chromeConsent, readChromePageContext, readCurrentChromePage } from '@/components/chrome/chrome-extension'
import { ComposerMenuRow } from './ComposerMenus'
import { ensureTabConsent } from '@/components/chrome/current-tab-store'

/** In the Chrome side panel: attaches the tab next to the panel as a Markdown file (address, selection, page text). */
export function ChromePageAttachItem({ onAdd }: { onAdd: (files: File[]) => void }) {
  const [current, setCurrent] = useState<{ page: ChromePage | null; needsConsent: boolean } | null>(null)
  useEffect(() => {
    let live = true
    void readCurrentChromePage().then((next) => { if (live) setCurrent(next) }).catch(() => {})
    return () => { live = false }
  }, [])
  // Without consent there is no tab to name yet; choosing this asks first.
  if (!current?.page && !current?.needsConsent) return null
  return (
    <ComposerMenuRow
      Icon={AppWindow}
      label="Add this page"
      note={current.page ? new URL(current.page.url).hostname.replace(/^www\./, '') : undefined}
      onSelect={() => {
        void ensureTabConsent(chromeConsent)
          .then((agreed) => agreed ? readChromePageContext() : null)
          .then((context) => {
            if (!context) return
            const file = pageContextFile(context)
            onAdd([new File([file.content], file.name, { type: 'text/markdown' })])
          })
          .catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not read this page.'))
      }}
    />
  )
}
