import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import styles from './story.module.css'

/** What the person's larger answers are built from: soft gray groups of rows, as in Settings, and the buttons under them. */

/** The size of every button in the person's answers; the variant sets its color. */
export const PILL = 'rounded-full px-4 text-[13px]'

/** One row of a group: an icon, a title with an optional detail, and what the person can do. */
export function StoryRow({ icon, title, detail, end }: { icon: ReactNode; title: ReactNode; detail?: ReactNode; end?: ReactNode }) {
  return <div className={styles.row}>
    <span className={styles.rowIcon}>{icon}</span>
    <span className="min-w-0 flex-1">
      <b className="block truncate text-sm leading-5 font-medium">{title}</b>
      {detail ? <span className="block text-[12.5px] leading-[17px] text-muted-foreground">{detail}</span> : null}
    </span>
    {end}
  </div>
}

export function StoryDone({ children }: { children: ReactNode }) {
  return <span className="flex h-8 items-center gap-1.5 text-[13px] whitespace-nowrap text-muted-foreground"><Check size={14} />{children}</span>
}

/** What moves the conversation on, at the right edge with the main button last. */
export function StoryActions({ children }: { children: ReactNode }) {
  return <div data-actions className="flex flex-wrap items-center gap-2">{children}</div>
}
