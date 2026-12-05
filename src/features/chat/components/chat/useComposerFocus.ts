'use client'

import { useEffect } from 'react'
import type { RefObject } from 'react'

type FocusableComposer = {
  focus: () => void
  getElement?: () => HTMLElement | null
}

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
const OPEN_MODAL_SELECTOR = '[role="dialog"][data-state="open"], [aria-modal="true"]'
// The composer often mounts a few frames after the thread opens (transcript skeleton first).
const OPEN_FOCUS_MAX_FRAMES = 90

function composerElement(composer: FocusableComposer | null): HTMLElement | null {
  const el = composer?.getElement?.() ?? null
  if (!el || !el.isConnected || !el.isContentEditable) return null
  // Skip composers hidden by layout (collapsed panel, inactive tab).
  return el.getClientRects().length > 0 ? el : null
}

function isInsideComposer(target: Element | null, composer: FocusableComposer | null): boolean {
  const el = composer?.getElement?.()
  return Boolean(el && target && (target === el || el.contains(target)))
}

function isEditable(target: Element | null): boolean {
  return Boolean(target?.closest(EDITABLE_SELECTOR))
}

/** True when moving focus to the composer would take it from something the person is using. */
function focusIsBusyElsewhere(composer: FocusableComposer | null): boolean {
  if (typeof document === 'undefined') return true
  if (document.querySelector(OPEN_MODAL_SELECTOR)) return true
  const active = document.activeElement
  if (!active || active === document.body) return false
  return isEditable(active) && !isInsideComposer(active, composer)
}

function prefersNoAutoFocus(): boolean {
  // On touch screens focusing the composer opens the keyboard over the thread.
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

/**
 * `/` anywhere in the thread (outside another text field) jumps to the composer.
 * Listens in the capture phase so it runs before page-level key handlers.
 */
export function useSlashFocusesComposer(composerRef: RefObject<FocusableComposer | null>, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== '/' || event.defaultPrevented) return
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (isInsideComposer(target, composerRef.current) || isEditable(target)) return
      if (!composerElement(composerRef.current)) return
      event.preventDefault()
      composerRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [composerRef, enabled])
}

/**
 * Puts the cursor in the composer when a thread opens, and again whenever `threadKey` changes.
 * Leaves focus alone when another field or a dialog has it, and on touch screens.
 */
export function useFocusComposerOnOpen(
  composerRef: RefObject<FocusableComposer | null>,
  threadKey: string | null | undefined,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled || threadKey === undefined || prefersNoAutoFocus()) return
    let frame = 0
    let handle = 0
    const attempt = () => {
      const composer = composerRef.current
      if (composerElement(composer)) {
        if (!focusIsBusyElsewhere(composer)) composer?.focus()
        return
      }
      frame += 1
      if (frame < OPEN_FOCUS_MAX_FRAMES) handle = window.requestAnimationFrame(attempt)
    }
    handle = window.requestAnimationFrame(attempt)
    return () => window.cancelAnimationFrame(handle)
  }, [composerRef, enabled, threadKey])
}
