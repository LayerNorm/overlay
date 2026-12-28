'use client'

import { useEffect, useState } from 'react'
import { Plug } from 'lucide-react'
import { useMarkdownConnectorActions } from './markdown/connector-actions-context'

/** The logo of a connector mentioned in a sent message, as the composer showed it; a plug until it is known. */
export function ConnectorMentionLogo({ name, slug }: { name: string; slug: string }) {
  const actions = useMarkdownConnectorActions()
  const prepare = actions?.prepare
  useEffect(() => { prepare?.(name, slug) }, [name, prepare, slug])
  const [failed, setFailed] = useState<string | null>(null)
  const src = actions?.getLogoUrl?.(name, slug)
  if (!src || failed === src) return <Plug size={11} strokeWidth={1.75} aria-hidden="true" />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={13} height={13} onError={() => setFailed(src)}
      className={`size-[13px] shrink-0 object-contain ${actions?.isMonochromeLogo?.(name, slug) ? 'dark:invert' : ''}`} />
  )
}
