import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { errorText } from '../../lib/errorText'
import { showToast } from '../motion/Toast'

/** How long typing must pause before a note or sheet saves itself. */
export const AUTOSAVE_MS = 800

/** The file's text, or what an editor holds and how to read that as the file's text when it is saved. */
export type DraftBody = { text: string; toText?: () => string }
export type SavedText = { title: string; saved: string; updatedAt: number }
export type SaveText = (value: { title: string; content: string; expectedUpdatedAt: number }) => Promise<{ updatedAt: number }>

type Draft = { title: string; body: DraftBody }
type Base = Draft & { saved: string; updatedAt: number }

const sameBody = (a: DraftBody, b: DraftBody) => a.text === b.text && Boolean(a.toText) === Boolean(b.toText)
const textOf = (body: DraftBody) => (body.toText ? body.toText() : body.text)
const baseOf = (note: SavedText): Base => ({ title: note.title, body: { text: note.saved }, saved: note.saved, updatedAt: note.updatedAt })

/**
 * A note or sheet being written: it saves a moment after typing stops and when it is left, always against the version it was
 * read at. A save that fails keeps the draft and waits for the next edit instead of trying again in a loop.
 */
export function useTextDraft(incoming: SavedText, onSave: SaveText) {
  const [base, setBase] = useState(() => baseOf(incoming))
  const [draft, setDraft] = useState<Draft>(() => ({ title: base.title, body: base.body }))
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(0)
  const [failed, setFailed] = useState<{ draft: Draft; message: string } | null>(null)
  const dirty = draft.title !== base.title || !sameBody(draft.body, base.body)
  const newer = !saving && incoming.updatedAt > base.updatedAt
  if (newer && incoming.saved === base.saved) {
    // A rename or a move changes the file's version but not its words, which stay as they are on the page.
    setBase({ ...base, title: incoming.title, updatedAt: incoming.updatedAt })
    if (draft.title === base.title && draft.title !== incoming.title) setDraft({ ...draft, title: incoming.title })
  } else if (newer && !dirty) {
    const next = baseOf(incoming)
    setBase(next)
    setDraft({ title: next.title, body: next.body })
  }
  const stuck = failed?.draft === draft
  /** The save on its way, and the version it makes. Only one runs at a time, so each knows the version before it. */
  const sending = useRef<{ draft: Draft; version: Promise<number | null> } | null>(null)

  async function save() {
    if (saving || sending.current || !dirty) return
    const sent = draft
    const saved = (async () => {
      const content = textOf(sent.body)
      const { updatedAt } = await onSave({ title: sent.title.trim() || 'Untitled', content, expectedUpdatedAt: base.updatedAt })
      return { content, updatedAt }
    })()
    sending.current = { draft: sent, version: saved.then((done) => done.updatedAt, () => null) }
    setSaving(true)
    setFailed(null)
    try {
      const done = await saved
      // The base is what was sent. Text typed while the save was on its way stays and saves next.
      setBase({ ...sent, saved: done.content, updatedAt: done.updatedAt })
      setSavedAt(Date.now())
    } catch (cause) {
      setFailed({ draft: sent, message: cause instanceof Error ? cause.message : 'Could not save this.' })
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!dirty || saving || stuck) return
    const timer = setTimeout(() => void save(), AppState.currentState === 'active' ? AUTOSAVE_MS : 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, dirty, saving, stuck])

  // Kept in refs so leaving the app or the page sees the latest draft.
  const pending = useRef<{ draft: Draft; updatedAt: number } | null>(null)
  const saveRef = useRef(onSave)
  const saveNow = useRef(save)
  useEffect(() => {
    saveRef.current = onSave
    saveNow.current = save
    // A save that failed gets one more try on the way out, and a message if that fails too.
    pending.current = dirty ? { draft, updatedAt: base.updatedAt } : null
    if (!saving) sending.current = null
  })
  useEffect(() => {
    /** The page is gone, so what was not saved yet is saved from here, after a save that is still on its way. */
    const leave = async () => {
      const next = pending.current
      if (!next) return
      const before = sending.current
      try {
        const version = before ? await before.version : null
        if (before?.draft === next.draft && version !== null) return
        await saveRef.current({
          title: next.draft.title.trim() || 'Untitled',
          content: textOf(next.draft.body),
          expectedUpdatedAt: version ?? next.updatedAt,
        })
      } catch (cause) {
        showToast({ text: errorText(cause, 'Your last changes could not be saved.') })
      }
    }
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') void saveNow.current() })
    return () => {
      subscription.remove()
      void leave()
    }
  }, [])

  return {
    title: draft.title,
    body: draft.body,
    setTitle: (title: string) => setDraft((current) => (current.title === title ? current : { ...current, title })),
    setBody: (body: DraftBody) => setDraft((current) => (sameBody(current.body, body) ? current : { ...current, body })),
    busy: saving || (dirty && !stuck),
    savedAt,
    error: stuck && !saving ? failed.message : null,
    /** Someone else's version, when a draft here is in its way. */
    conflict: stuck && newer,
    keepMine: () => {
      setBase(baseOf(incoming))
      setFailed(null)
    },
    useTheirs: () => {
      const next = baseOf(incoming)
      setBase(next)
      setDraft({ title: next.title, body: next.body })
      setFailed(null)
    },
    retry: () => void save(),
  }
}

export type TextDraft = ReturnType<typeof useTextDraft>
