'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useDialogReturnFocus } from '../../hooks/useDialogReturnFocus'
import { Command, CommandDialog, CommandInput, CommandItem, CommandList } from '../ui/command'

export type CommandPaletteRow = (
  | { kind: 'action'; id: string; label: string; icon?: ReactNode; emphasized?: boolean }
  | { kind: 'category'; id: string; label: string; icon?: ReactNode }
  | {
      kind: 'item'
      id: string
      label: string
      description?: string
      icon?: ReactNode
      logoUrl?: string
      /** Shown at the row's right end, after the description (a scope tag, for example). */
      trailing?: ReactNode
      /** The label as shown, with the words that matched marked, say. */
      title?: ReactNode
      /** A second line: the text inside the item that matched. */
      snippet?: ReactNode
      /** How long ago, at the right end. */
      time?: string
      /** At the right end of the second line. */
      note?: string
    }
) & { disabled?: boolean }

export interface CommandPaletteBreadcrumb {
  label: string
  icon?: ReactNode
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  query: string
  onQueryChange: (query: string) => void
  placeholder?: string
  breadcrumb?: CommandPaletteBreadcrumb | null
  onBreadcrumbBack?: () => void
  rows: CommandPaletteRow[]
  loading?: boolean
  /** When set, replaces the row list (e.g. no results). */
  emptyState?: ReactNode
  onActivateRow: (row: CommandPaletteRow) => void
  /** A control at the right of the search row, such as a scope filter. */
  filter?: ReactNode
  /** A row of controls between the search row and the results. */
  filters?: ReactNode
  /** A quiet label above the results. */
  heading?: string
  /**
   * Selects the first row again when it changes. Without it that also happens whenever the number of rows does, which
   * would move the selection while results are still arriving.
   */
  resetKey?: string
}

export function CommandPalette({
  open,
  onClose,
  query,
  onQueryChange,
  placeholder = 'Type a command or search...',
  breadcrumb = null,
  onBreadcrumbBack,
  rows,
  loading = false,
  emptyState,
  onActivateRow,
  filter,
  filters,
  heading,
  resetKey,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const returnFocus = useDialogReturnFocus()
  const [activeValue, setActiveValue] = useState('')
  const firstValue = rows.find((row) => !row.disabled)?.id ?? ''
  // Keep the legacy reset on open, category change and result-count change.
  // cmdk owns arrow selection, disabled-item skipping and scrolling thereafter.
  const reset = resetKey ?? `${rows.length}:${firstValue}`
  const latestFirst = useRef(firstValue)
  useEffect(() => { latestFirst.current = firstValue }, [firstValue])
  useEffect(() => {
    queueMicrotask(() => setActiveValue(latestFirst.current))
  }, [open, breadcrumb?.label, reset])
  // The first row stays selected as better ones arrive above it, until the person moves.
  const movedRef = useRef(false)
  useEffect(() => { movedRef.current = false }, [open, reset])
  useEffect(() => {
    if (!movedRef.current) queueMicrotask(() => setActiveValue(firstValue))
  }, [firstValue])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open, breadcrumb?.label])

  const goBack = () => {
    onBreadcrumbBack?.()
    inputRef.current?.focus()
  }
  const showSpinner = loading && rows.length === 0 && !emptyState

  return (
    <CommandDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      contentProps={{
        ...returnFocus,
        overlayClassName: 'bg-black/40 backdrop-blur-xs',
        onOpenAutoFocus: (event) => {
          returnFocus.onOpenAutoFocus()
          event.preventDefault()
          inputRef.current?.focus()
        },
        onEscapeKeyDown: (event) => {
          if (breadcrumb && onBreadcrumbBack) {
            event.preventDefault()
            goBack()
          }
        },
      }}
    >
      <Command
        label="Command palette"
        shouldFilter={false}
        vimBindings={false}
        value={activeValue}
        onValueChange={setActiveValue}
        // The list also moves the selection by itself, so only the keys and the pointer count as the person moving.
        onKeyDownCapture={(event) => { if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) movedRef.current = true }}
        onPointerMoveCapture={() => { movedRef.current = true }}
      >
        {breadcrumb ? (
          <div className="flex shrink-0 items-center gap-1.5 bg-(--surface-muted) px-4 py-2 text-[10px] font-medium uppercase tracking-wider text-(--muted-light)">
            <button
              type="button"
              onClick={goBack}
              onKeyDown={(event) => {
                // Native breadcrumb activation must not also activate the cmdk row.
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
              }}
              className="transition-colors hover:text-(--foreground)"
            >
              All
            </button>
            <ChevronRight size={10} className="opacity-60" aria-hidden="true" />
            {breadcrumb.icon ? (
              <span className="opacity-60 [&_svg]:h-[11px] [&_svg]:w-[11px]">
                {breadcrumb.icon}
              </span>
            ) : null}
            <span>{breadcrumb.label}</span>
            <span className="ml-auto text-[9px] opacity-60">esc to go back</span>
          </div>
        ) : null}
        <CommandInput
          ref={inputRef}
          value={query}
          onValueChange={onQueryChange}
          placeholder={placeholder}
          trailing={filter}
        />
        {filters}
        <CommandList aria-busy={loading}>
          {heading && !showSpinner && !emptyState ? <p className="px-4 pt-1 pb-1 text-xs text-(--muted-light)">{heading}</p> : null}
          {showSpinner ? (
            <div
              role="status"
              aria-label="Searching"
              className="flex items-center justify-center py-10"
            >
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-(--muted) border-t-transparent" />
            </div>
          ) : emptyState ? (
            <div role="status" className="px-4 py-8 text-center text-xs text-(--muted-light)">
              {emptyState}
            </div>
          ) : (
            rows.map((row) => row.kind === 'item' ? <ItemRow key={row.id} row={row} onSelect={() => onActivateRow(row)} /> : (
              <CommandItem
                key={row.id}
                value={row.id}
                disabled={row.disabled}
                onSelect={() => onActivateRow(row)}
                className={
                  row.kind === 'action'
                    ? 'mx-2 my-1 rounded-lg px-3 py-2.5 text-(--foreground)'
                    : undefined
                }
              >
                {row.icon ? (
                  <span
                    className={
                      row.kind === 'action'
                        ? 'shrink-0 [&_svg]:h-4 [&_svg]:w-4'
                        : 'shrink-0 opacity-70 [&_svg]:h-4 [&_svg]:w-4'
                    }
                  >
                    {row.icon}
                  </span>
                ) : null}
                <span
                  className={
                    row.kind === 'action'
                      ? row.emphasized
                        ? 'font-medium'
                        : undefined
                      : 'min-w-0 flex-1 truncate font-medium'
                  }
                >
                  {row.label}
                </span>
                {row.kind === 'category' ? (
                  <ChevronRight
                    size={14}
                    strokeWidth={1.75}
                    className="shrink-0 opacity-50"
                    aria-hidden="true"
                  />
                ) : null}
              </CommandItem>
            ))
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

/** What a search found: its name, where it is and when, and under it the text that matched. */
function ItemRow({ row, onSelect }: { row: Extract<CommandPaletteRow, { kind: 'item' }>; onSelect(): void }) {
  return (
    <CommandItem
      value={row.id} disabled={row.disabled} onSelect={onSelect}
      className="mx-2 grid min-h-9.5 grid-cols-[20px_minmax(0,1fr)_auto] gap-x-2.5 gap-y-0 rounded-[10px] px-2.5 transition-none"
    >
      <span className="flex justify-center text-(--muted)">
        {row.logoUrl ? <img src={row.logoUrl} alt="" className="size-4 rounded-sm object-contain" /> : row.icon}
      </span>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-medium text-(--foreground)">{row.title ?? row.label}</span>
        {row.description ? <span className="max-w-[45%] shrink-0 truncate text-xs text-(--muted-light)">{row.description}</span> : null}
        {row.trailing}
      </span>
      <span className="text-right text-xs whitespace-nowrap text-(--muted-light)">{row.time}</span>
      {row.snippet ? (
        <>
          <span className="col-start-2 min-w-0 truncate text-[13px] text-(--muted)">{row.snippet}</span>
          <span className="text-right text-xs whitespace-nowrap text-(--muted-light)">{row.note}</span>
        </>
      ) : null}
    </CommandItem>
  )
}
