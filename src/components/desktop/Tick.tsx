import { Check, Minus } from 'lucide-react'
import { cn } from '@overlay/ui'

/** A square tick inside a row that is itself the checkbox. */
export function Tick({ state }: { state: boolean | 'mixed' }) {
  return (
    <span aria-hidden className={cn('grid size-[17px] shrink-0 place-items-center rounded-[5px] border border-(--muted-light)',
      state && 'border-(--foreground) bg-(--foreground) text-(--background)')}>
      {state === 'mixed' ? <Minus size={12} strokeWidth={3} /> : state ? <Check size={12} strokeWidth={3} /> : null}
    </span>
  )
}
