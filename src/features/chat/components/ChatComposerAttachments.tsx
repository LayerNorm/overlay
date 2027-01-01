'use client'

import Image from 'next/image'
import { FileText, X } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { useEffect } from 'react'
import type { ChatComposerAttachmentState } from './ChatComposerTypes'

function fileTypeLabel(name: string): string {
  const ext = name.split('.').pop()?.toUpperCase()
  return ext && ext.length <= 5 ? ext : 'FILE'
}

function CircularProgressRing({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-5 w-5 shrink-0 animate-spin text-(--foreground) ${className ?? ''}`}
      aria-hidden
    >
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="2.5"
      />
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray="13 37"
      />
    </svg>
  )
}

export function AttachmentPreviewTray({
  attachedImages,
  setAttachedImages,
  pendingChatDocuments,
  removePendingDocument,
  onOpenAttachmentPreview,
  onOpenFilePreview,
}: Pick<
  ChatComposerAttachmentState,
  | 'attachedImages'
  | 'setAttachedImages'
  | 'pendingChatDocuments'
  | 'removePendingDocument'
  | 'onOpenAttachmentPreview'
  | 'onOpenFilePreview'
>) {
  if (attachedImages.length === 0 && pendingChatDocuments.length === 0) return null

  const tiles = [
    ...attachedImages.map((img, index) => ({
      key: `image-${index}`, name: img.name, label: 'Image', src: img.dataUrl,
      uploading: false, error: '', ready: true,
      open: () => onOpenAttachmentPreview({ name: img.name, content: img.dataUrl, url: img.dataUrl }),
      remove: () => setAttachedImages(prev => prev.filter((_, i) => i !== index)),
    })),
    ...pendingChatDocuments.map(doc => ({
      key: doc.clientId, name: doc.name, label: fileTypeLabel(doc.name), src: null,
      uploading: doc.status === 'uploading', error: doc.status === 'error' ? doc.error || 'Failed' : '',
      ready: doc.status === 'ready' && doc.fileIds.length > 0,
      open: () => void onOpenFilePreview(doc.name, doc.fileIds),
      remove: () => removePendingDocument(doc.clientId),
    })),
  ]
  return (
    <div className="mb-2 flex min-w-0 flex-wrap gap-2">
      {tiles.map(tile => {
        const details = `${tile.name} · ${tile.uploading ? 'Uploading' : tile.error || tile.label}`
        return (
          <div key={tile.key} title={details} className="group/tile relative size-20 shrink-0">
            <Button type="button" variant="ghost" aria-label={details} disabled={!tile.ready} onClick={tile.open}
              className="size-full overflow-hidden rounded-xl border border-(--border) bg-(--foreground)/5 p-0 text-(--muted) disabled:opacity-100">
              {tile.src ? <Image src={tile.src} alt="" width={80} height={80} unoptimized className="size-full object-cover" />
                : tile.uploading ? <CircularProgressRing /> : <FileText className="size-7!" strokeWidth={1.5} />}
              <span className={`pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-b-xl bg-(--surface-elevated)/95 px-1 py-1 text-xs ${tile.error ? 'text-red-500' : 'opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100'}`}>
                {tile.error || tile.name}<span className="block text-[10px]">{tile.label}</span>
              </span>
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${tile.name}`} onClick={tile.remove}
              className="absolute right-1 top-1 size-5 rounded-full border border-(--border) bg-(--surface-elevated) p-0 hover:bg-(--surface-muted)">
              <X className="size-3!" />
            </Button>
          </div>
        )
      })}
    </div>
  )
}

export function useComposerAlertToasts(
  composerNotice: string | null,
  attachmentError: string | null,
) {
  useEffect(() => {
    if (composerNotice) toast.warning(composerNotice, { id: 'composer-notice' })
    else toast.dismiss('composer-notice')
  }, [composerNotice])
  // It is about this message box, so it doesn't stay on the next page.
  useEffect(() => () => { toast.dismiss('composer-notice') }, [])

  useEffect(() => {
    if (attachmentError) toast.error(attachmentError, { id: 'composer-attachment-error' })
    else toast.dismiss('composer-attachment-error')
  }, [attachmentError])
}
