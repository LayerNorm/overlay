'use client'

import { useState, type RefObject } from 'react'
import { ArrowUp, Check, Loader2 } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { ONBOARDING_ROLES } from '@/shared/onboarding/session'
import { PILL, StoryActions } from './StoryList'
import styles from './story.module.css'

/** The conversation's shorter answers: a name, the person's work, what they want help with, and the first task. */

export function NameForm({ initial, fromAccount = '', label = 'Your name', placeholder = label, autoComplete = 'given-name', busy = false, onAnswer }: {
  initial: string; fromAccount?: string; label?: string; placeholder?: string; autoComplete?: string; busy?: boolean; onAnswer(name: string): void
}) {
  const [name, setName] = useState(initial)
  return <div className="flex flex-col gap-1.5">
    <form className={styles.answer} onSubmit={(event) => { event.preventDefault(); if (name.trim() && !busy) onAnswer(name.trim()) }}>
      <Input value={name} onChange={(event) => setName(event.target.value.slice(0, 80))} aria-label={label} autoComplete={autoComplete} autoFocus placeholder={placeholder} disabled={busy} className="h-auto border-0 bg-transparent p-0 focus-visible:ring-0" />
      <Button type="submit" variant="primary" size="icon-sm" className="rounded-full" aria-label="Send" disabled={!name.trim() || busy}><ArrowUp /></Button>
    </form>
    {fromAccount && name === fromAccount ? <p className={styles.caption}>From your account</p> : null}
  </div>
}

export const CHIP = 'h-9 rounded-full px-4 text-[13px] aria-pressed:border-(--muted-light) aria-pressed:bg-(--surface-subtle)'

export function RoleForm({ saved, onAnswer }: { saved: string; onAnswer(role: string): void }) {
  return <div className={styles.chips}>
    {/* overlay:button-style: Choices with a selected state, like the onboarding choice chips. */}
    {ONBOARDING_ROLES.map((role, index) => <Button key={role} variant="outline" size="sm" className={CHIP} style={{ animationDelay: `${index * 50}ms` }} aria-pressed={saved === role} onClick={() => onAnswer(role)}>{role}</Button>)}
  </div>
}

export function UsesForm({ choices, saved, onAnswer }: { choices: string[]; saved: string; onAnswer(uses: string): void }) {
  const [uses, setUses] = useState<string[]>(() => choices.filter((label) => saved.includes(label)))
  const toggle = (label: string) => setUses((list) => (list.includes(label) ? list.filter((item) => item !== label) : [...list, label]))
  return <div className="flex flex-col gap-3">
    <div className={styles.chips}>
      {/* overlay:button-style: Toggles with a selected state, like the onboarding choice chips. */}
      {choices.map((label, index) => <Button key={label} variant="outline" size="sm" className={CHIP} style={{ animationDelay: `${index * 50}ms` }} aria-pressed={uses.includes(label)} onClick={() => toggle(label)}>
        {label}{uses.includes(label) ? <Check className="size-3.5" aria-hidden /> : null}</Button>)}
    </div>
    <StoryActions><Button variant="primary" size="sm" className={PILL} disabled={!uses.length} onClick={() => onAnswer(uses.join(', '))}>Continue</Button></StoryActions>
  </div>
}

export function TaskForm({ initial, suggestions, busy, card, onAnswer }: {
  initial: string
  suggestions: string[]
  busy: boolean
  /** The card that flies into Work once the task is saved. */
  card: RefObject<HTMLDivElement | null>
  onAnswer(task: string): void
}) {
  const [task, setTask] = useState(initial)
  const send = () => { if (task.trim() && !busy) onAnswer(task.trim()) }
  return <div className={styles.panel}>
    <div ref={card} className={styles.task}>
      <Input value={task} onChange={(event) => setTask(event.target.value.slice(0, 3000))} placeholder="What should I work on?" aria-label="Task" autoComplete="off" autoFocus
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) send() }}
        className="h-auto border-0 bg-transparent p-0 text-[15px] font-medium focus-visible:ring-0" />
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>Assigned to</span><span className={styles.assignee}><OverlayMark size={16} label="" />Overlay</span>
        <Button variant="primary" size="sm" className={`ml-auto ${PILL}`} disabled={!task.trim() || busy} onClick={send}>{busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}Create task</Button>
      </div>
    </div>
    <div className={styles.chips}>
      {suggestions.map((suggestion, index) => <Button key={suggestion} variant="outline" size="sm" className="h-auto min-h-8 max-w-full shrink rounded-2xl px-4 py-2 text-left text-[13px] whitespace-normal" style={{ animationDelay: `${200 + index * 60}ms` }} disabled={busy} onClick={() => setTask(suggestion)}>{suggestion}</Button>)}
    </div>
  </div>
}
