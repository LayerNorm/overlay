'use client'

/**
 * Runs an app. A saved app loads from `/api/v1/apps/:id/page`, its own document with a sandbox policy, so its scripts
 * run on an opaque origin. An unsaved draft (the editor preview) loads `/api/v1/apps/preview`, a page with that same
 * policy, and is posted to it once it has loaded; a `blob:` or `srcdoc` draft would inherit the app shell's nonce-only
 * policy, which blocks its inline scripts in production. Neither can reach the app's cookies, APIs or top navigation.
 */
import { useRef } from 'react'
import { APP_DRAFT_MESSAGE } from '@/shared/extension-apps/draft-preview'

export const APP_FRAME_SANDBOX = 'allow-scripts allow-forms allow-modals'
export const APP_DRAFT_PREVIEW_URL = '/api/v1/apps/preview'

export function appPageUrl(appId: string, version?: number): string {
  return `/api/v1/apps/${encodeURIComponent(appId)}/page${version ? `?v=${version}` : ''}`
}

export function AppFrame({ title, appId, version, draftHtml, className }: {
  title: string
  appId?: string
  /** Reloads the frame when the saved app changes. */
  version?: number
  /** Preview of unsaved HTML, instead of the saved app. */
  draftHtml?: string
  className?: string
}) {
  const className_ = className ?? 'size-full border-0 bg-white'
  if (draftHtml !== undefined) return <DraftFrame key={draftHtml} title={title} html={draftHtml} className={className_} />
  if (!appId) return null
  const src = appPageUrl(appId, version)
  return <iframe key={src} title={title} src={src} sandbox={APP_FRAME_SANDBOX} referrerPolicy="no-referrer" className={className_} />
}

/** A fresh frame per draft (the parent keys it on the HTML). The draft is posted on the page's first load only. */
function DraftFrame({ title, html, className }: { title: string; html: string; className: string }) {
  const posted = useRef(false)
  return (
    <iframe
      title={title}
      src={APP_DRAFT_PREVIEW_URL}
      sandbox={APP_FRAME_SANDBOX}
      referrerPolicy="no-referrer"
      className={className}
      onLoad={(event) => {
        if (posted.current) return
        posted.current = true
        // The frame's origin is opaque, so no target origin can name it. The message goes only to this frame's window,
        // on the first load of our own preview page, and carries only the user's own draft.
        // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration
        event.currentTarget.contentWindow?.postMessage({ type: APP_DRAFT_MESSAGE, html }, '*')
      }}
    />
  )
}
