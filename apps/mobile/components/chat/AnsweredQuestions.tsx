import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SKIPPED_ANSWER, type AnsweredQuestion } from '@overlay/chat-core'

/** What the agent asked and what the person answered, as messages between them. Web: AnsweredQuestions.tsx. */
export function AnsweredQuestions({ items, theme, mine }: {
  items: readonly AnsweredQuestion[]
  theme: { text: string; textSecondary: string; surfaceSubtle: string }
  /** Your bubble's colors in this chat, for the answers. */
  mine?: { background: string; text: string }
}) {
  const bubble = [styles.bubble, { backgroundColor: theme.surfaceSubtle }]
  return (
    <View style={styles.list}>
      {items.map(({ prompt, answer }, index) => (
        <View key={index} style={styles.pair}>
          <View style={[bubble, styles.asked]}><Text selectable style={[styles.text, { color: theme.text }]}>{prompt}</Text></View>
          <View style={[bubble, styles.answered, mine && { backgroundColor: mine.background }]}>
            {answer === SKIPPED_ANSWER
              ? <Text style={[styles.text, { color: mine?.text ?? theme.textSecondary, opacity: mine ? 0.75 : 1 }]}>Skipped</Text>
              : <Text selectable style={[styles.text, { color: mine?.text ?? theme.text }]}>{answer}</Text>}
          </View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { gap: 12, marginVertical: 8 },
  pair: { gap: 8 },
  bubble: { maxWidth: '86%', borderRadius: 22, paddingHorizontal: 15, paddingVertical: 10 },
  asked: { alignSelf: 'flex-start' },
  answered: { alignSelf: 'flex-end' },
  text: { fontSize: 16, lineHeight: 22 },
})
