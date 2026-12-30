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
countedStepLabel,
describeToolCall,
isCountedStep,
isOverlayGatedToolOutput,
summarizeToolGroup,
} from '@overlay/chat-core'
import { useState } from 'react'
import { getDescriptiveToolLabel } from '../../lib/tool-labels'

import { unstyledButton } from '@overlay/ui/control-reset'
import { Button } from '@overlay/ui/primitives'
import { cn } from '@overlay/ui'
import { ChevronRight } from 'lucide-react'
import { Fold } from './fold'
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

const isRunning = (block: ToolVisualBlock) => !TOOL_UI_DONE_STATES.has(block.state)
const hasFailed = (block: ToolVisualBlock) => block.state === 'input-error' || block.state === 'output-error' || block.state === 'output-denied'
const canCount = (item: ToolGroupItem): boolean =>
  item.kind === 'tool' && isCountedStep(item.name) && !hasFailed(item) && !isOverlayGatedToolOutput(item.toolOutput)

/** The same step taken several times in a row is one line: "Opened 3 notes". */
function stepRows(items: readonly ToolGroupItem[]): ToolGroupItem[][] {
  const rows: ToolGroupItem[][] = []
  for (const item of items) {
    const row = rows.at(-1)
    const first = row?.[0]
    if (row && first?.kind === 'tool' && item.kind === 'tool' && first.name === item.name && canCount(first) && canCount(item)) row.push(item)
    else rows.push([item])
  }
  return rows
}

/** One or more of the same step. The line stays the same element as more join it, so only its words change. */
function CountedStep({ blocks }: { blocks: ToolVisualBlock[] }) {
  const [open, setOpen] = useState(false)
  const first = blocks[0]!
  const running = blocks.some(isRunning)
  const label = blocks.length > 1
    ? countedStepLabel(first.name, blocks.length, running)
    : getDescriptiveToolLabel(first.name, first.toolInput, running ? 'running' : 'complete')
  return (
    <>
      <div className="relative w-fit max-w-full">
        <TraceLine status={running ? 'running' : undefined} className="step-line">
          <StepMark running={running} kind={orbForTool(first.name)} />
          <StepLabel id={label} running={running}>{label}</StepLabel>
          {blocks.length > 1
            ? <ChevronRight size={14} aria-hidden className={cn('shrink-0 text-(--muted-light) transition-transform duration-200', open && 'rotate-90')} />
            : null}
        </TraceLine>
        {blocks.length > 1 ? (
          <Button variant="ghost" aria-expanded={open} aria-label={`${label}, ${open ? 'hide' : 'show'} each one`}
            className={unstyledButton('absolute inset-0 h-full w-full rounded-lg bg-transparent p-0 hover:bg-transparent')}
            onClick={() => setOpen((value) => !value)} />
        ) : null}
      </div>
      <Fold open={open && blocks.length > 1}>
        <div className="pl-[22px]">
          {blocks.map((block, index) => <ToolCallRowWithReasoning key={`${block.key}:${index}`} block={block} />)}
        </div>
      </Fold>
    </>
  )
}

function ToolStep({ row, enter, animateNew }: { row: ToolVisualBlock[]; enter: boolean; animateNew: boolean }) {
  // The only running step takes the working line's place, which is as tall, so it does not grow.
  const [entrance] = useState(enter ? 'step-enter' : animateNew ? 'step-take' : undefined)
  const block = row[0]!
  return (
    <div className={entrance}>
      {canCount(block) ? <CountedStep blocks={row} />
        : isOverlayGatedToolOutput(block.toolOutput) ? <GatedPaidFeatureCallout block={block} />
        : WEB_SEARCH_TOOL_NAMES.has(block.name) ? <WebSearchToolBlock block={block} />
          : MEMORY_TOOL_NAMES.has(block.name) ? <MemoryToolBlock block={block} />
            : <ToolCallRowWithReasoning block={block} />}
    </div>
  )
}

/** The one line a finished batch folds into: "6 tools called", which opens it. */
function BatchLine({ label, open, enter, onToggle }: { label: string; open: boolean; enter: boolean; onToggle: () => void }) {
  const [entrance] = useState(enter ? 'step-enter' : undefined)
  return (
    <div className={entrance}>
      <Button variant="ghost" aria-expanded={open} onClick={onToggle}
        className={unstyledButton('flex min-h-7 w-fit max-w-full min-w-0 items-center gap-1 rounded-lg bg-transparent p-0 text-[13px] font-normal leading-5 text-(--muted) transition-colors hover:bg-transparent hover:text-(--foreground)')}>
        <span className="truncate">{label}</span>
        <ChevronRight size={16} aria-hidden className={cn('shrink-0 transition-transform duration-200', open && 'rotate-90')} />
      </Button>
    </div>
  )
}

/**
 * Tool calls (and the thinking between them) as one line each. Once the batch is `finished`, two or more calls fold into
 * one line; a single call keeps its own.
 */
export function ToolSteps({ items, isStreaming, animateNew, finished = false }: {
  items: ToolGroupItem[]
  isStreaming: boolean
  /** The reply is arriving on screen, so a step that starts now makes its own room. */
  animateNew: boolean
  /** The agent has moved on from these calls. */
  finished?: boolean
}) {
  const [open, setOpen] = useState(false)
  const summary = summarizeToolGroup(items)
  const calls = new Set(items.filter((item) => item.kind === 'tool').map((item) => item.key)).size
  // A request to upgrade is for the person to act on, so it stays in view.
  const folds = finished && calls > 1 && !summary.runningTool
    && !items.some((item) => item.kind === 'tool' && isOverlayGatedToolOutput(item.toolOutput))
  const rows = stepRows(items)
  const earlier = !(folds && open) && rows.length > MAX_STEPS ? rows.slice(0, -LATEST_STEPS) : []
  const running = rows.filter((row) => row.some((item) => item.kind === 'tool' && isRunning(item))).length
  return (
    <div className="flex min-w-0 flex-col">
      {folds ? <BatchLine label={summary.label} open={open} enter={animateNew} onToggle={() => setOpen((value) => !value)} /> : null}
      <Fold open={!folds || open}>
        <div className="flex min-w-0 flex-col">
          {earlier.length ? <ToolCallsCollapsedGroup items={earlier.flat()} /> : null}
          {rows.slice(earlier.length).map((row) => {
            const item = row[0]!
            return item.kind === 'reasoning' ? (
              <ReasoningBlock key={`r-${item.key}`} text={item.text} streaming={isStreaming && item.state === 'streaming'} />
            ) : (
              <ToolStep key={`${item.name}:${item.key}`} row={row as ToolVisualBlock[]} animateNew={animateNew}
                enter={animateNew && (running > 1 || !isRunning(item))} />
            )
          })}
        </div>
      </Fold>
    </div>
  )
}
