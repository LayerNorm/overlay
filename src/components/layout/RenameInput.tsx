'use client'

import { useEffect, useRef, useState } from 'react'
import { Input } from '@overlay/ui/primitives'
import { unstyledInput } from '@overlay/ui/control-reset'

/** A name being edited where it stands. Enter or clicking away saves it; Escape or an empty name keeps the old one. */
export function RenameInput({ name, onSave, onDone, selectTo = name.length, maxLength = 120 }: {
  name: string
  onSave(name: string): void
  onDone(): void
  /** How much of the name starts selected, to leave out a file's extension. */
  selectTo?: number
  maxLength?: number
}) {
  const [value, setValue] = useState(name)
  const input = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  const initialSelection = useRef(selectTo)
  useEffect(() => {
    input.current?.focus()
    input.current?.setSelectionRange(0, initialSelection.current)
  }, [])
  const finish = (save: boolean) => {
    if (finished.current) return
    finished.current = true
    const next = value.trim()
    if (save && next && next !== name) onSave(next)
    onDone()
  }
  return (
    <Input
      ref={input} aria-label="Name" value={value} maxLength={maxLength}
      onChange={(event) => setValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) finish(true)
        else if (event.key === 'Escape') finish(false)
      }}
      className={unstyledInput('min-w-0 flex-1 bg-transparent text-[length:inherit] text-(--foreground) outline-hidden')}
    />
  )
}
