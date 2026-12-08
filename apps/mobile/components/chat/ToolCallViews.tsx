import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { ChevronDown, ChevronRight } from 'lucide-react-native'
import {
  TOOL_UI_DONE_STATES,
  describeToolCall,
  getDescriptiveToolLabel,
  toolCallDescriptionText,
  type ToolGroupItem,
  type ToolVisualBlock,
} from '@overlay/chat-core'
import type { Theme } from '../../constants/theme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'
import { WorkMarkdown } from '../work/WorkMarkdown'

/**
 * One tool call, as the web app shows it: a quiet line saying what the call did
 * ("Searched memory for “launch”", "Read auth.ts", "Ran `npm test`"), with the
 * file or command in the foreground. No raw tool names or JSON.
 */
export function ToolCallLine({ block, theme }: { block: ToolVisualBlock; theme: Theme }) {
  const failed = block.state === 'input-error' || block.state === 'output-error'
  const phase =
    block.state === 'output-denied'
      ? 'denied'
      : failed
        ? 'error'
        : TOOL_UI_DONE_STATES.has(block.state)
          ? 'complete'
          : 'running'
  const description = describeToolCall(block.name, block.toolInput, block.toolOutput, phase)
  const label = description ? toolCallDescriptionText(description) : getDescriptiveToolLabel(block.name, block.toolInput, phase)
  const color = failed ? theme.chatAlertErrorText : theme.muted
  return (
    <View accessible accessibilityLabel={label} style={{ paddingVertical: 4, flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
      {description ? (
        <T numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, color }}>
          {description.verb}
          {description.target ? (
            <T style={{ color: theme.foreground }}>
              {` ${description.target}`}
              {description.range ? <T style={{ color: theme.muted }}>{description.range}</T> : null}
            </T>
          ) : null}
          {description.detail ? ` ${description.detail}` : ''}
          {description.code ? (
            <T style={{ color: theme.foreground, fontFamily: 'Menlo', fontSize: 13 }}>{` ${description.code}`}</T>
          ) : null}
          {description.added !== undefined ? ` +${description.added}` : ''}
          {description.removed !== undefined ? ` −${description.removed}` : ''}
        </T>
      ) : (
        <T numberOfLines={2} style={{ flexShrink: 1, fontSize: 14, color }}>
          {label}
        </T>
      )}
    </View>
  )
}

/**
 * The web's summary for a run of tool calls: "3 tools called", "2 tools · 1
 * running", "1 tool in progress". Terminal details share a call key with
 * their action, so each call counts once.
 */
export function toolGroupSummary(items: readonly ToolGroupItem[]): { text: string; running: boolean; failed: boolean } {
  const tools = items.filter((item): item is ToolVisualBlock => item.kind === 'tool')
  const n = new Set(tools.map((tool) => tool.key)).size
  const running = new Set(tools.filter((tool) => !TOOL_UI_DONE_STATES.has(tool.state)).map((tool) => tool.key)).size
  const anyRunning = running > 0 || items.some((item) => item.kind === 'reasoning' && item.state !== 'done')
  const failed = tools.some(
    (tool) => tool.state === 'input-error' || tool.state === 'output-error' || tool.state === 'output-denied',
  )
  const text =
    running > 0
      ? running < n
        ? `${n} tools · ${running} running`
        : n === 1
          ? '1 tool in progress'
          : `${n} tools in progress`
      : n === 0 && anyRunning
        ? 'Working'
        : n === 1
          ? '1 tool called'
          : `${n} tools called`
  return { text, running: anyRunning, failed }
}

/** A tappable line with a chevron that shows its content when opened. */
export function Disclosure({
  title,
  color,
  theme,
  children,
}: {
  title: string
  color?: string
  theme: Theme
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const tint = color ?? (theme.muted as string)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={() => {
          hapticSelect()
          setOpen(!open)
        }}
        hitSlop={6}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, alignSelf: 'flex-start' }}
      >
        <T style={{ color: tint, fontSize: 14 }}>{title}</T>
        {open ? <ChevronDown size={14} color={tint} /> : <ChevronRight size={14} color={tint} />}
      </Pressable>
      {open ? (
        <View style={{ paddingLeft: 10, marginLeft: 2, borderLeftWidth: 1, borderLeftColor: theme.border }}>{children}</View>
      ) : null}
    </View>
  )
}

/**
 * A run of tool calls as the web transcript shows it: a lone call stays one
 * line; several fold behind one "N tools called" dropdown that lists each call
 * (and any reasoning between them) in order.
 */
export function ToolCallGroup({ items, theme }: { items: ToolGroupItem[]; theme: Theme }) {
  if (items.length === 1 && items[0]!.kind === 'tool') return <ToolCallLine block={items[0]} theme={theme} />
  const summary = toolGroupSummary(items)
  return (
    <Disclosure title={summary.text} color={summary.failed ? (theme.chatAlertErrorText as string) : undefined} theme={theme}>
      {items.map((item, index) =>
        item.kind === 'reasoning' ? (
          <Disclosure key={`r-${item.key}-${index}`} title="Reasoning" theme={theme}>
            <WorkMarkdown text={item.text} theme={theme} />
          </Disclosure>
        ) : (
          <ToolCallLine key={`${item.name}:${item.key}:${index}`} block={item} theme={theme} />
        ),
      )}
    </Disclosure>
  )
}
