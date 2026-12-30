import React from 'react'
import type { KnowledgeFile } from '@overlay/app-core'
import type { Theme } from '../../constants/theme'
import { fileMeta } from '../../lib/fileKinds'
import { DocumentMarkdown } from '../knowledge/DocumentMarkdown'
import { ResourceState } from '../knowledge/ResourceViews'
import { T } from '../shell/primitives'

const PLAIN_TEXT = /\.(txt|log|json|xml|ya?ml|csv|tsv|[cm]?[jt]sx?|py|rb|go|rs|swift|java|kt|c|cpp|h|cs|php|sh|sql|css|toml|ini)$/i

/** A text file at reading size, filling its page. Code and data keep their own line breaks. */
export function TextFile({ theme, file }: { theme: Theme; file: KnowledgeFile }) {
  const text = file.textContent ?? file.content ?? ''
  return (
    <>
      <T style={{ color: theme.muted, fontSize: 13, marginTop: 4, marginBottom: 18 }}>{fileMeta(file, file.updatedAt)}</T>
      {!text.trim() ? (
        <ResourceState theme={theme} empty="This file is empty." />
      ) : PLAIN_TEXT.test(file.name) ? (
        <T selectable style={{ color: theme.foreground, ...(/\.txt$/i.test(file.name) ? { fontSize: 16, lineHeight: 24 } : { fontFamily: 'Menlo', fontSize: 14, lineHeight: 21 }) }}>{text}</T>
      ) : (
        <DocumentMarkdown theme={theme} text={text} />
      )}
    </>
  )
}
