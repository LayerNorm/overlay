import { diffBlockKeys } from '@overlay/app-core/note-diff'
import { parseNoteMarkdown, serializeNoteMarkdown } from '@overlay/app-core/note-markdown'

type Tree = ReturnType<typeof parseNoteMarkdown>

/** One place where two versions of a note differ. */
export type NoteChange = { before: string; after: string; range: [baseStart: number, baseEnd: number, nextStart: number, nextEnd: number] }

const write = (children: Tree['children']) => serializeNoteMarkdown({ type: 'root', children }).trim()

/** What was changed between two versions of a note, from top to bottom. */
export function noteChanges(base: string, next: string): NoteChange[] {
  const [old, now] = [parseNoteMarkdown(base).children, parseNoteMarkdown(next).children]
  return diffBlockKeys(old.map((block) => write([block])), now.map((block) => write([block])))
    .map((range) => ({ range, before: write(old.slice(range[0], range[1])), after: write(now.slice(range[2], range[3])) }))
}

/** The new version with one of its changes taken back. */
export function undoNoteChange(base: string, next: string, { range: [from, to, start, end] }: NoteChange): string {
  const [old, now] = [parseNoteMarkdown(base).children, parseNoteMarkdown(next).children]
  return serializeNoteMarkdown({ type: 'root', children: [...now.slice(0, start), ...old.slice(from, to), ...now.slice(end)] })
}
