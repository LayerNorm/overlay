import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { LocalSetupItem, LocalSetupScan } from '@overlay/desktop-bridge'

vi.mock('./DesktopProvider', () => ({ useDesktopBridge: () => null }))
import { LocalSetupList, setupSummary } from './LocalSetupList'

const item = (id: string, kind: LocalSetupItem['kind'], extra: Partial<LocalSetupItem> = {}): LocalSetupItem =>
  ({ id, kind, name: id, detail: `about ${id}`, importable: true, ...extra } as LocalSetupItem)
const items = [item('CLAUDE.md', 'instructions'), item('triage', 'skill'), item('review', 'skill'), item('linear', 'mcp_remote'), item('db', 'mcp_local', { importable: false })]
const list = (picked: string[], apps = [{ id: 'claude_code', name: 'Claude Code', location: '~/.claude', items }]) => renderToStaticMarkup(
  <LocalSetupList scan={{ apps, shellKeys: [] } as unknown as LocalSetupScan} picked={new Set(picked)} busy={false} onToggle={() => {}} />)

test('every tool starts closed, with a summary of what it has', () => {
  const html = list(['CLAUDE.md', 'triage', 'review', 'linear'])
  expect(html).toContain('aria-expanded="false"')
  expect(html).not.toContain('aria-expanded="true"')
  expect(html).not.toContain('about triage')
  expect(html).toContain('Instructions, 2 skills, 2 MCP servers')
  expect(setupSummary([items[1]!])).toBe('1 skill')
})

test('one tick covers all of a tool’s items that can be imported', () => {
  expect(list(['CLAUDE.md', 'triage', 'review', 'linear'])).toContain('aria-checked="true"')
  const some = list(['triage'])
  expect(some).toContain('aria-checked="mixed"')
  expect(some).toContain('1 of 4')
  expect(list([])).toContain('aria-checked="false"')
  const done = list([], [{ id: 'codex', name: 'Codex', location: '~/.codex', items: [item('triage', 'skill', { imported: true })] }])
  expect(done).toContain('Imported')
  expect(done).not.toContain('role="checkbox"')
})
