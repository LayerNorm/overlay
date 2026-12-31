import React from 'react'
import { EnrichedMarkdownText } from 'react-native-enriched-markdown'
import type { Theme } from '../../constants/theme'
import { openLink } from '../../lib/openLink'
import { markdownBlockStyles, markdownSource } from '../../lib/markdownBlocks'

/** Markdown at reading size, as notes and documents show it. */
export function DocumentMarkdown({
  theme,
  text,
}: {
  theme: Theme
  text: string
}) {
  return (
    <EnrichedMarkdownText
      onLinkPress={({ url }) => void openLink(url).catch(() => undefined)}
      {...markdownSource(text)}
      markdownStyle={{
        ...markdownBlockStyles(theme),
        paragraph: {
          fontFamily: 'Geist',
          fontSize: 17,
          lineHeight: 26.5,
          color: theme.foreground,
          marginBottom: 12,
        },
        h1: { fontFamily: 'GeistSemibold', fontSize: 25, color: theme.foreground, marginBottom: 16 },
        h2: {
          fontFamily: 'GeistSemibold',
          fontSize: 21,
          color: theme.foreground,
          marginTop: 22,
          marginBottom: 6,
        },
        h3: {
          fontFamily: 'GeistSemibold',
          fontSize: 18,
          color: theme.foreground,
          marginTop: 22,
          marginBottom: 6,
        },
        strong: { color: theme.foreground },
        taskList: {
          checkedColor: theme.foreground,
          borderColor: theme.border,
          checkmarkColor: theme.surface,
          checkedTextColor: theme.muted,
          checkedStrikethrough: true,
        },
        list: { color: theme.foreground, fontSize: 17, lineHeight: 26.5 },
        link: { color: theme.foreground },
      }}
    />
  )
}
