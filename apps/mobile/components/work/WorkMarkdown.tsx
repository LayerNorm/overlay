import React from 'react'
import { EnrichedMarkdownText } from 'react-native-enriched-markdown'
import type { Theme } from '../../constants/theme'
import { openLink } from '../../lib/openLink'
import { markdownBlockStyles, markdownSource } from '../../lib/markdownBlocks'

/**
 * Native markdown. `variant="chat"` is the reading size for assistant replies
 * (paragraphs, lists, headings and code share one type scale); the default is
 * the compact size used in Work details.
 */
export function WorkMarkdown({
  text,
  theme,
  variant = 'compact',
  fontSize,
  codeBackground,
}: {
  text: string
  theme: Theme
  variant?: 'compact' | 'chat'
  /** Message text size, when it is not the variant's own. */
  fontSize?: number
  /** Code's fill, for text that already sits on the usual code color (a chat bubble). */
  codeBackground?: string
}) {
  const chat = variant === 'chat'
  const body = {
    fontFamily: 'Geist',
    color: (chat ? theme.foreground : theme.muted) as string,
    fontSize: fontSize ?? (chat ? 16 : 14),
    lineHeight: fontSize ? Math.round(fontSize * 1.38) : chat ? 24 : 22,
  }
  const codeFill = (codeBackground ?? theme.surfaceSubtle) as string
  const blocks = markdownBlockStyles(theme)
  return (
    <EnrichedMarkdownText
      onLinkPress={({ url }) => void openLink(url).catch(() => undefined)}
      {...markdownSource(text)}
      selectable={fontSize === undefined}
      markdownStyle={{
        ...blocks,
        table: { ...blocks.table, fontSize: Math.max(14, body.fontSize - 1), headerBackgroundColor: codeFill, marginBottom: 8 },
        paragraph: { ...body, marginTop: 0, marginBottom: chat ? 8 : 0 },
        list: {
          fontFamily: body.fontFamily,
          color: body.color,
          fontSize: body.fontSize,
          // The native view under-measures list bottom margins (text after a
          // list gets clipped), so lists keep zero vertical margins.
          marginTop: 0,
          marginBottom: 0,
          lineHeight: body.lineHeight,
          bulletColor: theme.foreground as string,
          bulletSize: chat ? 5 : 4,
          markerColor: theme.foreground as string,
          gapWidth: chat ? 10 : 8,
          marginLeft: chat ? 6 : 4,
        },
        strong: { fontFamily: 'GeistSemibold', fontWeight: 'normal', color: theme.foreground as string },
        h1: { fontFamily: 'GeistSemibold', color: theme.foreground as string, fontSize: chat ? 22 : 20, lineHeight: chat ? 28 : undefined, marginTop: chat ? 8 : 0, marginBottom: chat ? 8 : 0 },
        h2: { fontFamily: 'GeistSemibold', color: theme.foreground as string, fontSize: chat ? 19 : 17, lineHeight: chat ? 25 : undefined, marginTop: chat ? 8 : 0, marginBottom: chat ? 6 : 0 },
        h3: { fontFamily: 'GeistSemibold', color: theme.foreground as string, fontSize: chat ? 17 : 15, marginTop: chat ? 6 : 0, marginBottom: chat ? 4 : 0 },
        link: { color: theme.foreground as string, underline: true },
        // Inline code as on the web: a soft fill at 90% of the text size, no
        // outline, so a value in backticks reads as text rather than a boxed chip.
        code: {
          color: theme.foreground as string,
          backgroundColor: codeFill,
          borderColor: codeFill,
          fontFamily: 'Menlo',
          fontSize: Math.round(body.fontSize * 0.9 * 10) / 10,
        },
        codeBlock: { ...blocks.codeBlock, backgroundColor: codeFill },
        blockquote: {
          ...blocks.blockquote,
          ...body,
          color: theme.muted as string,
          marginBottom: 0,
        },
      }}
    />
  )
}
