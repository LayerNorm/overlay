import React from 'react'
import { Capsule, HStack, Spacer } from '@expo/ui/swift-ui'
import { Section } from './AppForm'
import { accessibilityLabel, foregroundStyle, frame } from '@expo/ui/swift-ui/modifiers'

const WIDTHS = [190, 140, 220, 160, 200, 120]

/** One placeholder row, for a section that is otherwise loaded. */
export function FormSkeletonRow({ width = 180, label = false }: { width?: number; label?: boolean }) {
  return (
    <HStack spacing={12} modifiers={label ? [accessibilityLabel('Loading')] : undefined}>
      <Capsule
        cornerStyle="continuous"
        modifiers={[frame({ width, height: 12 }), foregroundStyle({ type: 'hierarchical', style: 'quaternary' })]}
      />
      <Spacer />
    </HStack>
  )
}

/**
 * Placeholder rows for a native SwiftUI form while its data loads, shaped like
 * the list rows that replace it. Static, so it needs no Reduce Motion handling.
 */
export function FormSkeletonSection({ rows = 4, title }: { rows?: number; title?: string }) {
  return (
    <Section title={title}>
      {Array.from({ length: rows }, (_, index) => (
        <FormSkeletonRow key={index} width={WIDTHS[index % WIDTHS.length]} label={index === 0} />
      ))}
    </Section>
  )
}
