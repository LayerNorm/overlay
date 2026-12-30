import { Button } from '@overlay/ui/primitives'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AssistantVisualBlock, DraftModalState } from '@overlay/chat-core'
import {
  buildAssistantVisualSegments,
  summarizeTurnDiff,
  collectWebSourcesFromBlocks,
  planAssistantWorkCollapse,
} from '@overlay/chat-core'
import type { GeneratedUiData } from '@overlay/chat-core/generated-ui'
import { useReplyPace } from '../../lib/reply-pace'
import type { SourceCitationMap } from '../../lib/source-citations'
import { collectCreatedFileIds, collectToolResourceHrefs } from '../markdown/tool-resource-links'
import { ChatFileCardStrip } from '../files/ChatFileCards'
import type {
  AttachmentPreview,
  AttachmentPreviewOpenOptions,
} from '../AttachmentPreviewShell'
import { oneConnectCardPerApp } from '@overlay/chat-core/connect-cards'
import type { GeneratedUiConnectorActions } from '../GeneratedUiCard'
import { ReplyTimeContext, useMarkdownConnectorActions } from '../markdown/connector-actions-context'
import { Fold, isRunPlanSettled, RunPlan, WorkedForGroup, type RunPlanPhase, type RunPlanStep } from '../exchange'
import {
  AssistantSegmentItem,
  assistantSegmentKey,
  type AssistantSegmentRenderContext,
} from './AssistantSegmentItem'

/** A live reply whose text has grown this long is its answer, so the work before it folds away. */
const ANSWER_LENGTH = 240

type AutomationDraftModalState = Extract<DraftModalState, { kind: 'automation' }>

export interface AssistantVisualBlocksProps {
  hasEarlierTrace?: boolean
  onWorkExpandedChange?: (expanded: boolean) => void
  workDetails?: import('react').ReactNode
  /** Shown above the reply whether or not its work is open. */
  replyDetails?: import('react').ReactNode
  /** Ordered tools, text, reasoning, and file parts as they appear in the message. */
  blocks: AssistantVisualBlock[]
  /** Stable prefix for React keys — the exchange index in a transcript, the message id elsewhere. */
  blockKeyPrefix: string | number
  /** Remount key for markdown when the source message or model slot changes. */
  markdownKeyPrefix: string
  isStreaming: boolean
  isTextStreaming: boolean
  sourceCitations?: SourceCitationMap
  /** Hide the trailing caret while a separate loading row already signals progress. */
  suppressTypingIndicator?: boolean
  resolveFileHref?: AssistantSegmentRenderContext['resolveFileHref']
  mentions?: AssistantSegmentRenderContext['mentions']
  renderMentionAvatar?: AssistantSegmentRenderContext['renderMentionAvatar']
  /** Persisted turn duration when the host has one; the live-measured value otherwise. */
  workedDurationMs?: number | null
  /** Agent replies: the collapsed view is the final answer only (earlier text folds with the work). */
  foldWorkIntoSummary?: boolean
  /** Whether settled work may fold behind "Worked for"; false keeps every segment in place. */
  collapseWork?: boolean
  /** The steps the agent is working through, shown after the message body. */
  plan?: readonly RunPlanStep[]
  planPhase?: RunPlanPhase
  /**
   * Draws what the agent is doing between steps (`ExchangeLoadingState`), shown where its next step will be. It gets what
   * is on screen, which can be a moment behind `blocks`.
   */
  workingLine?: (onScreen: { blocks: readonly AssistantVisualBlock[]; writing: boolean; arriving: boolean }) => import('react').ReactNode
  /** Only where no `DraftCardProvider` draws the draft (the iPhone app). */
  onOpenDraft?: (state: DraftModalState) => void
  onCreateAutomationDraft?: (state: AutomationDraftModalState) => void | Promise<void>
  onOpenAttachmentPreview?: (
    preview: AttachmentPreview,
    options?: AttachmentPreviewOpenOptions,
  ) => void
  generatedUiConnectorActions?: GeneratedUiConnectorActions
  generatedUiReadOnly?: boolean
  /** When the reply was finished, so a connect card can say its link expired. */
  repliedAt?: number
  onGeneratedUiChange?: (partId: string, data: GeneratedUiData) => void
}

/** The app's shared connection state, unless the host gives its own or nobody may act on this reply. */
function useConnectorActions(given: GeneratedUiConnectorActions | undefined, readOnly: boolean | undefined) {
  const shared = useMarkdownConnectorActions()
  return given ?? (readOnly ? undefined : shared)
}

/**
 * Renders an assistant (or agent) message body: reasoning, tool calls, markdown
 * text, generated files, and generated UI. Shared by the single-model chat
 * transcript and multi-participant rooms so both surfaces read identically.
 *
 * Live turns show every segment in original order. Once a turn settles, or its answer
 * is clearly being written, all work — tool calls, reasoning, browser sessions — folds behind a single
 * expandable "Worked for N" row at the top so the reply reads as plain text; expanding the
 * row shows the plan and the raw timeline with every work segment back at its true
 * position. Deliverables (draft cards, gated callouts, generated files/UI) stay
 * inline in both modes.
 */
export function AssistantVisualBlocks({
  blocks: receivedBlocks,
  blockKeyPrefix,
  markdownKeyPrefix,
  isStreaming: isReceiving,
  isTextStreaming,
  sourceCitations,
  suppressTypingIndicator = false,
  resolveFileHref,
  mentions,
  renderMentionAvatar,
  workedDurationMs,
  foldWorkIntoSummary = false,
  collapseWork = true,
  plan,
  planPhase = 'ended',
  workingLine,
  onOpenDraft,
  onCreateAutomationDraft,
  onOpenAttachmentPreview,
  generatedUiConnectorActions: givenConnectorActions,
  generatedUiReadOnly,
  onGeneratedUiChange,
  repliedAt,
  hasEarlierTrace,
  onWorkExpandedChange,
  workDetails,
  replyDetails,
}: AssistantVisualBlocksProps) {
  const pace = useReplyPace(receivedBlocks, isReceiving)
  const { waiting, writing, onWriting } = pace
  const blocks = useMemo(() => oneConnectCardPerApp(pace.blocks), [pace.blocks])
  const generatedUiConnectorActions = useConnectorActions(givenConnectorActions, generatedUiReadOnly)
  // The reply is live until everything in it has been shown.
  const isStreaming = isReceiving || pace.unfinished
  const segments = useMemo(() => buildAssistantVisualSegments(blocks), [blocks])
  const webSources = useMemo(() => collectWebSourcesFromBlocks(blocks), [blocks])
  const toolResourceHrefs = useMemo(() => collectToolResourceHrefs(blocks), [blocks])
  const createdFileIds = useMemo(() => collectCreatedFileIds(blocks), [blocks])
  const diff = useMemo(() => summarizeTurnDiff(blocks), [blocks])
  const lastTextBlockIndex = useMemo(() => {
    let idx = -1
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i]!.kind === 'text') idx = i
    }
    return idx
  }, [blocks])

  // Turn duration: the persisted createdAt→updatedAt span on the assistant row
  // wins when present; live turns still measure on the streaming→settled edge.
  const streamStartedAtRef = useRef<number | null>(null)
  const [measuredWorkMs, setMeasuredWorkMs] = useState<number | null>(null)
  useEffect(() => {
    if (isStreaming) {
      if (streamStartedAtRef.current == null) streamStartedAtRef.current = Date.now()
      return
    }
    if (streamStartedAtRef.current != null && measuredWorkMs == null) {
      setMeasuredWorkMs(Math.max(0, Date.now() - streamStartedAtRef.current))
    }
  }, [isStreaming, measuredWorkMs])
  const workedMs = workedDurationMs ?? measuredWorkMs

  // While live, only what comes before the answer folds. It stays folded if the agent then goes back to work.
  const [answerIndex, setAnswerIndex] = useState(0)
  const lastSegment = segments.at(-1)
  const answering = isStreaming && foldWorkIntoSummary && (!plan?.length || plan.every((step) => step.status === 'done' || step.status === 'skipped'))
    && lastSegment?.kind === 'text' && lastSegment.block.text.length >= ANSWER_LENGTH
  if (answering && answerIndex !== segments.length - 1) setAnswerIndex(segments.length - 1)
  const collapsePlan = useMemo(() => {
    const settled = !isStreaming && collapseWork && planPhase === 'ended'
    if (!settled && !(isStreaming && answerIndex)) return { collapsedIndexes: [] as number[], collapsedToolCallCount: 0 }
    if (settled) return planAssistantWorkCollapse(segments, { foldTextBeforeLastWork: foldWorkIntoSummary })
    const before = planAssistantWorkCollapse([...segments.slice(0, answerIndex), segments[answerIndex]!].filter(Boolean), { foldTextBeforeLastWork: true })
    return { ...before, collapsedIndexes: before.collapsedIndexes.filter((index) => index < answerIndex) }
  }, [segments, isStreaming, collapseWork, planPhase, foldWorkIntoSummary, answerIndex])
  const collapsedSet = useMemo(
    () => new Set(collapsePlan.collapsedIndexes),
    [collapsePlan],
  )
  const [workExpanded, setWorkExpanded] = useState(false)
  useEffect(() => { onWorkExpandedChange?.(workExpanded) }, [workExpanded, onWorkExpandedChange])
  // Steps grow in only while the reply is arriving on screen, not when a live thread is opened.
  const [wasLive] = useState(isStreaming)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 0)
    return () => clearTimeout(timer)
  }, [])
  const animateNew = pace.arriving && shown
  const planSettled = Boolean(plan && isRunPlanSettled(plan, planPhase))

  const segmentCtx = useMemo<AssistantSegmentRenderContext>(() => ({
    keyPrefix: blockKeyPrefix,
    markdownKeyPrefix,
    blockCount: blocks.length,
    lastTextBlockIndex,
    isStreaming,
    isTextStreaming,
    animateNew,
    closing: waiting,
    onWriting,
    sourceCitations,
    webSources,
    suppressTypingIndicator,
    resolveFileHref,
    mentions,
    renderMentionAvatar,
    toolResourceHrefs,
    onOpenDraft,
    onCreateAutomationDraft,
    onOpenAttachmentPreview,
    generatedUiConnectorActions,
    generatedUiReadOnly,
    onGeneratedUiChange,
  }), [
    blockKeyPrefix, markdownKeyPrefix, blocks.length, lastTextBlockIndex,
    isStreaming, isTextStreaming, animateNew, waiting, onWriting, sourceCitations, webSources,
    suppressTypingIndicator, resolveFileHref, mentions, renderMentionAvatar, toolResourceHrefs, onOpenDraft, onCreateAutomationDraft,
    onOpenAttachmentPreview, generatedUiConnectorActions, generatedUiReadOnly, onGeneratedUiChange,
  ])

  return (
    <>
      {(collapsePlan.collapsedIndexes.length > 0 || planSettled) ? (
        <WorkedForGroup
          durationMs={workedMs}
          toolCallCount={collapsePlan.collapsedToolCallCount}
          expanded={workExpanded}
          onToggle={() => setWorkExpanded((v) => !v)}
          diff={diff}
          enter={wasLive}
        />
      ) : hasEarlierTrace ? (
        <Button variant="ghost" size="sm" aria-expanded={workExpanded}
          className="h-auto self-start px-0 py-1 text-xs font-normal text-(--muted)"
          onClick={() => setWorkExpanded(value => !value)}>
          {workExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          {workExpanded ? 'Hide earlier trace' : 'Show earlier trace'}
        </Button>
      ) : null}
      {plan?.length ? <Fold open={planSettled && workExpanded}><RunPlan steps={plan} phase={planPhase} /></Fold> : null}
      {workExpanded ? workDetails : null}
      {replyDetails}
      {segments.map((seg, segIdx) => {
        return (
          <Fold key={assistantSegmentKey(blockKeyPrefix, seg, isStreaming)} open={workExpanded || !collapsedSet.has(segIdx)}
            enter={animateNew && seg.kind !== 'tools' && seg.kind !== 'reasoning'}>
            <ReplyTimeContext.Provider value={repliedAt}><AssistantSegmentItem seg={seg} ctx={segmentCtx} followed={segIdx < segments.length - 1} /></ReplyTimeContext.Provider>
          </Fold>
        )
      })}
      {!isReceiving && animateNew && blocks.at(-1)?.kind === 'text'
        ? <div className="working-line-leave" aria-hidden />
        : workingLine?.({ blocks, writing, arriving: animateNew })}
      {createdFileIds.length ? <ChatFileCardStrip fileIds={createdFileIds} /> : null}
      {plan?.length ? <Fold open={!planSettled}><RunPlan steps={plan} phase={planPhase} /></Fold> : null}
    </>
  )
}
