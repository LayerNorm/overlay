'use client'

import type { ReactNode, RefObject } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { StoryRail, type Sidebar } from './StoryRail'
import type { Item } from './useConversation'
import styles from './story.module.css'

type Ref = RefObject<HTMLDivElement | null>

/** The page every setup conversation plays on: the app's sidebar, the messages and the answers under them. */
export function StoryStage<Control extends string>({ stage, main, scroller, layer, sidebar, landing, slots, initial, side, hero, leaving, gone, items, error, control, onBack, busy, leave, children }: {
  stage: Ref
  main: Ref
  scroller: Ref
  /** Above everything, where things fly. */
  layer: Ref
  sidebar: Sidebar
  landing: string | null
  slots: RefObject<Map<string, HTMLSpanElement>>
  /** Whose avatar is at the bottom of the sidebar. */
  initial: string
  /** What sits between the sidebar and the conversation. */
  side?: ReactNode
  hero: 'hidden' | 'big' | 'small'
  leaving: boolean
  gone: boolean
  items: ReadonlyArray<Item<Control>>
  error: string | null
  control(kind: Control): ReactNode
  onBack?(): void
  busy: boolean
  /** The way out, at the top right. */
  leave: ReactNode
  children?: ReactNode
}) {
  return (
    <div ref={stage} className={styles.stage} data-rail={sidebar.shown} data-menu={sidebar.menu.length > 0} data-gone={gone}>
      <StoryRail sidebar={sidebar} landing={landing} slots={slots} initial={(initial || '?').slice(0, 1).toUpperCase()} />
      {side}
      <div ref={main} className={styles.main}>
        {onBack ? <Button variant="ghost" size="icon" className={styles.back} aria-label="Back" disabled={busy} onClick={onBack}><ArrowLeft size={17} /></Button> : null}
        {leave}
        <div ref={scroller} className={styles.scroll}>
          <div className={styles.column} data-leaving={leaving} aria-live="polite">
            <div className={styles.hero} data-size={hero}><OverlayMark size={112} motion="look" /></div>
            {items.map((item) => item.kind === 'typing'
              ? <div key={item.id} className={`${styles.bubble} ${styles.overlay} ${styles.typing}`} role="img" aria-label="Overlay is typing"><i /><i /><i /></div>
              : item.kind === 'control'
                ? <div key={item.id} ref={holdFocus} tabIndex={-1} data-control className={styles.control}>{control(item.control)}</div>
                : <div key={item.id} data-said={item.kind} className={`${styles.bubble} ${item.kind === 'user' ? styles.user : styles.overlay}`}>{item.body}</div>)}
            {error ? <p role="alert" className={styles.problem}>{error}</p> : null}
          </div>
        </div>
      </div>
      {children}
      <div ref={layer} className={styles.layer} aria-hidden />
    </div>
  )
}

/** Answering removes what had the keyboard's focus, so the next control takes it, unless a field in it already did. */
function holdFocus(node: HTMLDivElement | null) {
  if (node && (!document.activeElement || document.activeElement === document.body)) node.focus({ preventScroll: true })
}
