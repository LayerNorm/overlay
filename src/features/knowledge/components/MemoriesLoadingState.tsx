import { Skeleton } from '@overlay/ui/primitives'

export function MemoriesLoadingState() {
  return (
    <div role="status" aria-label="Loading memories" className="divide-y divide-(--soft-line) overflow-hidden rounded-[18px] bg-(--soft-group)">
      {[72, 54, 83, 61, 47].map(width => (
        <div key={width} className="flex h-11 items-center gap-3 px-4"><Skeleton className="size-4 rounded" /><Skeleton className="h-3" style={{ width: `${width}%` }} /></div>
      ))}
    </div>
  )
}
