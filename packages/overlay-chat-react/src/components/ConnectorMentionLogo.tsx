'use client'

import { useEffect, useState } from 'react'
import { Plug } from 'lucide-react'
import { useMarkdownConnectorActions } from './markdown/connector-actions-context'

/** The logo of a connector mentioned in a sent message, as the composer showed it; a plug until it is known. */
export function ConnectorMentionLogo({ name, slug, logoUrl }: { name: string; slug: string; logoUrl?: string }) {
  const actions = useMarkdownConnectorActions()
  const prepare = actions?.prepare
  useEffect(() => { prepare?.(name, slug) }, [name, prepare, slug])
  const [failed, setFailed] = useState<string | null>(null)
  const src = actions?.getLogoUrl?.(name, slug) ?? logoUrl
  if (!src || failed === src) return <Plug size={14} strokeWidth={1.75} className="shrink-0 text-(--muted)" aria-hidden="true" />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={14} height={14} onError={() => setFailed(src)}
      className={`size-3.5 shrink-0 object-contain ${actions?.isMonochromeLogo?.(name, slug) ? 'dark:invert' : ''}`} />
  )
}
