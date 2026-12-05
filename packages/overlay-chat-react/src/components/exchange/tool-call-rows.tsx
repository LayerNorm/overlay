import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from '@overlay/ui/ai'
import type { ToolGroupItem, ToolVisualBlock } from '@overlay/chat-core'
import {
TOOL_AWAITING_APPROVAL_STATE,
describeToolCall,
isOverlayGatedToolOutput,
isToolRunning,
toolNotRunNote
} from '@overlay/chat-core'
import { useState } from 'react'
import { getDescriptiveToolLabel } from '../../lib/tool-labels'

import { ReasoningBlock } from './reasoning-block'
import { ToolCallDescriptionLine } from './tool-call-description-line'
import { TraceMark } from './tool-rail'
import { RunningAgentToolTitle, WorkingOrb, orbForTool, runningToolHasAgentTitle } from './working-orb'

export function ToolCallRowWithReasoning({
  block,
  variant = 'default',
}: {
  block: ToolVisualBlock
  variant?: 'default' | 'nested'
  connectTop?: boolean
  connectBottom?: boolean
}) {
  const err = block.state === 'input-error' || block.state === 'output-error'
  const running = isToolRunning(block.state)
  // A call that hasn't run keeps its action's plain words, with the reason after them.
  const note = toolNotRunNote(block.state)
  const phase = err ? 'error' : running || note ? 'running' : 'complete'
  const description = describeToolCall(block.name, block.toolInput, block.toolOutput, phase)

  return (
    <div className="w-full max-w-[min(100%,36rem)]">
      <TraceLine
        status={running ? 'running' : err ? 'error' : undefined}
        className={`${variant === 'nested' ? 'py-0.5' : 'py-1'} text-[13px] leading-5`}
      >
        {running ? <WorkingOrb kind={orbForTool(block.name)} small /> : null}
        {running && runningToolHasAgentTitle(block) ? (
          <TraceTitle className="min-w-0 truncate"><RunningAgentToolTitle block={block} /></TraceTitle>
        ) : description ? (
          <TraceTitle className="min-w-0 truncate" title={description.title}>
            <ToolCallDescriptionLine description={description} />
          </TraceTitle>
        ) : (
          <TraceTitle className="whitespace-normal">{getDescriptiveToolLabel(block.name, block.toolInput, phase)}</TraceTitle>
        )}
        {note ? <span className="shrink-0">· {note}</span> : null}
      </TraceLine>
    </div>
  )
}

const upgradeLink = (
  // Internal nav without Link — this package has no next/ dependency.
  // react-doctor-disable-next-line react-doctor/nextjs-no-a-element
  <a
    href='/pricing'
    className='whitespace-nowrap font-medium text-(--foreground) underline underline-offset-2 hover:opacity-80'
  >
    Upgrade
  </a>
)

export function GatedPaidFeatureCallout({
  block,
}: {
  block: ToolVisualBlock
  connectTop?: boolean
  connectBottom?: boolean
}) {
  const out = block.toolOutput as { message?: unknown }
  const line =
    typeof out.message === 'string' && out.message.trim() ? out.message.trim() : 'This requires a paid plan.'
  return (
    <div className="w-full pr-1 py-0.5">
      <div className="flex w-full max-w-full items-center justify-start gap-[0.4em] text-[11px]">
        <TraceMark />
        <p className="w-fit max-w-[min(100%,22rem)] rounded-lg bg-(--surface-subtle) px-2.5 py-1.5 text-[11px] leading-relaxed text-(--muted)">
          {line} {upgradeLink}
        </p>
      </div>
    </div>
  )
}

export function SingleToolCallRow({
  block,
}: {
  block: ToolVisualBlock
  connectTop?: boolean
  connectBottom?: boolean
}) {
  return (
    <div className="w-full pr-1 py-0.5">
      <ToolCallRowWithReasoning block={block} />
    </div>
  )
}

export function ToolCallsCollapsedGroup({
  items,
}: {
  items: ToolGroupItem[]
  connectTop?: boolean
  connectBottom?: boolean
}) {
  const [open, setOpen] = useState(false)
  const tools = items.filter((it): it is ToolVisualBlock => it.kind === 'tool')
  // Terminal details and their action share a call key; count the action once.
  const keysOf = (blocks: ToolVisualBlock[]) => new Set(blocks.map(tool => tool.key))
  const n = keysOf(tools).size
  const running = keysOf(tools.filter(tool => isToolRunning(tool.state))).size
  const waiting = keysOf(tools.filter(tool => tool.state === TOOL_AWAITING_APPROVAL_STATE)).size
  const notRun = n - keysOf(tools.filter(tool => tool.state !== 'output-denied')).size
  const anyRunning =
    running > 0 ||
    items.some((it) => it.kind === 'reasoning' && it.state !== 'done')
  const runningTool = tools.find((tool) => isToolRunning(tool.state))
  const anyErr = tools.some(
    (t) => t.state === 'input-error' || t.state === 'output-error',
  )
  const count = (noun: string) => n === 1 ? `1 tool ${noun}` : `${n} tools ${noun}`
  const summary =
    running > 0
      ? running < n ? `${n} tools · ${running} running`
        : count('in progress')
      : waiting > 0
        ? waiting < n ? `${n} tools · ${waiting} waiting for approval` : count('waiting for approval')
        : n === 0 && anyRunning ? 'Working'
          : notRun === 0 ? count('called')
            : notRun < n ? `${n} tools · ${notRun} not run` : count('not run')

  return (
    <Trace className="pr-1 py-0.5">
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger className="py-1 text-[13px] leading-5">
          <TraceLine status={anyErr ? 'error' : anyRunning ? 'running' : undefined}>
            {anyRunning && !anyErr ? <WorkingOrb kind={runningTool ? orbForTool(runningTool.name) : 'thinking'} small /> : null}
            <TraceTitle>{summary}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="ml-0 pl-0">
          <Trace className="gap-1">
            {items.map((it) => {
              if (it.kind === 'reasoning') {
                return (
                  <ReasoningBlock
                    key={`r-${it.key}`}
                    text={it.text}
                    streaming={it.state === 'streaming'}
                  />
                )
              }
              return isOverlayGatedToolOutput(it.toolOutput) ? (
                <GatedPaidFeatureCallout key={`${it.name}:${it.key}`} block={it} />
              ) : (
                <ToolCallRowWithReasoning key={`${it.name}:${it.key}`} block={it} variant="nested" />
              )
            })}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
