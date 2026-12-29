import { lazy, Suspense, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type {
  AssistantVisualSegment,
  DraftModalState,
  ToolVisualBlock,
} from '@overlay/chat-core'
import {
  getDraftFromToolBlock,
  isOverlayGatedToolOutput,
} from '@overlay/chat-core'
import type { GeneratedUiData } from '@overlay/chat-core/generated-ui'
import type { SourceCitationMap } from '../../lib/source-citations'
import type { WebSourceItem } from '../../lib/web-sources'
import { useGlideHeight } from '../../lib/glide-height'
import { MarkdownMessage } from '../MarkdownMessage'
import { AnsweredQuestions } from './AnsweredQuestions'
import { ChatImageThumb, ChatVideoCard } from '../files/ChatFileCards'
import { fileIdFromContentHref } from '../files/chat-files-context'
import { MarkdownConnectorActionsContext } from '../markdown/connector-actions-context'
import type {
  AttachmentPreview,
  AttachmentPreviewOpenOptions,
} from '../AttachmentPreviewShell'
import type { GeneratedUiConnectorActions } from '../GeneratedUiCard'
import {
  DraftSuggestionCard,
  Fold,
  GatedPaidFeatureCallout,
  ReasoningBlock,
  ToolSteps,
  useDraftCardRenderer,
} from '../exchange'

const GeneratedUiCard = lazy(() =>
  import('../GeneratedUiCard').then((mod) => ({ default: mod.GeneratedUiCard })),
)

type AutomationDraftModalState = Extract<DraftModalState, { kind: 'automation' }>

/** Everything a segment needs that does not vary per segment. */
export interface AssistantSegmentRenderContext {
  /** Stable prefix for React keys — exchange index in a transcript, message id elsewhere. */
  keyPrefix: string | number
  /** Remount key for markdown when the source message or model slot changes. */
  markdownKeyPrefix: string
  /** Total visual blocks in the message — reasoning activity checks the tail. */
  blockCount: number
  /** Block index of the final text block, or -1 when the message has none. */
  lastTextBlockIndex: number
  isStreaming: boolean
  isTextStreaming: boolean
  /** The reply is arriving on screen, so new steps may grow in. */
  animateNew: boolean
  /** More is waiting to follow the last text, so it finishes sooner. */
  closing?: boolean
  /** Told while the last text is being revealed. */
  onWriting?: (writing: boolean) => void
  sourceCitations?: SourceCitationMap
  webSources?: WebSourceItem[]
  suppressTypingIndicator?: boolean
  resolveFileHref?: ComponentProps<typeof MarkdownMessage>['resolveFileHref']
  /** Names in the text drawn as chips, as in a person's message. */
  mentions?: ComponentProps<typeof MarkdownMessage>['mentions']
  renderMentionAvatar?: ComponentProps<typeof MarkdownMessage>['renderMentionAvatar']
  toolResourceHrefs?: ComponentProps<typeof MarkdownMessage>['toolResourceHrefs']
  /** Only where no `DraftCardProvider` draws the draft (the iPhone app). */
  onOpenDraft?: (state: DraftModalState) => void
  onCreateAutomationDraft?: (state: AutomationDraftModalState) => void | Promise<void>
  onOpenAttachmentPreview?: (
    preview: AttachmentPreview,
    options?: AttachmentPreviewOpenOptions,
  ) => void
  generatedUiConnectorActions?: GeneratedUiConnectorActions
  generatedUiReadOnly?: boolean
  onGeneratedUiChange?: (partId: string, data: GeneratedUiData) => void
}

type SegmentItemProps<K extends AssistantVisualSegment['kind']> = {
  seg: Extract<AssistantVisualSegment, { kind: K }>
  ctx: AssistantSegmentRenderContext
}

/**
 * One visual segment of an assistant message. Single source for the
 * segment-switch so the transcript, room items, and the expanded "Worked"
 * group all render a given segment identically.
 */
export function AssistantSegmentItem({
  seg,
  ctx,
  followed = false,
}: {
  seg: AssistantVisualSegment
  ctx: AssistantSegmentRenderContext
  /** Something came after this segment, so a batch of tool calls is over. */
  followed?: boolean
}) {
  if (seg.kind === 'reasoning') {
    return (
      <ReasoningSegmentItem seg={seg} ctx={ctx} />
    )
  }
  if (seg.kind === 'tools') {
    return (
      <ToolsSegmentItem seg={seg} ctx={ctx} finished={followed || !ctx.isStreaming} />
    )
  }
  if (seg.kind === 'file') {
    return <FileSegmentItem seg={seg} ctx={ctx} />
  }
  if (seg.kind === 'question') return <AnsweredQuestions items={seg.block.items} />
  if (seg.kind === 'generated-ui') {
    return <GeneratedUiSegmentItem seg={seg} ctx={ctx} />
  }
  return <TextSegmentItem seg={seg} ctx={ctx} />
}

function ReasoningSegmentItem({ seg, ctx }: SegmentItemProps<'reasoning'>) {
  // Actively streaming = still emitting reasoning deltas (or message-level stream and
  // this part has not been explicitly marked `done`). Everything else collapses.
  const active =
    (ctx.isStreaming && seg.block.state === 'streaming') ||
    (ctx.isStreaming && seg.block.state !== 'done' && seg.originIndex === ctx.blockCount - 1)
  return (
    <ReasoningBlock
      text={seg.block.text}
      streaming={active}
    />
  )
}

function ToolsSegmentItem({ seg, ctx, finished }: SegmentItemProps<'tools'> & { finished: boolean }) {
  const only = seg.items.length === 1 ? seg.items[0]! : null
  const renderDraftCard = useDraftCardRenderer()
  const steps = <ToolSteps items={seg.items} isStreaming={ctx.isStreaming} animateNew={ctx.animateNew} finished={finished} />
  if (only?.kind !== 'tool') return steps
  // The card shows as soon as the draft is ready. The iPhone's own card waits for the reply to finish.
  const draft = ctx.isStreaming && !renderDraftCard ? null : getDraftFromToolBlock(only)
  if (!draft) return isOverlayGatedToolOutput(only.toolOutput) ? <GatedPaidFeatureCallout block={only} /> : steps
  if (renderDraftCard) {
    return (
      <ArrivingCard enter={ctx.animateNew}>
        {renderDraftCard({ toolKey: only.key, state: draft, output: only.toolOutput as Record<string, unknown> })}
      </ArrivingCard>
    )
  }
  const isAutomationDraft = draft.kind === 'automation'
  return (
    <DraftSuggestionCard
      title={draft.draft.name}
      description={draft.draft.description}
      badge={isAutomationDraft ? 'Automation Draft' : 'Skill Draft'}
      reason={draft.draft.reason}
      primaryLabel="Review draft"
      secondaryLabel={isAutomationDraft ? 'Create automation' : 'Save skill'}
      onPrimary={() => ctx.onOpenDraft?.(draft)}
      onSecondary={() => {
        if (draft.kind === 'automation') void ctx.onCreateAutomationDraft?.(draft)
        else ctx.onOpenDraft?.(draft)
      }}
    />
  )
}

/** A card opens from the line of the step that made it. */
function ArrivingCard({ enter, children }: { enter: boolean; children: ReactNode }) {
  return <div className="min-h-7"><Fold open enter={enter}>{children}</Fold></div>
}

function FileSegmentItem({ seg }: SegmentItemProps<'file'>) {
  const block = seg.block
  const isImg = (block.mediaType?.startsWith('image/') ?? true)
  const isVideo = block.mediaType?.startsWith('video/') ?? false
  if (!isImg && !isVideo) return null
  const fileId = fileIdFromContentHref(block.url) ?? undefined
  return (
    <div className="w-full pr-1 py-1">
      {isImg
        ? <ChatImageThumb src={block.url} name="Generated image" fileId={fileId} />
        : <span className="block max-w-[320px]"><ChatVideoCard src={block.url} name="Generated video" fileId={fileId} /></span>}
    </div>
  )
}

function GeneratedUiSegmentItem({ seg, ctx }: SegmentItemProps<'generated-ui'>) {
  return (
    <Suspense
      fallback={<div className="ui-skeleton-line min-h-24 w-full rounded-lg" aria-busy="true" />}
    >
      <GeneratedUiCard
        part={seg.block.part}
        readOnly={ctx.generatedUiReadOnly}
        connectorActions={ctx.generatedUiConnectorActions}
        onDataChange={ctx.onGeneratedUiChange}
      />
    </Suspense>
  )
}

function TextSegmentItem({ seg, ctx }: SegmentItemProps<'text'>) {
  const block = seg.block
  const isLastText = seg.originIndex === ctx.lastTextBlockIndex
  const [arrived] = useState(ctx.animateNew)
  const outer = useRef<HTMLDivElement>(null)
  useGlideHeight(outer, ctx.animateNew && isLastText)
  return (
    <div ref={outer}><div className="reply-text w-full pr-1 text-sm leading-relaxed text-(--foreground)">
      <MarkdownConnectorActionsContext.Provider value={ctx.generatedUiConnectorActions}>
        <MarkdownMessage
          key={`md-${ctx.markdownKeyPrefix}-${seg.originIndex}`}
          text={block.text}
          isStreaming={ctx.isTextStreaming && isLastText}
          revealFromStart={arrived}
          closing={ctx.closing && isLastText}
          onRevealing={isLastText ? ctx.onWriting : undefined}
          sourceCitations={isLastText ? ctx.sourceCitations : undefined}
          webSources={isLastText && ctx.webSources && ctx.webSources.length > 0 ? ctx.webSources : undefined}
          suppressTypingIndicator={ctx.suppressTypingIndicator}
          resolveFileHref={ctx.resolveFileHref}
          mentions={ctx.mentions}
          renderMentionAvatar={ctx.renderMentionAvatar}
          toolResourceHrefs={ctx.toolResourceHrefs}
          onOpenAttachmentPreview={ctx.onOpenAttachmentPreview}
        />
      </MarkdownConnectorActionsContext.Provider>
    </div></div>
  )
}

/** Stable key for a segment, matching the historical per-kind key shape. */
export function assistantSegmentKey(
  keyPrefix: string | number,
  seg: AssistantVisualSegment,
  isStreaming: boolean,
): string {
  if (seg.kind === 'reasoning') return `${keyPrefix}-seq-r-${seg.originIndex}-${seg.block.key}`
  if (seg.kind === 'tools') {
    const onlyTools = seg.items.every((it) => it.kind === 'tool')
    if (onlyTools && seg.items.length === 1) {
      const t = seg.items[0] as ToolVisualBlock
      if (!isStreaming && getDraftFromToolBlock(t)) {
        return `${keyPrefix}-draft-${seg.originIndex}-${t.key}`
      }
      if (isOverlayGatedToolOutput(t.toolOutput)) {
        return `${keyPrefix}-gated-${seg.originIndex}-${t.key}`
      }
    }
    return `${keyPrefix}-seq-tools-${seg.originIndex}`
  }
  if (seg.kind === 'file') return `${keyPrefix}-seq-${seg.originIndex}-file`
  if (seg.kind === 'generated-ui') return `${keyPrefix}-seq-${seg.originIndex}-${seg.block.part.id}`
  if (seg.kind === 'question') return `${keyPrefix}-seq-question-${seg.block.key}`
  return `${keyPrefix}-seq-${seg.originIndex}-text`
}
