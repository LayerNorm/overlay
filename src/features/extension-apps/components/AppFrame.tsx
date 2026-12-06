'use client'

/**
 * Runs an app. A saved app loads from `/api/v1/apps/:id/page`, its own document with a sandbox policy, so its scripts
 * run on an opaque origin. An unsaved draft (the editor preview) is a `blob:` document, which also gets an opaque origin
 * from the iframe sandbox. Neither can reach the app's cookies, APIs or top navigation.
 */
import { useEffect, useMemo } from 'react'

export const APP_FRAME_SANDBOX = 'allow-scripts allow-forms allow-modals'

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
  const blobUrl = useMemo(
    () => (draftHtml !== undefined ? URL.createObjectURL(new Blob([draftHtml], { type: 'text/html' })) : null),
    [draftHtml],
  )
  useEffect(() => () => { if (blobUrl) URL.revokeObjectURL(blobUrl) }, [blobUrl])
  const src = useMemo(() => (draftHtml !== undefined ? blobUrl : appId ? appPageUrl(appId, version) : null), [appId, blobUrl, draftHtml, version])
  if (!src) return null
  return (
    <iframe
      key={src}
      title={title}
      src={src}
      sandbox={APP_FRAME_SANDBOX}
      referrerPolicy="no-referrer"
      className={className ?? 'size-full border-0 bg-white'}
    />
  )
}
