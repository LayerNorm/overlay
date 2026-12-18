import type { Editor } from '@tiptap/core'
import type { NotebookEditorLifecycleSnapshot, NotebookNote } from '@overlay/app-core'
import { noteMarkdownToEditorHtml, toCanonicalNoteMarkdown } from '@overlay/app-core/note-markdown'

/** Activity reconnects the editor effect with the original note, even after an autosave. */
export function noteHtmlForHydration(
  note: Pick<NotebookNote, '_id' | 'content'>,
  snapshot?: NotebookEditorLifecycleSnapshot,
): string {
  const selected = snapshot?.selectedId === note._id && !snapshot.hydrating ? snapshot : undefined
  // Unsaved drafts already contain TipTap HTML. Preserve them verbatim, including during a conflict.
  if (selected?.dirty) return selected.content
  return noteMarkdownToEditorHtml(toCanonicalNoteMarkdown(selected?.content ?? note.content))
}

/**
 * One "line" per top-level doc block, joined with newlines — matches InlineDiffExtension.getBlockRanges
 * and the notebook agent's read_note / propose_edit line indices.
 */
export function noteContentFromEditor(editor: Editor): string {
  const blocks: string[] = []
  editor.state.doc.forEach((node) => {
    blocks.push(node.textContent)
  })
  return blocks.join('\n')
}
