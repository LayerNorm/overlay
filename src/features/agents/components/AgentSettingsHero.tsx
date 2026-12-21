'use client'

import { useRef, useState } from 'react'
import { Button, Input } from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import { AgentCreature, Creature } from '@/components/orb/Creature'
import { chiefRoleLabel, isChief, usesOverlayMark } from '@/shared/agents/chief-identity'
import type { useAgentEditorController } from './AgentEditorPage'

const HERO_SIZE = 84

/** Who the agent is, at the top of its settings: its avatar opens Appearance, its name and description edit in place. */
export function AgentSettingsHero({ editor, onEditAppearance, onBlurSave }: {
  editor: ReturnType<typeof useAgentEditorController>
  onEditAppearance(): void
  onBlurSave(): void
}) {
  const { form, agent } = editor
  const name = form.name || agent?.name || 'Agent'
  const readOnly = !agent || agent.canEdit === false
  const fixedIdentity = usesOverlayMark(agent)
  return (
    <div className="flex flex-col items-center text-center">
      {readOnly || fixedIdentity ? (
        <AgentCreature agent={agent ?? { name }} isDefault={fixedIdentity} size={HERO_SIZE} />
      ) : (
        <Button variant="ghost" type="button" aria-label="Change appearance" title="Change appearance" onClick={onEditAppearance}
          className={unstyledButton('rounded-[26px] outline-offset-4 transition-transform active:scale-95 motion-reduce:transition-none')}>
          <Creature shape={form.avatarShape} color={form.avatarColor} size={HERO_SIZE} label="" />
        </Button>
      )}
      <h2 aria-label={name} className="mt-3 max-w-full text-[22px] font-semibold leading-7 tracking-[-0.01em] text-(--foreground)">
        {readOnly || fixedIdentity ? name : (
          <InlineEditor ariaLabel="Edit agent name" value={name} className="text-[22px] font-semibold leading-7 text-(--foreground)"
            onCommit={(value) => { form.setName(value); form.markDirty() }} onBlurSave={onBlurSave} />
        )}
      </h2>
      {agent && isChief(agent) ? <p className="mt-0.5 text-[13px] text-(--muted)">{chiefRoleLabel(agent)} · Pinned</p> : null}
      <div className="mt-0.5 max-w-full text-sm leading-5 text-(--muted)">
        {readOnly ? agent?.description : (
          <InlineEditor ariaLabel="Edit agent description" value={form.description} placeholder="Add a description"
            className="text-sm font-normal leading-5 text-(--muted)"
            onCommit={(value) => { form.setDescription(value); form.markDirty() }} onBlurSave={onBlurSave} />
        )}
      </div>
    </div>
  )
}

function InlineEditor({ ariaLabel, value, placeholder, className, onCommit, onBlurSave }: {
  ariaLabel: string
  value: string
  placeholder?: string
  className: string
  onCommit(value: string): void
  onBlurSave(): void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const editingRef = useRef(false)

  const begin = () => {
    setDraft(value)
    editingRef.current = true
    setEditing(true)
  }
  const finish = (commit: boolean) => {
    if (!editingRef.current) return
    editingRef.current = false
    setEditing(false)
    if (commit && draft !== value) onCommit(draft)
    if (commit) window.setTimeout(onBlurSave, 0)
  }

  if (!editing) {
    return (
      <Button variant="ghost" type="button" aria-label={ariaLabel} onClick={begin}
        className={`h-auto max-w-full whitespace-normal rounded-lg px-2 py-0.5 hover:bg-(--settings-press) ${className}`}>
        <span className="line-clamp-3">{value || placeholder}</span>
      </Button>
    )
  }
  return (
    <Input
      autoFocus
      aria-label={ariaLabel}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' && event.key !== 'Enter') return
        event.preventDefault()
        finish(event.key === 'Enter')
      }}
      className={`h-auto min-w-0 border-0 bg-transparent px-1 py-0.5 text-center shadow-none ${className}`}
    />
  )
}
