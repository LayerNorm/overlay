import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { MemoryImport } from '../hooks/useMemoryImports'
import { MemoryImportCard } from './MemoryImportCard'

const card = (row: Partial<MemoryImport>) => renderToStaticMarkup(
  <MemoryImportCard row={{ importId: 'i', requestId: 'r', state: 'working', pieces: 10, piecesDone: 4, added: 0, skipped: 0, resumeAt: null, updatedAt: 0, ...row } as MemoryImport}
    viewing={false} onView={() => {}} onUndo={() => {}} onDismiss={() => {}} onUpgrade={() => {}} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')

test('a running import says how far it is and that it goes on by itself', () => {
  expect(card({})).toContain('Reading what you added')
  expect(card({ added: 1240 })).toContain('Added 1,240 memories so far|You can close Settings. This keeps going.')
  expect(card({ state: 'waiting', added: 640, resumeAt: Date.now() + 200_000 })).toContain('The rest continues by itself in 4 minutes.')
})

test('a finished import can be viewed or undone, and a full Free plan offers the upgrade', () => {
  expect(card({ state: 'done', added: 640, skipped: 6 })).toBe('|Added 640 memories|Skipped 6 you already had.|Undo|View|')
  expect(card({ state: 'done', skipped: 12 })).toBe('|You already had all of it|')
  expect(card({ state: 'full', added: 40 })).toBe('|Added 40 memories|Free holds 500 memories. Upgrade and I’ll add the rest.|Undo|Upgrade|')
})
