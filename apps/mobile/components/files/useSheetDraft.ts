import { useEffect, useRef, useState } from 'react'
import { parseSheet, setCell, sheetText } from '../../lib/csv'
import { useTextDraft, type SavedText, type SaveText } from './useTextDraft'

/** A sheet being changed cell by cell. `key` changes when its text was read again, and not while cells are typed in. */
export function useSheetDraft(incoming: SavedText, onSave: SaveText) {
  const text = incoming.saved
  const draft = useTextDraft(incoming, onSave)
  const [{ opened, sheet }, setState] = useState(() => ({ opened: text as string | null, sheet: parseSheet(text) }))
  // The file as someone else left it, after a change here was given up or there was none.
  const given = draft.body.toText ? null : draft.body.text
  if (given !== null && given !== opened) setState({ opened: given, sheet: parseSheet(given) })
  const [generation, setGeneration] = useState({ of: given, key: text })
  if (given !== null && given !== generation.of) setGeneration({ of: given, key: given })
  // Several keys can arrive before the screen draws again, so each one builds on the last and not on what is drawn.
  const typed = useRef({ sheet, edits: 0 })
  useEffect(() => { if (opened !== null) typed.current.sheet = sheet }, [opened, sheet])
  const onCell = (row: number, column: number, value: string) => {
    const next = setCell(typed.current.sheet, row, column, value)
    if (next === typed.current.sheet) return
    typed.current = { sheet: next, edits: typed.current.edits + 1 }
    setState({ opened: null, sheet: next })
    draft.setBody({ text: `edit ${typed.current.edits}`, toText: () => sheetText(next) })
  }
  return { draft, sheet, key: generation.key, onCell }
}
