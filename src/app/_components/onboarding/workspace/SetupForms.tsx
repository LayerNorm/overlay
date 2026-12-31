'use client'

import { useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { Button, Input, Toggle } from '@overlay/ui/primitives'
import { Creature } from '@/components/orb/Creature'
import { CHIP } from '../story/StoryForms'
import { PILL, StoryActions, StoryRow } from '../story/StoryList'
import { listNames } from '../story/story-content'
import { PURPOSE_CHOICES, PURPOSES, type SetupAgent } from './setup-content'
import styles from '../story/story.module.css'

/** What the workspace is for: a choice, or the person's own words. */
export function PurposeForm({ onAnswer }: { onAnswer(purpose: string): void }) {
  const [own, setOwn] = useState('')
  return <div className="flex flex-col items-end gap-2.5">
    <div className={styles.chips}>
      {/* overlay:button-style: Choices, like the onboarding choice chips. */}
      {PURPOSE_CHOICES.map((id, index) => <Button key={id} variant="outline" size="sm" className={CHIP} style={{ animationDelay: `${index * 50}ms` }} onClick={() => onAnswer(PURPOSES[id].label)}>{PURPOSES[id].label}</Button>)}
    </div>
    <form className={styles.answer} onSubmit={(event) => { event.preventDefault(); if (own.trim()) onAnswer(own.trim()) }}>
      <Input value={own} onChange={(event) => setOwn(event.target.value.slice(0, 200))} aria-label="What it will work on" placeholder="Or tell me in your own words" autoComplete="off" className="h-auto w-60 border-0 bg-transparent p-0 focus-visible:ring-0" />
      <Button type="submit" variant="primary" size="icon-sm" className="rounded-full" aria-label="Send" disabled={!own.trim()}><ArrowUp /></Button>
    </form>
  </div>
}

/** The agents to bring in, each on until switched off. Its faces fly into the list beside the conversation. */
export function AgentsForm({ agents, busy, onAnswer }: { agents: readonly SetupAgent[]; busy: boolean; onAnswer(agents: SetupAgent[]): void }) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const chosen = agents.filter((agent) => !off.has(agent.name))
  const toggle = (name: string) => setOff((now) => { const next = new Set(now); if (!next.delete(name)) next.add(name); return next })
  return <div className={styles.panel}>
    <div className={styles.list}>
      {agents.map((agent) => <StoryRow key={agent.name} title={agent.name} detail={agent.does}
        icon={<span data-agent-face={agent.name}><Creature shape={agent.shape} color={agent.color} size={26} label="" animated={false} /></span>}
        end={<Toggle checked={!off.has(agent.name)} disabled={busy} onCheckedChange={() => toggle(agent.name)} aria-label={`Add ${agent.name}`} />} />)}
    </div>
    <StoryActions>
      <Button variant="ghost" size="sm" className={PILL} disabled={busy} onClick={() => onAnswer([])}>Skip for now</Button>
      <Button variant="primary" size="sm" className={PILL} disabled={busy || !chosen.length} onClick={() => onAnswer(chosen)}>{chosen.length ? `Add ${listNames(chosen.map((agent) => agent.name))}` : 'Add nobody'}</Button>
    </StoryActions>
  </div>
}
