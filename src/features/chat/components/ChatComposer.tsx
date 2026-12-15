'use client'

/* eslint-disable react-hooks/refs */

import { PromptInput, PromptInputBody, PromptInputSubmit } from '@overlay/chat-react'
import {
  Brain,
  Globe2,
  Image as ImageIcon,
  ImagePlay,
  ListEnd,
  MousePointerClick,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { isChromeExtensionFrame } from '@/components/chrome/chrome-extension'
import { CurrentTabChip } from '@/components/chrome/CurrentTabChip'
import { ComposerBelow } from './ComposerBelow'
import { PlusMenu } from './ComposerMenus'
import { ChromePageAttachItem } from './ChatComposerAttachMenuItems'
import { InlineFollowUp } from './InlineFollowUp'
import { replySuggestions } from './chat/reply-suggestions'
import { memo, useEffect, useMemo, useState, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { DelayedTooltip } from './DelayedTooltip'
import { recordRender } from '@overlay/chat-react/lib/perf-debug'
import { markComposerReady } from '../lib/realtime-baseline'
import { MentionInput } from './chat-interface/MentionInput'
import { ReplyContextBar } from './chat-interface/ReplyContextBar'
import { ChatEmptyHero, ChatEmptyState } from './ChatEmptyState'
import { AttachmentPreviewTray, useComposerAlertToasts } from './ChatComposerAttachments'
import type { ChatToolRequestId } from '@/shared/chat/tool-requests'
import type { ChatComposerProps, ComposerViewProps } from './ChatComposerTypes'
import { sameComposerViewProps, useComposerViewProps } from './chat-composer-memo'
import { ComposerQueueTray, steerShortcutLabel } from './ChatComposerQueue'

const DOCUMENT_FILE_ACCEPT = [
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.log',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.css',
  '.yaml',
  '.yml',
  '.toml',
  '.py',
  '.go',
  '.rs',
  'text/*',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
].join(',')

const IMAGE_FILE_ACCEPT = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
].join(',')

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(avif|gif|heic|heif|jpe?g|png|svg|webp)$/i.test(file.name)
}

const TOOL_REQUEST_OPTIONS: Array<{
  id: ChatToolRequestId
  label: string
  Icon: LucideIcon
}> = [
  {
    id: 'web_search',
    label: 'Web search',
    Icon: Globe2,
  },
  {
    id: 'browser',
    label: 'Computer browser',
    Icon: MousePointerClick,
  },
  {
    id: 'media',
    label: 'Generate media',
    Icon: ImagePlay,
  },
]

const TOOL_REQUEST_BY_ID = new Map(TOOL_REQUEST_OPTIONS.map((tool) => [tool.id, tool]))

/**
 * Renders on every parent render so the forwarded handlers always call the latest ones (a new `onSend` that closes
 * over fresh mentions, for example). Only the view below is memoized; it re-renders when the data changes.
 */
export function ChatComposer(props: ChatComposerProps) {
  const viewProps = useComposerViewProps(props)
  return <ChatComposerView viewProps={viewProps} />
}

const ChatComposerView = memo(function ChatComposerView({ viewProps }: { viewProps: ComposerViewProps }) {
  recordRender('ChatComposer')
  useComposerAlertToasts(viewProps.composerNotice ?? null, viewProps.attachmentError ?? null)
  const disabledSend =
    !viewProps.hasComposerText &&
    viewProps.attachedImages.length === 0 &&
    !viewProps.pendingChatDocuments.some((doc) => doc.status === 'ready')

  return (
    <>
      <div
        className={`flex min-h-0 flex-col ${
          viewProps.showCenteredEmptyChat ? 'min-h-0 flex-1' : 'shrink-0'
        } ${viewProps.embedded ? '' : 'px-3 pb-3 sm:px-4 sm:pb-4'} ${viewProps.showCenteredEmptyChat ? 'max-md:pb-[max(1rem,env(safe-area-inset-bottom))]' : ''}`}
      >
        {/* A new chat or automation keeps the composer where it stays once the conversation starts: the greeting (and
            any automation intro) is centred in the free space, suggestions sit just above the composer. */}
        <ChatEmptyHero visible={viewProps.showCenteredEmptyChat} greetingLine={viewProps.greetingLine}>
          {viewProps.belowEmptyComposer}
        </ChatEmptyHero>
        <ChatEmptyState
          visible={viewProps.showCenteredEmptyChat}
          mode={viewProps.mode}
          onEmptySuggestion={viewProps.onEmptySuggestion}
        />
        <div
          data-chat-composer
          data-centered={viewProps.showCenteredEmptyChat}
          className="mx-auto w-full max-w-4xl min-w-0 shrink-0"
        >
          {viewProps.beforeComposerContent}
          {viewProps.billingPromptContent}
          {viewProps.queue ? <ComposerQueueTray queue={viewProps.queue} canEdit={!viewProps.hasComposerText} /> : null}
          {viewProps.isSendBlocked && !viewProps.isActiveLoading && viewProps.blockedComposerContent ? (
            viewProps.blockedComposerContent
          ) : (
            <ComposerInputCard {...viewProps} disabledSend={disabledSend} />
          )}
          <ComposerBelow
            left={viewProps.afterComposerContent ?? (viewProps.mode === 'chat' ? (
              <p className="h-6 min-w-0 flex-1 truncate px-1.5 text-[11px] leading-6 text-(--muted-light)">
                Overlay can make mistakes.<span className="max-sm:hidden"> Check important info.</span>
              </p>
            ) : null)}
            contextUsage={viewProps.contextUsage}
            controls={<>{viewProps.composerControls}{viewProps.modelControl}</>}
          />
        </div>
      </div>
    </>
  )
}, (prev, next) => sameComposerViewProps(prev.viewProps, next.viewProps))

function ComposerInputCard(props: ComposerViewProps & { disabledSend: boolean }) {
  useEffect(() => {
    if (!props.isSendBlocked) markComposerReady()
  }, [props.isSendBlocked])
  const mixedFileInputRef = useRef<HTMLInputElement | null>(null)
  const mixedFileAccept = `${IMAGE_FILE_ACCEPT},${DOCUMENT_FILE_ACCEPT}`

  const [choice, setChoice] = useState<{ id: string; index: number } | null>(null)
  const reply = props.followUp
  const index = reply && choice?.id === reply.id ? choice.index : 0
  const answer = reply?.text
  const suggestions = useMemo(() => answer ? replySuggestions(answer) : [], [answer])
  const visible = reply && suggestions[index] && props.mode === 'chat' && !props.showCenteredEmptyChat
    && !props.isActiveLoading && !props.isSendBlocked && !props.beforeComposerContent && !props.composerNotice
    && !props.input && !props.hasComposerText && !props.replyContext && !props.generationChip
    && !props.attachedImages.length && !props.pendingChatDocuments.length && !props.selectedToolIds.length
    && !props.queue?.running && !props.queue?.items.length
  const dismiss = () => { if (reply) setChoice({ id: reply.id, index: -1 }) }
  const accept = () => {
    const editor = props.textareaRef.current
    const text = suggestions[index]
    if (!visible || !editor || !text || editor.getPlainText() || editor.getMentions().length) return
    editor.setPlainText(text)
    editor.focus()
  }

  const handleComposerKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (visible && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      if (event.key === 'Escape') dismiss()
      if (event.key === 'Tab') {
        event.preventDefault()
        accept()
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (props.queue?.running) {
        if (!props.hasComposerText) return
        if (event.metaKey || event.ctrlKey) props.queue.onSteerDraft()
        else props.queue.onQueueDraft()
        return
      }
      if (!props.isSendBlocked && props.hasComposerText) void props.onSend()
    }
  }

  return (
    <PromptInput>
      {visible && reply && <InlineFollowUp suggestions={suggestions} index={index}
        onIndex={next => setChoice({ id: reply.id, index: next })} onAccept={accept} onDismiss={dismiss} />}
      {props.replyContext && <ReplyContextBar replyContext={props.replyContext} setReplyContext={props.setReplyContext} />}
      {/* + and send stay in the bottom corners, and the text grows between them. */}
      <PromptInputBody className="flex items-end gap-1 p-1.5!">
        {props.textOnly ? null : <AttachMenu {...props} mixedFileInputRef={mixedFileInputRef} />}
        <div className={`min-w-0 flex-1 ${props.textOnly ? 'pl-2' : 'pl-0.5'}`}>
          {props.currentTabScope ? <CurrentTabChip scope={props.currentTabScope} /> : null}
          <AttachmentPreviewTray {...props} />
          {/* eslint-disable-next-line no-restricted-syntax -- overlay:raw-control: Native file picker exposes the browser FileList. */}
          <input ref={props.fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => event.target.files && props.onAddImages(event.target.files)} />
          {/* eslint-disable-next-line no-restricted-syntax -- overlay:raw-control: Native file picker exposes the browser FileList. */}
          <input
            ref={mixedFileInputRef}
            type="file"
            accept={mixedFileAccept}
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              const imageFiles = files.filter(isImageFile)
              const documentFiles = files.filter((file) => !isImageFile(file))
              if (imageFiles.length > 0) props.onAddImages(imageFiles)
              if (documentFiles.length > 0) props.onAddDocumentsFromPicker(documentFiles)
              event.target.value = ''
            }}
          />
          {/* eslint-disable-next-line no-restricted-syntax -- overlay:raw-control: Native file picker exposes the browser FileList. */}
          <input
            ref={props.docInputRef}
            type="file"
            accept={DOCUMENT_FILE_ACCEPT}
            multiple
            className="hidden"
            onChange={(event) => {
              props.onAddDocumentsFromPicker(event.target.files)
              event.target.value = ''
            }}
          />
          <ComposerChips {...props} />
          <MentionInput
            ref={props.textareaRef}
            value={props.input}
            valueRevision={props.inputRevision}
            onChange={props.onInputChange}
            onMentionsChange={props.onMentionsChange}
            onPaste={props.onPaste}
            onUploadFile={() => props.docInputRef.current?.click()}
            mentionCategories={props.mentionCategories}
            placeholder={visible ? undefined : composerPlaceholder(props)}
            className={undefined}
            onKeyDown={handleComposerKeyDown}
          />
        </div>
        <ComposerSend {...props} />
      </PromptInputBody>
    </PromptInput>
  )
}


/** What applies to the next message, above its text. */
function ComposerChips(props: ComposerViewProps) {
  const memoryOff = props.capabilities.memory && props.capabilities.vectorSearch && !props.memoryEnabled
  const requested = props.selectedToolIds.filter((toolId) => isToolRequestEnabled(toolId, props))
  if (!memoryOff && requested.length === 0 && !props.generationChip) return null
  return (
    <div data-composer-chips className="flex flex-wrap gap-1.5 pt-0.5 pb-1">
      {memoryOff && (
        <DelayedTooltip label="Memory is off for this message." side="top">
          <div className="shrink-0">
            <ToolRequestChip
              label="Memory: OFF"
              Icon={Brain}
              onClear={props.onToggleMemory}
            />
          </div>
        </DelayedTooltip>
      )}
      {requested.map((toolId) => {
        const tool = TOOL_REQUEST_BY_ID.get(toolId)
        if (!tool) return null
        return (
          <ToolRequestChip
            key={toolId}
            label={tool.label}
            Icon={tool.Icon}
            onClear={() => props.onRemoveTool(toolId)}
          />
        )
      })}
      {props.generationChip && <GenerationChip chip={props.generationChip} onClear={() => props.setGenerationChip(null)} />}
    </div>
  )
}

function ComposerSend(props: ComposerViewProps & { disabledSend: boolean }) {
  return (
    <>
      {props.queue?.running && props.hasComposerText ? (
        <>
          {/* Inside the box, beside the button, so typing during a reply never changes the composer's height. */}
          <span className="flex h-8 shrink-0 items-center pr-1 text-[11px] whitespace-nowrap text-(--muted-light) max-sm:hidden">↵ queue · {steerShortcutLabel()}↵ steer</span>
          <DelayedTooltip label={`Queue (↵) · steer now (${steerShortcutLabel()}↵)`} side="top">
          <Button variant="primary" size="icon" type="button" aria-label="Queue message" className="size-8 shrink-0 rounded-[10px]" onClick={props.queue.onQueueDraft}>
            <ListEnd size={17} strokeWidth={2} />
          </Button>
          </DelayedTooltip>
        </>
      ) : (
        <DelayedTooltip label={props.isActiveLoading ? 'Stop generating' : 'Send (↵) · new line (⇧↵)'} side="top">
          <PromptInputSubmit
            className="size-8 rounded-[10px]"
            status={props.isActiveLoading ? 'streaming' : 'ready'}
            onStop={() => void props.onStop()}
            onClick={() => void props.onSend()}
            disabled={props.disabledSend || props.isSendBlocked}
          />
        </DelayedTooltip>
      )}
    </>
  )
}

function composerPlaceholder(props: ComposerViewProps): string {
  if (props.placeholder) return props.placeholder
  return 'What do you want to get done?'
}

function AttachMenu(props: ComposerViewProps & { mixedFileInputRef: RefObject<HTMLInputElement | null> }) {
  return (
    <PlusMenu
      files={props.capabilities.files}
      memory={props.capabilities.memory && props.capabilities.vectorSearch ? props.memoryEnabled : null}
      tools={TOOL_REQUEST_OPTIONS.filter((tool) => isToolRequestEnabled(tool.id, props))
        .map((tool) => ({ ...tool, selected: props.selectedToolIds.includes(tool.id) }))}
      extra={<>
        {props.capabilities.files && isChromeExtensionFrame() ? <ChromePageAttachItem onAdd={props.onAddDocumentsFromPicker} /> : null}
        {props.attachMenuExtra?.()}
      </>}
      onAttach={() => props.mixedFileInputRef.current?.click()}
      onMention={() => props.textareaRef.current?.openMentionPopup()}
      onToggleTool={props.onToggleTool}
      onToggleMemory={props.onToggleMemory}
    />
  )
}

function isToolRequestEnabled(
  toolId: ChatToolRequestId,
  props: Pick<ComposerViewProps, 'capabilities' | 'canRequestTools'>,
): boolean {
  if (props.canRequestTools === false) return false
  if (toolId === 'web_search') return props.capabilities.webSearch
  if (toolId === 'browser') return props.capabilities.computers
  if (toolId === 'memory') return props.capabilities.memory && props.capabilities.vectorSearch
  return true
}


function ToolRequestChip({
  label,
  Icon,
  onClear,
}: {
  label: string
  Icon: LucideIcon
  onClear: () => void
}) {
  return (
    <div className="group flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-(--foreground)/7 px-2 text-xs font-medium text-(--foreground)">
      <Button
        variant="ghost"
        size="icon"
        type="button"
        onClick={onClear}
        className="relative h-4 w-4 shrink-0 rounded-full p-0 text-(--muted) transition-colors hover:bg-(--border) hover:text-(--foreground)"
        aria-label={`Remove ${label}`}
      >
        <Icon size={11} strokeWidth={1.75} className="absolute opacity-100 transition-opacity group-hover:opacity-0 group-focus-within:opacity-0" />
        <X size={10} strokeWidth={1.8} className="absolute opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" />
      </Button>
      <span>{label}</span>
    </div>
  )
}

function GenerationChip({ chip, onClear }: { chip: 'image' | 'video'; onClear: () => void }) {
  return (
    <div className="group flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-(--foreground) px-2 text-xs font-medium text-(--background)">
      <Button
        variant="ghost"
        size="icon"
        type="button"
        onClick={onClear}
        className="relative h-4 w-4 shrink-0 rounded-full p-0 text-current transition-opacity hover:bg-transparent hover:text-current hover:opacity-75"
        aria-label={`Remove ${chip === 'image' ? 'image' : 'video'} mode`}
      >
        {chip === 'image' ? (
          <ImageIcon size={10} className="absolute opacity-100 transition-opacity group-hover:opacity-0 group-focus-within:opacity-0" />
        ) : (
          <Video size={10} className="absolute opacity-100 transition-opacity group-hover:opacity-0 group-focus-within:opacity-0" />
        )}
        <X size={9} className="absolute opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" />
      </Button>
      {chip === 'image' ? 'Image' : 'Video'}
    </div>
  )
}
