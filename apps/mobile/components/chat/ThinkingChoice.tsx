import React, { useState } from 'react'
import type { ChatModel } from '@overlay/app-core'
import { getEffectiveReasoningForModel, type ReasoningLevel } from '@overlay/chat-core'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'

/** Whether a model lets the person choose how hard it thinks. */
export const canChooseThinking = (model: ChatModel | undefined) => Boolean(model?.reasoningLevels?.some((level) => level.value !== 'provider-default'))

/** A `Group` row for how hard the model thinks. Nothing when it can't be chosen. */
export function ThinkingChoice({ model, value, disabled = false, onChange }: {
  model: ChatModel | undefined
  value: ReasoningLevel | undefined
  disabled?: boolean
  onChange: (value: ReasoningLevel) => void
}) {
  const [open, setOpen] = useState(false)
  const levels = model?.reasoningLevels?.filter((level) => level.value !== 'provider-default') ?? []
  if (!model || !levels.length) return null
  const current = getEffectiveReasoningForModel(model, value) ?? 'provider-default'
  const options = [{ value: 'provider-default' as const, label: 'Normal' }, ...levels]
  return (
    <>
      <GroupRow symbol="brain" title="Thinking" value={options.find((level) => level.value === current)?.label} disabled={disabled} onPress={() => setOpen(true)} />
      <ChoiceSheet visible={open} title="Thinking" hint="Harder thinking helps with difficult work. It takes longer and uses more." onClose={() => setOpen(false)}>
        <Group inset={16}>
          {options.map((level) => (
            <GroupRow key={level.value} title={level.label} chosen={level.value === current} chevron={false} onPress={() => { setOpen(false); onChange(level.value) }} />
          ))}
        </Group>
      </ChoiceSheet>
    </>
  )
}
