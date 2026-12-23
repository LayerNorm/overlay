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
TOOL_UI_DONE_STATES,
describeToolCall,
isOverlayGatedToolOutput,
summarizeToolGroup,
} from '@overlay/chat-core'
import { useState } from 'react'
import { getDescriptiveToolLabel } from '../../lib/tool-labels'

import { ReasoningBlock } from './reasoning-block'
import { ToolCallDescriptionLine } from './tool-call-description-line'
import { MemoryToolBlock } from './memory-tool-block'
import { StepLabel, StepMark } from './step-line'
import { WebSearchToolBlock } from './web-search-tool-block'
import { RunningAgentToolTitle, orbForTool, runningToolHasAgentTitle } from './working-orb'

export function ToolCallRowWithReasoning({
  block,
}: {
  block: ToolVisualBlock
}) {
  const toolDone = TOOL_UI_DONE_STATES.has(block.state)
  const err = block.state === 'input-error' || block.state === 'output-error' || block.state === 'output-denied'
  const running = !toolDone && !err
  const phase = block.state === 'output-denied'
    ? 'denied'
    : block.state === 'output-error' || block.state === 'input-error'
      ? 'error'
      : toolDone
        ? 'complete'
        : 'running'
  const description = describeToolCall(block.name, block.toolInput, block.toolOutput, phase)

  return (
    <TraceLine status={running ? 'running' : err ? 'error' : undefined} className="step-line">
      <StepMark running={running} error={err} kind={orbForTool(block.name)} />
      <StepLabel id={phase} running={running} title={description?.title}>
        {running && runningToolHasAgentTitle(block)
          ? <RunningAgentToolTitle block={block} />
          : description
            ? <ToolCallDescriptionLine description={description} />
            : getDescriptiveToolLabel(block.name, block.toolInput, phase)}
      </StepLabel>
    </TraceLine>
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
}) {
  const out = block.toolOutput as { message?: unknown }
  const line =
    typeof out.message === 'string' && out.message.trim() ? out.message.trim() : 'This requires a paid plan.'
  return (
    <div className="w-full pr-1 py-0.5">
      <div className="flex w-full max-w-full items-center justify-start gap-[0.4em] text-[11px]">
        <p className="w-fit max-w-[min(100%,22rem)] rounded-lg bg-(--surface-subtle) px-2.5 py-1.5 text-[11px] leading-relaxed text-(--muted)">
          {line} {upgradeLink}
        </p>
      </div>
    </div>
  )
}

export function ToolCallsCollapsedGroup({
  items,
}: {
  items: ToolGroupItem[]
}) {
  const [open, setOpen] = useState(false)
  const { label: summary, running: anyRunning, runningTool } = summarizeToolGroup(items)

  return (
    <Trace className="pr-1 py-0.5">
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger className="step-line">
          {/* A failed call is red on its own row only; the group's label stays neutral. */}
          <TraceLine status={anyRunning ? 'running' : undefined}>
            <StepMark running={anyRunning} kind={runningTool ? orbForTool(runningTool.name) : 'thinking'} />
            <TraceTitle>{summary}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="ml-0 pl-0">
          <Trace className="gap-0">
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
                <ToolCallRowWithReasoning key={`${it.name}:${it.key}`} block={it} />
              )
            })}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

const WEB_SEARCH_TOOL_NAMES = new Set(['perplexity_search', 'parallel_search', 'web_search', 'deep_search', 'web_fetch'])
const MEMORY_TOOL_NAMES = new Set(['save_memory', 'save_memory_batch', 'update_memory'])

/** Past this many steps in a row, the earlier ones fold into one line and only the latest stay in view. */
const MAX_STEPS = 6
const LATEST_STEPS = 5

function ToolStep({ block, enter }: { block: ToolVisualBlock; enter: boolean }) {
  const [entering] = useState(enter)
  return (
    <div className={entering ? 'step-enter' : undefined}>
      {isOverlayGatedToolOutput(block.toolOutput) ? <GatedPaidFeatureCallout block={block} />
        : WEB_SEARCH_TOOL_NAMES.has(block.name) ? <WebSearchToolBlock block={block} />
          : MEMORY_TOOL_NAMES.has(block.name) ? <MemoryToolBlock block={block} />
            : <ToolCallRowWithReasoning block={block} />}
    </div>
  )
}

/** Tool calls (and the thinking between them) as one line each. */
export function ToolSteps({ items, isStreaming, animateNew }: {
  items: ToolGroupItem[]
  isStreaming: boolean
  /** The reply is arriving on screen, so a step that starts now makes its own room. */
  animateNew: boolean
}) {
  const earlier = items.length > MAX_STEPS ? items.slice(0, -LATEST_STEPS) : []
  const running = items.filter((item) => item.kind === 'tool' && !TOOL_UI_DONE_STATES.has(item.state)).length
  return (
    <div className="flex min-w-0 flex-col">
      {earlier.length ? <ToolCallsCollapsedGroup items={earlier} /> : null}
      {items.slice(earlier.length).map((item) => item.kind === 'reasoning' ? (
        <ReasoningBlock key={`r-${item.key}`} text={item.text} streaming={isStreaming && item.state === 'streaming'} />
      ) : (
        // The only running step takes the working line's place, which is as tall, so it does not grow.
        <ToolStep key={`${item.name}:${item.key}`} block={item}
          enter={animateNew && (running > 1 || TOOL_UI_DONE_STATES.has(item.state))} />
      ))}
    </div>
  )
}
