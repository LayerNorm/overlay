'use client'

import { useDefaultMemoryOwner, useMemoryCounts } from '../hooks/useMemoryPage'

/** How many memories the person sees, beside the page's title. */
export function MemoryTotal() {
  const counts = useMemoryCounts(useDefaultMemoryOwner())
  if (!counts?.all) return null
  return <span className="text-sm font-normal text-(--muted-light) tabular-nums">{counts.all.toLocaleString('en-US')}{counts.more ? '+' : ''}</span>
}
