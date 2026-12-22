'use client'

import { unstyledButton, unstyledInput, unstyledTextarea } from '@overlay/ui/control-reset'
import { Button, Input, Textarea } from '@overlay/ui/primitives'
import { usePlatformActions } from '@overlay/ui/platform-actions'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Mail,
  Maximize2,
  Plug,
  Save,
} from 'lucide-react'
import type {
  GeneratedConnectorData,
  GeneratedEmailDraftData,
  GeneratedTextDraftData,
  GeneratedUiData,
  GeneratedUiPart,
  GeneratedUiVariant,
} from '@overlay/chat-core/generated-ui'
import { generatedUiDataToPlainText } from '@overlay/chat-core/generated-ui'
import { FileMarkdown } from '@overlay/modules-react/file-viewer'
import { ConversationQuestionnaire } from './Questionnaire'

export type GeneratedUiConnectorActions = {
  canConnect?: (serviceName: string, slug?: string) => boolean
  getLogoUrl?: (serviceName: string, slug?: string) => string | null
  isConnected?: (serviceName: string, slug?: string) => boolean
  connect?: (serviceName: string, slug?: string) => void | Promise<void>
  openExternalUrl?: (url: string) => void
  openEmailDraft?: (data: GeneratedEmailDraftData) => void
}

type GeneratedUiCardProps = {
  part: GeneratedUiPart
  readOnly?: boolean
  connectorActions?: GeneratedUiConnectorActions
  onDataChange?: (partId: string, data: GeneratedUiData) => void
}

function classNames(...items: Array<string | false | null | undefined>): string {
  return items.filter(Boolean).join(' ')
}

function arraysEqual(a?: string[], b?: string[]): boolean {
  if ((a?.length ?? 0) !== (b?.length ?? 0)) return false
  for (let i = 0; i < (a?.length ?? 0); i++) {
    if (a![i] !== b![i]) return false
  }
  return true
}

function parseCsv(value: string): string[] | undefined {
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return items.length ? items : undefined
}

function formatCsv(value?: string[]): string {
  return value?.join(', ') ?? ''
}

function contentFilename(data: GeneratedUiData): string {
  if (data.kind === 'questionnaire') return 'questionnaire.txt'
  if (data.kind === 'draft.email') return 'email-draft.txt'
  if (data.kind === 'connector.connect') return `${data.serviceName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'connector'}.txt`
  return `${(data.title || 'draft').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'draft'}.txt`
}

function ToolbarButton({
  children,
  label,
  onClick,
  disabled,
}: {
  children: ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <Button variant="ghost" size="icon-sm"
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-full text-(--muted) hover:bg-(--soft-press) hover:text-(--foreground)"
      aria-label={label}
      title={label}
    >
      {children}
    </Button>
  )
}

function AutoTextarea({
  value,
  onChange,
  onBlur,
  minRows = 6,
  maxRows = 18,
}: {
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  minRows?: number
  maxRows?: number
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    const minHeight = minRows * 24
    const maxHeight = Math.max(minHeight, maxRows * 24)
    const nextHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight)
    el.style.height = `${nextHeight}px`
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [value, minRows, maxRows])

  return (
    <Textarea
      ref={ref}
      aria-label="Prompt"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onBlur}
      rows={minRows}
      className={unstyledTextarea(`w-full resize-none overscroll-contain border-0 bg-transparent p-0 text-sm leading-6 text-(--foreground) outline-hidden placeholder:text-(--muted-light)`)}
    />
  )
}

/** A draft reads like the page it will become: message-sized text, a gap between paragraphs, and its own line breaks kept. */
const DRAFT_TEXT = 'text-sm leading-6 [&_:is(p,li)]:whitespace-pre-line [&>*+*]:mt-3 [&_:is(h1,h2,h3,h4)]:text-[15px] [&_:is(h1,h2,h3,h4)]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-5 [&_a]:underline [&_a]:underline-offset-2'

function ScrollableDraftBody({
  value,
  expanded,
  streaming,
  className,
  onOverflow,
}: {
  value: string
  expanded: boolean
  streaming: boolean
  className: string
  /** Whether the draft is taller than the card, so expanding it would show more. */
  onOverflow(overflows: boolean): void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const followTailRef = useRef(true)

  useEffect(() => {
    const el = ref.current
    if (!el || !streaming || !followTailRef.current) return
    el.scrollTop = el.scrollHeight
  }, [streaming, value])

  useLayoutEffect(() => {
    const el = ref.current
    if (el && !expanded) onOverflow(el.scrollHeight > el.clientHeight + 1)
  }, [expanded, onOverflow, value])

  return (
    <div
      ref={ref}
      onScroll={() => {
        const el = ref.current
        if (!el) return
        followTailRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32
      }}
      className={classNames(
        'overscroll-contain',
        expanded ? 'max-h-[70vh] overflow-y-auto' : 'max-h-112 overflow-y-auto',
        className,
      )}
    >
      <FileMarkdown content={value} className={DRAFT_TEXT} />
    </div>
  )
}

function ConnectorLogo({
  serviceName,
  slug,
  logoUrl,
}: {
  serviceName: string
  slug?: string
  logoUrl?: string | null
}) {
  const [failed, setFailed] = useState(false)
  if (logoUrl && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt={serviceName}
        width={24}
        height={24}
        className="h-6 w-6 object-contain"
        onError={() => setFailed(true)}
      />
    )
  }
  const letter = (serviceName || slug || 'C').trim().charAt(0).toUpperCase()
  return <span className="text-xs font-semibold text-(--foreground)">{letter}</span>
}

function ActionButton({
  children,
  onClick,
  disabled,
  title,
  variant = 'secondary',
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  title?: string
  variant?: 'primary' | 'secondary'
}) {
  return (
    <Button variant={variant}
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="h-9 shrink-0 gap-2 rounded-full px-4 text-[13px]"
    >
      {children}
    </Button>
  )
}

export function GeneratedUiCard({
  part,
  readOnly = false,
  connectorActions,
  onDataChange,
}: GeneratedUiCardProps) {
  const { copyText, downloadText } = usePlatformActions()
  const [data, setData] = useState<GeneratedUiData>(part.data)
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const [copied, setCopied] = useState(false)
  const [downloadStatus, setDownloadStatus] = useState({ partId: part.id, pending: false, error: '' })
  const downloadRequestIdRef = useRef(0)
  const activeDownloadRef = useRef<{ id: number; partId: string } | null>(null)
  const activePartIdRef = useRef(part.id)
  const timerRef = useRef<number | null>(null)
  const latestDataRef = useRef(data)
  const [prevPart, setPrevPart] = useState({ id: part.id, data: part.data, readOnly })
  const activeScope = useRef<{ id: string; readOnly: boolean } | null>({ id: part.id, readOnly })
  const streaming = part.transient === true

  if (activePartIdRef.current !== part.id) {
    activePartIdRef.current = part.id
    activeDownloadRef.current = null
  }
  if (downloadStatus.partId !== part.id) setDownloadStatus({ partId: part.id, pending: false, error: '' })

  useEffect(() => {
    latestDataRef.current = data
  }, [data])

  if (prevPart.id !== part.id || prevPart.readOnly !== readOnly) {
    setPrevPart({ id: part.id, data: part.data, readOnly })
    setData(part.data)
    setEditing(false)
    setExpanded(false)
  } else if (prevPart.data !== part.data) {
    setPrevPart({ id: part.id, data: part.data, readOnly })
    if (!editing) {
      setData(part.data)
    }
  }

  useLayoutEffect(() => {
    activeScope.current = { id: part.id, readOnly }
    return () => {
      activeScope.current = null
      if (timerRef.current != null) window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [part.id, readOnly])

  function flush(nextData = latestDataRef.current) {
    if (readOnly || !onDataChange || activeScope.current?.id !== part.id || activeScope.current.readOnly) return
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    onDataChange(part.id, nextData)
  }

  function update(nextData: GeneratedUiData, immediate = false) {
    if (readOnly || !onDataChange || activeScope.current?.id !== part.id || activeScope.current.readOnly) return
    latestDataRef.current = nextData
    setData(nextData)
    if (timerRef.current != null) window.clearTimeout(timerRef.current)
    if (immediate) {
      onDataChange(part.id, nextData)
      return
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      if (activeScope.current?.id !== part.id || activeScope.current.readOnly) return
      onDataChange(part.id, latestDataRef.current)
    }, 700)
  }

  const plainText = useMemo(() => generatedUiDataToPlainText(data), [data])
  const canEdit = !readOnly && !streaming && !!onDataChange && (data.kind === 'draft.text' || data.kind === 'draft.email')
  const downloadPending = downloadStatus.partId === part.id && downloadStatus.pending

  async function handleCopy() {
    if (!plainText) return
    try {
      await copyText(plainText)
    } catch {
      return
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 900)
  }

  async function handleDownload() {
    if (activeDownloadRef.current?.partId === part.id) return
    const request = { id: ++downloadRequestIdRef.current, partId: part.id }
    activeDownloadRef.current = request
    setDownloadStatus({ partId: part.id, pending: true, error: '' })
    const isCurrent = () => (
      activePartIdRef.current === request.partId
      && activeDownloadRef.current?.id === request.id
      && activeDownloadRef.current.partId === request.partId
    )
    try {
      await downloadText(contentFilename(data), plainText)
      if (isCurrent()) setDownloadStatus({ partId: part.id, pending: false, error: '' })
    } catch {
      if (isCurrent()) setDownloadStatus({ partId: part.id, pending: false, error: 'Download failed. Try again.' })
    } finally {
      if (activeDownloadRef.current?.id === request.id) activeDownloadRef.current = null
    }
  }

  if (data.kind === 'questionnaire') return <ConversationQuestionnaire requestId={part.id} data={data} readOnly={readOnly || streaming} />
  if (data.kind === 'connector.connect') return <ConnectorCard data={data} connectorActions={connectorActions} readOnly={readOnly} />

  return (
    <div className="message-appear w-full max-w-[min(100%,46rem)] py-1" aria-busy={streaming}>
      <div className="overflow-hidden rounded-[22px] bg-(--soft-group) text-(--foreground)">
        <div className="flex items-start justify-between gap-3 pt-3.5 pr-3 pl-5">
          <GeneratedUiHeader data={data} editing={editing} streaming={streaming} />
          <DraftToolbar
            editing={editing}
            expanded={expanded}
            canExpand={overflows || editing}
            copied={copied}
            downloadPending={downloadPending}
            onEdit={canEdit ? () => {
              if (editing) flush()
              setEditing((value) => !value)
            } : undefined}
            onCopy={() => void handleCopy()}
            onDownload={() => void handleDownload()}
            onExpand={() => setExpanded((value) => !value)}
          />
        </div>
        {downloadStatus.partId === part.id && downloadStatus.error ? <p role="alert" className="px-5 pt-1 text-xs text-(--danger)">{downloadStatus.error}</p> : null}
        <div>
          {data.kind === 'draft.text' ? (
            <TextDraftCardBody
              data={data}
              editing={editing}
              expanded={expanded}
              streaming={streaming}
              onBlur={() => flush()}
              onChange={update}
              onOverflow={setOverflows}
            />
          ) : (
            <EmailDraftCardBody
              data={data}
              editing={editing}
              expanded={expanded}
              connectorActions={connectorActions}
              readOnly={readOnly}
              streaming={streaming}
              onBlur={() => flush()}
              onChange={update}
              onOverflow={setOverflows}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function DraftToolbar({ editing, expanded, canExpand, copied, downloadPending, onEdit, onCopy, onDownload, onExpand }: {
  editing: boolean
  expanded: boolean
  canExpand: boolean
  copied: boolean
  downloadPending: boolean
  /** Absent when the draft can't be changed. */
  onEdit?: () => void
  onCopy: () => void
  onDownload: () => void
  onExpand: () => void
}) {
  return (
    <div className="flex shrink-0 items-center">
      {onEdit ? (
        <ToolbarButton label={editing ? 'Save edits' : 'Edit'} onClick={onEdit}>
          {editing ? <Save size={15} strokeWidth={1.75} /> : <Edit3 size={15} strokeWidth={1.75} />}
        </ToolbarButton>
      ) : null}
      <ToolbarButton label="Copy" onClick={onCopy}>
        {copied ? <Check size={15} strokeWidth={1.75} /> : <Copy size={15} strokeWidth={1.75} />}
      </ToolbarButton>
      <ToolbarButton label="Download" onClick={onDownload} disabled={downloadPending}>
        <Download size={15} strokeWidth={1.75} />
      </ToolbarButton>
      {canExpand ? (
        <ToolbarButton label={expanded ? 'Collapse' : 'Expand'} onClick={onExpand}>
          {expanded ? <ChevronDown size={15} strokeWidth={1.75} /> : <Maximize2 size={15} strokeWidth={1.75} />}
        </ToolbarButton>
      ) : null}
    </div>
  )
}

/** What the draft is: its title, then who it goes to or what it is for. */
function GeneratedUiHeader({ data, editing, streaming }: {
  data: GeneratedEmailDraftData | GeneratedTextDraftData
  editing: boolean
  streaming: boolean
}) {
  const email = data.kind === 'draft.email'
  const title = email ? data.subject || 'Email draft' : data.title || 'Draft'
  const recipients = email ? [
    data.to?.length ? `To ${data.to.join(', ')}` : '',
    data.cc?.length ? `Cc ${data.cc.join(', ')}` : '',
  ].filter(Boolean).join(' · ') : ''
  return (
    <div className="min-w-0 pt-1">
      <p className="text-[15px] leading-[22px] font-semibold [overflow-wrap:anywhere]">{editing ? (email ? 'Edit email' : 'Edit draft') : title}</p>
      {editing ? null : (
        <p className="mt-0.5 text-[13px] leading-5 text-(--muted) [overflow-wrap:anywhere]">
          {streaming ? 'Writing…' : recipients || (email ? 'Email draft' : 'Text draft')}
        </p>
      )}
    </div>
  )
}

function TextDraftCardBody({
  data,
  editing,
  expanded,
  streaming,
  onChange,
  onBlur,
  onOverflow,
}: {
  data: GeneratedTextDraftData
  editing: boolean
  expanded: boolean
  streaming: boolean
  onChange: (data: GeneratedUiData) => void
  onBlur: () => void
  onOverflow: (overflows: boolean) => void
}) {
  if (editing) {
    return (
      <div className="space-y-3 px-5 pt-3 pb-5">
        <Input
          aria-label="Card title"
          value={data.title ?? ''}
          onChange={(event) => onChange({ ...data, title: event.target.value || undefined })}
          onBlur={onBlur}
          placeholder="Title"
          className={unstyledInput(`w-full border-0 bg-transparent text-sm font-medium text-(--foreground) outline-hidden placeholder:text-(--muted-light)`)}
        />
        <AutoTextarea
          value={data.body}
          onChange={(body) => onChange({ ...data, body })}
          onBlur={onBlur}
          minRows={10}
          maxRows={expanded ? 28 : 18}
        />
      </div>
    )
  }
  return (
    <ScrollableDraftBody
      value={data.body}
      expanded={expanded}
      streaming={streaming}
      className="px-5 pt-3 pb-5"
      onOverflow={onOverflow}
    />
  )
}

function EmailField({
  label,
  value,
  onChange,
  onBlur,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  onBlur: () => void
}) {
  return (
    <label className="mx-5 grid grid-cols-[4rem_1fr] items-center border-b border-(--soft-line) py-2.5 text-sm">
      <span className="text-[13px] text-(--muted)">{label}</span>
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className={unstyledInput(`min-w-0 border-0 bg-transparent text-sm text-(--foreground) outline-hidden placeholder:text-(--muted-light)`)}
      />
    </label>
  )
}

function EmailVariantPicker({
  variants,
  activeVariantId,
  readOnly,
  onSelect,
}: {
  variants: GeneratedUiVariant[]
  activeVariantId: string | null
  readOnly: boolean
  onSelect: (variant: GeneratedUiVariant) => void
}) {
  return (
    <div className="mx-5 mt-3 flex w-fit max-w-[calc(100%-2.5rem)] flex-wrap gap-0.5 rounded-[18px] bg-(--soft-press) p-[3px]">
      {variants.map((variant) => (
        <Button variant="ghost"
          key={variant.id}
          type="button"
          onClick={readOnly ? undefined : () => onSelect(variant)}
          disabled={readOnly}
          // overlay:button-style: Generated ui theme toggle.
          className={unstyledButton(classNames(
            'inline-flex h-[30px] items-center rounded-full px-3.5 text-[13px] font-medium transition-colors disabled:cursor-default',
            activeVariantId === variant.id
              ? 'bg-(--surface-elevated) text-(--foreground) shadow-xs'
              : readOnly
                ? 'text-(--muted)'
                : 'text-(--muted) hover:text-(--foreground)',
          ))}
        >
          {variant.label}
        </Button>
      ))}
    </div>
  )
}

function EmailDraftEditor({
  data,
  expanded,
  onChange,
  onBlur,
}: {
  data: GeneratedEmailDraftData
  expanded: boolean
  onChange: (data: GeneratedUiData) => void
  onBlur: () => void
}) {
  return (
    <div>
      <EmailField
        label="To"
        value={formatCsv(data.to)}
        onChange={(value) => {
          const next = parseCsv(value)
          if (!arraysEqual(next, data.to)) onChange({ ...data, to: next })
        }}
        onBlur={onBlur}
      />
      <EmailField
        label="Cc"
        value={formatCsv(data.cc)}
        onChange={(value) => {
          const next = parseCsv(value)
          if (!arraysEqual(next, data.cc)) onChange({ ...data, cc: next })
        }}
        onBlur={onBlur}
      />
      <EmailField
        label="Subject"
        value={data.subject}
        onChange={(subject) => onChange({ ...data, subject })}
        onBlur={onBlur}
      />
      <div className="px-5 pt-3 pb-5">
        <AutoTextarea
          value={data.body}
          onChange={(body) => onChange({ ...data, body })}
          onBlur={onBlur}
          minRows={10}
          maxRows={expanded ? 28 : 18}
        />
      </div>
    </div>
  )
}

function EmailGmailActions({
  data,
  connectorActions,
}: {
  data: GeneratedEmailDraftData
  connectorActions?: GeneratedUiConnectorActions
}) {
  const gmailConnected = connectorActions?.isConnected?.('Gmail', 'gmail') ?? false
  const gmailLogo = connectorActions?.getLogoUrl?.('Gmail', 'gmail')
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 pb-5 empty:hidden">
      {gmailConnected && connectorActions?.openEmailDraft ? (
        <ActionButton
          onClick={() => connectorActions.openEmailDraft?.(data)}
          variant="primary"
        >
          {gmailLogo ? <ConnectorLogo serviceName="Gmail" slug="gmail" logoUrl={gmailLogo} /> : <Mail size={14} strokeWidth={1.75} />}
          Open in Gmail
        </ActionButton>
      ) : connectorActions?.connect ? (
        <ActionButton onClick={() => void connectorActions.connect?.('Gmail', 'gmail')} variant="primary">
          {gmailLogo ? <ConnectorLogo serviceName="Gmail" slug="gmail" logoUrl={gmailLogo} /> : <Mail size={14} strokeWidth={1.75} />}
          Connect Gmail
        </ActionButton>
      ) : null}
    </div>
  )
}

function EmailDraftCardBody({
  data,
  editing,
  expanded,
  connectorActions,
  readOnly,
  streaming,
  onChange,
  onBlur,
  onOverflow,
}: {
  data: GeneratedEmailDraftData
  editing: boolean
  expanded: boolean
  connectorActions?: GeneratedUiConnectorActions
  readOnly: boolean
  streaming: boolean
  onChange: (data: GeneratedUiData, immediate?: boolean) => void
  onBlur: () => void
  onOverflow: (overflows: boolean) => void
}) {
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null)

  function applyVariant(variant: GeneratedUiVariant) {
    setActiveVariantId(variant.id)
    onChange({
      ...data,
      subject: variant.subject ?? data.subject,
      body: variant.body,
    }, true)
  }

  return (
    <div>
      {data.variants?.length ? (
        <EmailVariantPicker
          variants={data.variants}
          activeVariantId={activeVariantId}
          readOnly={readOnly}
          onSelect={applyVariant}
        />
      ) : null}
      {editing ? (
        <EmailDraftEditor
          data={data}
          expanded={expanded}
          onChange={onChange}
          onBlur={onBlur}
        />
      ) : (
        <ScrollableDraftBody
          value={data.body}
          expanded={expanded}
          streaming={streaming}
          className="px-5 pt-3 pb-5"
          onOverflow={onOverflow}
        />
      )}
      {!readOnly && data.provider === 'gmail' ? (
        <EmailGmailActions data={data} connectorActions={connectorActions} />
      ) : null}
    </div>
  )
}

/** An app to connect: one row with its logo, what it is for, and the button. */
function ConnectorCard({
  data,
  connectorActions,
  readOnly,
}: {
  data: GeneratedConnectorData
  connectorActions?: GeneratedUiConnectorActions
  readOnly: boolean
}) {
  const slug = data.slug || data.serviceName.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const isConnected = data.connected || connectorActions?.isConnected?.(data.serviceName, slug) || false
  const logoUrl = connectorActions?.getLogoUrl?.(data.serviceName, data.slug)

  return (
    <div className="message-appear my-1 flex w-full max-w-[min(100%,46rem)] flex-wrap items-center gap-x-3.5 gap-y-3 rounded-[22px] bg-(--soft-group) py-3.5 pr-4 pl-5">
      <span className="inline-flex size-7 shrink-0 items-center justify-center">
        <ConnectorLogo serviceName={data.serviceName} slug={data.slug} logoUrl={logoUrl} />
      </span>
      <div className="min-w-40 flex-1">
        <p className="text-[15px] leading-[22px] font-semibold text-(--foreground)">{data.serviceName}</p>
        <p className="text-[13px] leading-5 text-(--muted)">{data.description || 'Connect it to use it in Overlay.'}</p>
      </div>
      {readOnly ? null : isConnected ? (
        <span className="inline-flex h-9 shrink-0 items-center gap-1.5 text-[13px] font-medium text-(--muted)">
          <Check size={14} strokeWidth={1.75} />
          Connected
        </span>
      ) : data.connectUrl ? (
        <ActionButton onClick={() => connectorActions?.openExternalUrl?.(data.connectUrl!)} disabled={!connectorActions?.openExternalUrl} variant="primary">
          <ExternalLink size={14} strokeWidth={1.75} />
          Connect
        </ActionButton>
      ) : slug && connectorActions?.connect ? (
        <ActionButton onClick={() => void connectorActions.connect?.(data.serviceName, slug)} variant="primary">
          <Plug size={14} strokeWidth={1.75} />
          Connect
        </ActionButton>
      ) : (
        <span className="shrink-0 text-[13px] text-(--muted)">Unavailable</span>
      )}
    </div>
  )
}
