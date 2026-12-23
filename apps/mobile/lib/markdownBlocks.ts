import { StyleSheet } from 'react-native'
import type { Theme } from '../constants/theme'

/** TeX commands, display math, or `$x$` that doesn't start like a price. */
const TEX = /\$\$|\\[a-zA-Z]{2,}|\\[([]|\$[^\s\d$][^$\n]*\$(?!\d)/
const MATH_ON = { latexMath: true }
const MATH_OFF = { latexMath: false }

/**
 * What every Markdown view is given: GitHub's flavor, without which a table is run-on text, and math only where
 * there is TeX, so "$5 and $10" stays two prices.
 */
export function markdownSource(text: string) {
  if (!TEX.test(text)) return { markdown: text, flavor: 'github' as const, md4cFlags: MATH_OFF }
  const markdown = text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, math: string) => '$$' + math.trim() + '$$')
    .replace(/\\\((.+?)\\\)/g, (_, math: string) => '$' + math.trim() + '$')
  return { markdown, flavor: 'github' as const, md4cFlags: MATH_ON }
}

/** Tables, code, quotes and rules in Markdown. The renderer's own colors are for light pages only, so every surface sets these. */
export function markdownBlockStyles(theme: Theme) {
  return {
    table: {
      fontFamily: 'Geist',
      fontSize: 15,
      color: theme.foreground as string,
      borderColor: theme.border as string,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: 6,
      marginTop: 4,
      marginBottom: 16,
      headerFontFamily: 'GeistMedium',
      headerBackgroundColor: theme.surfaceSubtle as string,
      headerTextColor: theme.foreground as string,
      rowEvenBackgroundColor: theme.background as string,
      rowOddBackgroundColor: theme.background as string,
      cellPaddingHorizontal: 14,
      cellPaddingVertical: 10,
    },
    code: {
      fontFamily: 'Menlo',
      fontSize: 14.5,
      color: theme.foreground as string,
      backgroundColor: theme.surfaceSubtle as string,
      borderColor: theme.surfaceSubtle as string,
    },
    codeBlock: {
      fontFamily: 'Menlo',
      fontSize: 13.5,
      lineHeight: 20,
      color: theme.foreground as string,
      backgroundColor: theme.surfaceSubtle as string,
      borderColor: theme.border as string,
      borderWidth: 0.5,
      borderRadius: 14,
      padding: 14,
      marginTop: 4,
      marginBottom: 12,
    },
    blockquote: {
      fontFamily: 'Geist',
      fontSize: 16,
      lineHeight: 24,
      color: theme.muted as string,
      backgroundColor: 'transparent',
      borderColor: theme.border as string,
      borderWidth: 3,
      gapWidth: 12,
      marginBottom: 12,
    },
    math: { color: theme.foreground as string, backgroundColor: 'transparent' },
    inlineMath: { color: theme.foreground as string },
    taskList: {
      checkedColor: theme.foreground as string,
      borderColor: theme.muted as string,
      checkmarkColor: theme.background as string,
      checkedTextColor: theme.muted as string,
    },
    thematicBreak: { color: theme.border as string, height: 1, marginTop: 12, marginBottom: 12 },
  }
}
