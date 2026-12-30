import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TranscriptSkeleton } from '../ui/Skeleton'
import * as Clipboard from 'expo-clipboard'
import * as Crypto from 'expo-crypto'
import { useFocusEffect, useRouter, type Href } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { ActivityIndicator, AppState, Keyboard, StyleSheet, Text, View } from 'react-native'
import type { ChatTranscriptView, DraftModalState } from '@overlay/chat-core'
import { useChatTextSize } from '../../hooks/useChatTextSize'
import { useTheme } from '../../hooks/useTheme'
import { inAppRoute, OVERLAY_LINK_HOSTS } from '../../lib/incomingLinks'
import {
  createNativeTranscriptActionController,
  type NativeTranscriptActionKind,
  type NativeTranscriptActionControllerOptions,
  type NativeTranscriptError,
  type NativeTranscriptActionResult,
  type NativeTranscriptCommittedContext,
  type NativeTranscriptScope as NativeTranscriptScopeContract,
  type NativeTranscriptTrustedReplyTarget,
} from '../../lib/nativeChatTranscriptActions'
import { createNativeTranscriptDomSnapshot, MAX_NATIVE_TRANSCRIPT_DELIVERY_EPOCH, type NativeTranscriptDomSnapshot, type NativeTranscriptScrollIntent as NativeTranscriptScrollIntentContract } from '../../lib/nativeChatTranscriptProjection'
import { NO_TRANSCRIPT_PAGING, type TranscriptPageRequest, type TranscriptPaging } from '../../lib/transcriptPaging'
import { getNativeTranscriptCitationEntries, isNativeTranscriptResourceId } from '../../lib/nativeTranscriptCitations'
import { findTranscriptPicture, type TranscriptPictureSource } from '../../lib/transcriptPictures'
import { rememberItem } from '../../lib/openedItem'
import { NativeTranscriptResourceRegistry } from '../../lib/nativeTranscriptResources'
import { nativeTranscriptShareAdapters, shareNativeTranscriptText } from '../../lib/nativeTranscriptShareCache'
import { validateNativeMarkdownLink } from '../../lib/sharedMarkdownBridge'
import type { Theme } from '../../constants/theme'
import { agentBubbleColors } from '../../lib/agentBubbleColors'
import { T } from '../shell/primitives'
import { DraftReviewSheet } from './DraftReviewSheet'
import NativeSharedTranscript from './NativeSharedTranscript.dom'

export type TrustedReplyTarget = NativeTranscriptTrustedReplyTarget
export type NativeTranscriptScope = NativeTranscriptScopeContract
export type NativeTranscriptScrollIntent = NativeTranscriptScrollIntentContract
export type NativeTranscriptPublicModelLabel = { id: string; name: string }

export interface NativePersonalChatTranscriptProps {
  view: ChatTranscriptView
  paging?: TranscriptPaging
  workspaceId: string | null
  conversationId: string
  query: string
  scrollIntent: NativeTranscriptScrollIntent | null
  authorityActive: boolean
  publicModelLabels?: readonly NativeTranscriptPublicModelLabel[]
  onReply?: (target: TrustedReplyTarget, scope: NativeTranscriptScope) => void | Promise<void>
  /** Opens what can be done with a message. `at` is where on the screen. */
  onOpenMenu?: (target: TrustedReplyTarget, at: { x: number; y: number }, scope: NativeTranscriptScope) => void
  onJumpToReply?: (parentExchangeId: string, scope: NativeTranscriptScope) => void | Promise<void>
  onSaveDraft?: (editedDraft: DraftModalState, scope: NativeTranscriptScope) => void | Promise<void>
  onPage?: (request: TranscriptPageRequest) => void
  /** What to ask next, listed under the last reply. */
  nextQuestions?: readonly string[]
  onNextQuestion?: (text: string) => void
  /** Returns a picture ready to draw, from its address. */
  loadPicture?: (url: string, workspaceId: string) => Promise<string>
}

type TranscriptScopeIds = Pick<NativeTranscriptDomSnapshot, 'workspaceId' | 'conversationId' | 'mountNonce' | 'focusNonce'>

const NATIVE_TRANSCRIPT_READY_RETRY_LIMIT = 3
const NATIVE_TRANSCRIPT_READY_RETRY_DELAY_MS = 250
/** A page that ends again this soon is given a moment before the next one. */
const PAGE_RESTART_SOON_MS = 15_000
const PAGE_RESTART_WAIT_MS = 3_000
/** A new page that shows nothing by now ended without saying so. */
const PAGE_RESTART_READY_MS = 10_000
type NativeHostSession = {
  focusNonce: string
  controller: ReturnType<typeof createNativeTranscriptActionController>
}
type NativeDraftSession = {
  draftToken: string
  state: DraftModalState
  scope: NativeTranscriptScope
  controller: NativeHostSession['controller']
}
type InternalTranscriptRoute = { kind: 'files' } | { kind: 'file' | 'output' | 'memory'; id: string }
type InternalLinkResult = { kind: 'route'; route: InternalTranscriptRoute } | { kind: 'external'; url: string } | { kind: 'reject' }

const EMPTY_VIEW: ChatTranscriptView = { version: 1, exchanges: [] }

function opaqueId(): string {
  return Crypto.randomUUID().replace(/-/g, '_')
}

function sameScope(left: TranscriptScopeIds, right: TranscriptScopeIds): boolean {
  return left.workspaceId === right.workspaceId && left.conversationId === right.conversationId &&
    left.mountNonce === right.mountNonce && left.focusNonce === right.focusNonce
}

function canonicalHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '')
}

function classifyInternalTranscriptLink(value: string): InternalLinkResult {
  let parsed: URL
  try {
    if (value.length > 2_048 || /[\u0000-\u001f\u007f]/.test(value)) return { kind: 'reject' }
    parsed = new URL(value)
  } catch {
    return { kind: 'reject' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' || parsed.username || parsed.password) return { kind: 'reject' }
  const firstPartyHost = OVERLAY_LINK_HOSTS.has(canonicalHostname(parsed.hostname))
  if (!firstPartyHost) return { kind: 'external', url: parsed.toString() }
  if (parsed.port) return { kind: 'reject' }
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(parsed.pathname)
  } catch {
    return { kind: 'reject' }
  }
  if (/[\\\u0000-\u001f\u007f]/.test(decodedPath)) return { kind: 'reject' }
  const path = decodedPath.replace(/\/+$/, '') || '/'
  if (/(^|\/)(?:auth|oauth2?|callback|invite|invitation|invitations|connect|authorize|approval|approvals|approve|admin|api|billing|execute|delete|branch|retry|continue|action|actions|login|logout|sign-?in|sign-?up|register|password|reset|verify|verification|sso|consent|session|token)(?:\/|$)/i.test(path)) {
    return { kind: 'reject' }
  }
  const nativeResourcePath = path === '/files' || path.startsWith('/files/')
  if (parsed.protocol !== 'https:' && nativeResourcePath) return { kind: 'reject' }
  if (parsed.protocol === 'https:' && path === '/files') return { kind: 'route', route: { kind: 'files' } }
  const resource = /^\/files\/(file|output|memory)\/([A-Za-z0-9_-]{1,256})$/.exec(path)
  if (parsed.protocol === 'https:' && resource && isNativeTranscriptResourceId(resource[2])) {
    return { kind: 'route', route: { kind: resource[1] as 'file' | 'output' | 'memory', id: resource[2] } }
  }
  const publicUrl = new URL(parsed.toString())
  publicUrl.hostname = canonicalHostname(publicUrl.hostname)
  for (const key of [...publicUrl.searchParams.keys()]) {
    const normalizedKey = key.toLowerCase().replace(/[_-]/g, '')
    if (['workspace', 'workspaceid', 'organization', 'organizationid', 'auth', 'authorization', 'token', 'accesstoken', 'refreshtoken', 'code', 'state', 'session'].includes(normalizedKey)) {
      publicUrl.searchParams.delete(key)
    }
  }
  publicUrl.hash = ''
  return { kind: 'external', url: publicUrl.toString() }
}

function hasCurrentCitation(view: ChatTranscriptView, kind: 'file' | 'memory', sourceId: string): boolean {
  return view.exchanges.some((exchange) => exchange.responses.some((response) =>
    getNativeTranscriptCitationEntries(response.sourceCitations)
      .some(({ citation }) => citation.kind === kind && citation.sourceId === sourceId)))
}

/** Accepts only exchanges on screen here, so the web view can't name anything else. */
function readPageRequest(value: unknown, view: ChatTranscriptView): TranscriptPageRequest | null {
  const request = value as Partial<TranscriptPageRequest> | null
  if (!request || typeof request !== 'object' || !Array.isArray(request.near)) return null
  const load = (['older', 'newer', 'latest'] as const).find(kind => kind === request.load) ?? null
  const near = new Set<unknown>(request.near)
  return { near: view.exchanges.filter(({ id }) => near.has(id)).map(({ id }) => id), load }
}

function emptyActionResult(error: NativeTranscriptError): NativeTranscriptActionResult {
  return { ok: false, error }
}

function safeActionError(): Error {
  return new Error('Transcript action is no longer available')
}

export const NativePersonalChatTranscript = React.memo(function NativePersonalChatTranscript(props: NativePersonalChatTranscriptProps): React.ReactElement {
  const [page, setPage] = useState(0)
  const restartedAtRef = useRef(0)
  const pendingRestartRef = useRef<(() => void) | null>(null)
  useEffect(() => () => pendingRestartRef.current?.(), [])
  // iOS and Android can end the page that draws the chat, mostly to free memory. Reloading it brings back what the chat
  // held when it was opened, so a new page is made from what it holds now, once the app is in front.
  const onPageGone = useCallback(() => {
    if (pendingRestartRef.current) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const start = () => {
      if (timer !== null || AppState.currentState !== 'active') return
      timer = setTimeout(() => {
        stop()
        restartedAtRef.current = Date.now()
        setPage(current => current + 1)
      }, Date.now() - restartedAtRef.current < PAGE_RESTART_SOON_MS ? PAGE_RESTART_WAIT_MS : 0)
    }
    const subscription = AppState.addEventListener('change', start)
    const stop = () => {
      if (timer !== null) clearTimeout(timer)
      subscription.remove()
      pendingRestartRef.current = null
    }
    pendingRestartRef.current = stop
    start()
  }, [])
  const scopeKey = JSON.stringify([props.workspaceId, props.conversationId, page])
  return <NativePersonalChatTranscriptScope key={scopeKey} {...props} restarted={page > 0} onPageGone={onPageGone} />
})

function NativePersonalChatTranscriptScope({
  view,
  paging = NO_TRANSCRIPT_PAGING,
  workspaceId,
  conversationId,
  query,
  scrollIntent,
  authorityActive,
  publicModelLabels,
  onReply,
  onOpenMenu,
  onJumpToReply,
  onSaveDraft,
  onPage,
  nextQuestions,
  onNextQuestion,
  loadPicture,
  restarted,
  onPageGone,
}: NativePersonalChatTranscriptProps & { restarted: boolean; onPageGone: () => void }): React.ReactElement {
  const { theme, isDark } = useTheme()
  const textSize = useChatTextSize()
  const router = useRouter()
  const [mountNonce] = useState(opaqueId)
  const [focusNonce, setFocusNonce] = useState(() => `${mountNonce}_focus_0`)
  const [session, setSession] = useState<NativeHostSession | null>(null)
  const [readyFocusNonce, setReadyFocusNonce] = useState<string | null>(null)
  const [snapshotRefreshEpoch, setSnapshotRefreshEpoch] = useState(0)
  const [sharingFocusNonce, setSharingFocusNonce] = useState<string | null>(null)
  const [resourceVersion, setResourceVersion] = useState(0)
  const [draftSession, setDraftSession] = useState<NativeDraftSession | null>(null)
  const [savingDraftToken, setSavingDraftToken] = useState<string | null>(null)
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null)
  const [appActive, setAppActive] = useState(AppState.currentState === 'active')
  const [navigationFocused, setNavigationFocused] = useState(false)
  const surfaceRef = useRef<View>(null)
  const mountedRef = useRef(true)
  const focusEpochRef = useRef(0)
  const appActiveRef = useRef(AppState.currentState === 'active')
  const authorityActiveRef = useRef(authorityActive)
  const navigationFocusedRef = useRef(false)
  const readyFocusNonceRef = useRef<string | null>(null)
  const sessionRef = useRef<NativeHostSession | null>(null)
  const contextRef = useRef<NativeTranscriptCommittedContext | null>(null)
  const draftRef = useRef<NativeDraftSession | null>(null)
  const pendingDraftTokenRef = useRef<string | null>(null)
  const callbacksRef = useRef({ onReply, onOpenMenu, onJumpToReply, onSaveDraft, onPage, loadPicture })
  const [resourceRegistry] = useState(() => new NativeTranscriptResourceRegistry(opaqueId))

  useLayoutEffect(() => {
    authorityActiveRef.current = authorityActive
    callbacksRef.current = { onReply, onOpenMenu, onJumpToReply, onSaveDraft, onPage, loadPicture }
  }, [authorityActive, loadPicture, onJumpToReply, onOpenMenu, onPage, onReply, onSaveDraft])

  useLayoutEffect(() => {
    const changed = resourceRegistry.commitView(view)
    if (!changed) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- rerender projection only after the committed resource registry changes
    setResourceVersion((value) => value + 1)
  }, [resourceRegistry, view])

  const retireSession = useCallback((target: NativeHostSession | null, updateState = true) => {
    const retiringCurrentSession = !target || sessionRef.current === target
    target?.controller.invalidate()
    if (!target || sessionRef.current === target) sessionRef.current = null
    if (!target || contextRef.current?.focusNonce === target.focusNonce) contextRef.current = null
    const draft = draftRef.current
    if (draft && (!target || draft.controller === target.controller)) {
      draft.controller.cancelDraft(draft.draftToken)
      draftRef.current = null
      pendingDraftTokenRef.current = null
      if (updateState) {
        setDraftSession(null)
        setSavingDraftToken(null)
        setDraftSaveError(null)
      }
    }
    if (updateState && retiringCurrentSession) {
      readyFocusNonceRef.current = null
      setReadyFocusNonce(null)
      setSharingFocusNonce(null)
      setSession((current) => !target || current === target ? null : current)
    }
  }, [])

  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      retireSession(sessionRef.current, false)
      contextRef.current = null
    }
  }, [retireSession])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const active = nextState === 'active'
      appActiveRef.current = active
      if (!active) retireSession(sessionRef.current)
      setAppActive(active)
    })
    return () => subscription.remove()
  }, [retireSession])

  useLayoutEffect(() => {
    if (authorityActive) return
    retireSession(sessionRef.current)
    contextRef.current = null
  }, [authorityActive, retireSession])

  const navigateResource = useCallback((_kind: 'file' | 'output', id: string) => {
    if (!isNativeTranscriptResourceId(id)) throw safeActionError()
    // What an agent made is a file like any other.
    router.push({ pathname: '/file/[id]', params: { id } })
  }, [router])

  const openTranscriptUrl = useCallback(async (value: string, scope: NativeTranscriptScope): Promise<void> => {
    const safeUrl = validateNativeMarkdownLink(value)
    if (!safeUrl || !scope.isCurrent()) throw safeActionError()
    // A link to one file or note opens its page, which checks for itself that it may be read.
    const file = inAppRoute(safeUrl)
    if (file && /^\/(?:file|note)\//.test(file)) {
      router.push(file as Href)
      return
    }
    const classification = classifyInternalTranscriptLink(safeUrl)
    if (classification.kind === 'reject') throw safeActionError()
    if (classification.kind === 'external') {
      if (typeof WebBrowser.openBrowserAsync !== 'function') throw safeActionError()
      await WebBrowser.openBrowserAsync(classification.url)
      return
    }
    const currentView = contextRef.current?.view
    if (!currentView) throw safeActionError()
    const { route } = classification
    if (route.kind === 'files') {
      router.push('/(tabs)/files')
      return
    }
    if (route.kind === 'file' && resourceRegistry.hasCurrent('file', route.id)) {
      navigateResource('file', route.id)
      return
    }
    if (route.kind === 'output' && resourceRegistry.hasCurrent('output', route.id)) {
      navigateResource('output', route.id)
      return
    }
    if (route.kind === 'memory' && hasCurrentCitation(currentView, 'memory', route.id)) {
      router.push({ pathname: '/(tabs)/files/memory/[id]', params: { id: route.id } })
      return
    }
    throw safeActionError()
  }, [navigateResource, resourceRegistry, router])

  const buildControllerOptions = useCallback((): NativeTranscriptActionControllerOptions => ({
    getContext: () => contextRef.current,
    createDraftToken: opaqueId,
    handlers: {
      copyText: async (text, scope) => {
        if (!scope.isCurrent() || typeof Clipboard.setStringAsync !== 'function') throw safeActionError()
        await Clipboard.setStringAsync(text)
      },
      downloadText: async (filename, text, scope) => {
        if (!scope.isCurrent()) throw safeActionError()
        await shareNativeTranscriptText({ filename, text, isCurrent: scope.isCurrent, adapters: nativeTranscriptShareAdapters })
      },
      openLink: async (url, scope) => {
        if (!scope.isCurrent()) throw safeActionError()
        await openTranscriptUrl(url, scope)
      },
      reply: async (target, scope) => {
        const callback = callbacksRef.current.onReply
        if (!scope.isCurrent() || !callback) throw safeActionError()
        await callback(target, scope)
      },
      openMenu: async (target, at, scope) => {
        const callback = callbacksRef.current.onOpenMenu
        const surface = surfaceRef.current
        if (!scope.isCurrent() || !callback || !surface) throw safeActionError()
        surface.measureInWindow((left, top) => { if (scope.isCurrent()) callback(target, { x: left + at.x, y: top + at.y }, scope) })
      },
      jumpToReply: async (parentExchangeId, scope) => {
        const callback = callbacksRef.current.onJumpToReply
        if (!scope.isCurrent() || !callback) throw safeActionError()
        await callback(parentExchangeId, scope)
      },
      openAsset: async (asset, scope) => {
        if (!scope.isCurrent()) throw safeActionError()
        const current = resourceRegistry.resolveCurrent(asset.handle, asset.exchangeId)
        if (!current || current.resourceId !== asset.resourceId || current.resourceKind !== asset.resourceKind) throw safeActionError()
        navigateResource(current.resourceKind, current.resourceId)
      },
      openSource: async (source, scope) => {
        if (!scope.isCurrent()) throw safeActionError()
        if (source.sourceKind === 'url') {
          const safeUrl = validateNativeMarkdownLink(source.url)
          if (!safeUrl) throw safeActionError()
          await openTranscriptUrl(safeUrl, scope)
          return
        }
        if (!isNativeTranscriptResourceId(source.sourceId) || !resourceRegistry.hasCurrent('file', source.sourceId)) throw safeActionError()
        navigateResource('file', source.sourceId)
      },
      openCitation: async (citation, scope) => {
        if (!scope.isCurrent()) throw safeActionError()
        const currentView = contextRef.current?.view
        if (!currentView || !hasCurrentCitation(currentView, citation.kind, citation.sourceId)) throw safeActionError()
        if (citation.kind === 'file') {
          if (!resourceRegistry.hasCurrent('file', citation.sourceId)) throw safeActionError()
          navigateResource('file', citation.sourceId)
        } else {
          router.push({ pathname: '/(tabs)/files/memory/[id]', params: { id: citation.sourceId } })
        }
      },
      openDraft: async (draft, scope, draftToken) => {
        const current = sessionRef.current
        if (!scope.isCurrent() || !current) throw safeActionError()
        const nextDraft = { draftToken, state: draft, scope, controller: current.controller }
        draftRef.current = nextDraft
        setDraftSession(nextDraft)
        setDraftSaveError(null)
      },
      saveDraft: async (draft, scope) => {
        const callback = callbacksRef.current.onSaveDraft
        if (!scope.isCurrent() || !callback) throw safeActionError()
        await callback(draft, scope)
      },
      dismissKeyboard: (scope) => {
        if (!scope.isCurrent()) throw safeActionError()
        Keyboard.dismiss()
      },
    },
  }), [navigateResource, openTranscriptUrl, resourceRegistry, router])

  useFocusEffect(useCallback(() => {
    if (!authorityActiveRef.current || !appActiveRef.current) return undefined
    navigationFocusedRef.current = true
    setNavigationFocused(true)
    const nextFocusNonce = `${mountNonce}_focus_${++focusEpochRef.current}`
    const controller = createNativeTranscriptActionController(buildControllerOptions())
    const nextSession = { focusNonce: nextFocusNonce, controller }
    sessionRef.current = nextSession
    setSession(nextSession)
    setFocusNonce(nextFocusNonce)
    readyFocusNonceRef.current = null
    setReadyFocusNonce(null)
    setSharingFocusNonce(null)
    setDraftSession(null)
    setDraftSaveError(null)
    const isCurrentSession = () => sessionRef.current === nextSession && authorityActiveRef.current &&
      appActiveRef.current && navigationFocusedRef.current
    void nativeTranscriptShareAdapters.isAvailable().then((available) => {
      if (isCurrentSession() && available) setSharingFocusNonce(nextFocusNonce)
    }).catch(() => {
      if (isCurrentSession()) setSharingFocusNonce(null)
    })
    return () => {
      navigationFocusedRef.current = false
      setNavigationFocused(false)
      retireSession(nextSession)
    }
  }, [appActive, authorityActive, buildControllerOptions, mountNonce, retireSession]))

  const onAction = useCallback((request: Parameters<NativeHostSession['controller']['dispatch']>[0]) => {
    const current = sessionRef.current
    return mountedRef.current && current ? current.controller.dispatch(request) : Promise.resolve(emptyActionResult('stale-scope'))
  }, [])

  const onPageRequest = useCallback(async (scope: TranscriptScopeIds, value: unknown) => {
    const context = contextRef.current
    if (!mountedRef.current || !context?.focused || !scope || !sameScope(scope, context)) return
    const request = readPageRequest(value, context.view)
    if (request) callbacksRef.current.onPage?.(request)
  }, [])

  /** Looks the picture up among what is on screen, so the web view can't name an address of its own. */
  const requestedPicture = useCallback((scope: TranscriptScopeIds, value: unknown): TranscriptPictureSource | null => {
    const context = contextRef.current
    if (!mountedRef.current || !context?.focused || !context.workspaceId || !scope || !sameScope(scope, context)) return null
    const { exchangeId, key } = (value && typeof value === 'object' ? value : {}) as { exchangeId?: unknown; key?: unknown }
    if (typeof exchangeId === 'string' && typeof key === 'string' && key.startsWith('output-')) {
      const output = resourceRegistry.resolveCurrent(key.slice('output-'.length), exchangeId)
      return output?.resourceKind === 'output' && output.previewable
        ? { url: `/api/v1/files/${encodeURIComponent(output.resourceId)}/content`, name: output.label }
        : null
    }
    return findTranscriptPicture(context.view, value)
  }, [resourceRegistry])
  const onLoadPicture = useCallback(async (scope: TranscriptScopeIds, value: unknown): Promise<string | null> => {
    const picture = requestedPicture(scope, value)
    const load = callbacksRef.current.loadPicture
    if (!picture || !load || !scope.workspaceId) return null
    return load(picture.url, scope.workspaceId).catch(() => null)
  }, [requestedPicture])
  const onOpenPicture = useCallback(async (scope: TranscriptScopeIds, value: unknown) => {
    const picture = requestedPicture(scope, value)
    if (picture) router.push({ pathname: '/photo', params: { item: rememberItem(picture) } })
  }, [requestedPicture, router])

  const onReady = useCallback((scope: TranscriptScopeIds) => {
    if (!mountedRef.current) return
    const context = contextRef.current
    const current = sessionRef.current
    if (!context || !current || !context.focused) return
    const currentScope = { workspaceId: context.workspaceId, conversationId: context.conversationId, mountNonce: context.mountNonce, focusNonce: context.focusNonce }
    if (!sameScope(scope, currentScope) || current.focusNonce !== scope.focusNonce) {
      const sameMountedConversation = scope.workspaceId === currentScope.workspaceId &&
        scope.conversationId === currentScope.conversationId && scope.mountNonce === currentScope.mountNonce &&
        current.focusNonce === context.focusNonce && authorityActiveRef.current && appActiveRef.current && navigationFocusedRef.current
      if (sameMountedConversation && scope.focusNonce !== currentScope.focusNonce && readyFocusNonceRef.current !== currentScope.focusNonce) {
        readyFocusNonceRef.current = null
        setReadyFocusNonce(null)
        setSnapshotRefreshEpoch(epoch => (epoch + 1) % (MAX_NATIVE_TRANSCRIPT_DELIVERY_EPOCH + 1))
      }
      return
    }
    readyFocusNonceRef.current = scope.focusNonce
    setReadyFocusNonce(scope.focusNonce)
  }, [])

  const nextQuestionsRef = useRef({ nextQuestions, onNextQuestion })
  useLayoutEffect(() => { nextQuestionsRef.current = { nextQuestions, onNextQuestion } }, [nextQuestions, onNextQuestion])
  /** Looked up here, so the web view can't put words of its own in the box. */
  const pickNextQuestion = useCallback(async (index: unknown) => {
    const text = typeof index === 'number' ? nextQuestionsRef.current.nextQuestions?.[index] : undefined
    if (text && mountedRef.current && authorityActiveRef.current) nextQuestionsRef.current.onNextQuestion?.(text)
  }, [])

  const onDraftClose = useCallback(() => {
    const current = draftRef.current
    if (current) current.controller.cancelDraft(current.draftToken)
    draftRef.current = null
    setDraftSession(null)
    setSavingDraftToken(null)
    pendingDraftTokenRef.current = null
    setDraftSaveError(null)
  }, [])

  const onDraftSave = useCallback(async (editedDraft: DraftModalState) => {
    const current = draftRef.current
    if (!current || pendingDraftTokenRef.current === current.draftToken || !current.scope.isCurrent()) return
    pendingDraftTokenRef.current = current.draftToken
    setSavingDraftToken(current.draftToken)
    setDraftSaveError(null)
    const result = await current.controller.saveDraft(current.draftToken, editedDraft)
    if (draftRef.current !== current) return
    if (result.ok) {
      draftRef.current = null
      setDraftSession(null)
      setDraftSaveError(null)
    } else if (result.error === 'stale-scope' || result.error === 'unfocused' || result.error === 'unknown-target') {
      onDraftClose()
    } else {
      setDraftSaveError('Unable to save this draft. Please try again.')
    }
    pendingDraftTokenRef.current = null
    setSavingDraftToken(null)
  }, [onDraftClose])

  const effectiveView = authorityActive ? view : EMPTY_VIEW
  const assets = useMemo(() => resourceRegistry.currentAssets(), [resourceRegistry, resourceVersion])
  const active = Boolean(authorityActive && appActive && navigationFocused && session && session.focusNonce === focusNonce)
  const supportedActions = useMemo(() => {
    if (!active) return []
    const actions: NativeTranscriptActionKind[] = []
    if (typeof Clipboard.setStringAsync === 'function') actions.push('copy')
    if (typeof WebBrowser.openBrowserAsync === 'function') actions.push('open-link')
    if (typeof Keyboard.dismiss === 'function') actions.push('keyboard-dismiss')
    if (assets.some((asset) => asset.previewable === true)) actions.push('open-asset')
    if (view.exchanges.some((exchange) => exchange.responses.some((response) => response.sources.length > 0))) actions.push('open-source')
    if (view.exchanges.some((exchange) => exchange.responses.some((response) => getNativeTranscriptCitationEntries(response.sourceCitations).length > 0))) actions.push('open-citation')
    if (onReply) actions.push('reply')
    if (onOpenMenu) actions.push('open-menu')
    if (onJumpToReply) actions.push('jump-to-reply')
    if (onSaveDraft) actions.push('open-draft')
    if (sharingFocusNonce === focusNonce) actions.push('download-text')
    return actions
  }, [active, assets, focusNonce, onJumpToReply, onOpenMenu, onReply, onSaveDraft, sharingFocusNonce, view])

  useLayoutEffect(() => {
    if (!active) {
      contextRef.current = null
      return
    }
    contextRef.current = {
      workspaceId,
      conversationId,
      mountNonce,
      focusNonce,
      focused: true,
      mounted: true,
      allowedActions: supportedActions,
      view,
      partial: paging.hasOlder || paging.gapAfterId !== null,
      assets: resourceRegistry.currentAssets(),
    }
  }, [active, conversationId, focusNonce, mountNonce, paging, resourceRegistry, resourceVersion, supportedActions, view, workspaceId])

  const snapshot = useMemo(() => ({
    ...createNativeTranscriptDomSnapshot({
      workspaceId: authorityActive ? workspaceId : null,
      conversationId,
      mountNonce,
      focusNonce,
      theme: isDark ? 'dark' : 'light',
      view: effectiveView,
      supportedActions,
      publicModelLabels: authorityActive ? publicModelLabels : [],
      query: authorityActive ? query : '',
      paging: authorityActive ? {
        hasOlder: paging.hasOlder, loadingOlder: paging.loadingOlder, loadingGap: paging.loadingGap,
        gapAfterExchangeId: paging.gapAfterId,
      } : undefined,
      scrollIntent: authorityActive ? scrollIntent : null,
      assets: authorityActive ? assets : [],
      deliveryEpoch: snapshotRefreshEpoch,
    }),
  }), [assets, authorityActive, conversationId, effectiveView, focusNonce, isDark, mountNonce, paging, publicModelLabels, query, scrollIntent, snapshotRefreshEpoch, supportedActions, workspaceId])
  const ready = active && readyFocusNonce === focusNonce
  useEffect(() => {
    if (!active || ready) return
    let retries = 0
    let timeout: ReturnType<typeof setTimeout> | null = null
    const isCurrentScope = () => {
      const context = contextRef.current
      return mountedRef.current && authorityActiveRef.current && appActiveRef.current && navigationFocusedRef.current &&
        sessionRef.current?.focusNonce === focusNonce && context?.focused === true && context.focusNonce === focusNonce &&
        readyFocusNonceRef.current !== focusNonce
    }
    const scheduleRetry = () => {
      if (retries >= NATIVE_TRANSCRIPT_READY_RETRY_LIMIT || !isCurrentScope()) return
      timeout = setTimeout(() => {
        timeout = null
        if (retries >= NATIVE_TRANSCRIPT_READY_RETRY_LIMIT || !isCurrentScope()) return
        retries += 1
        setSnapshotRefreshEpoch(epoch => (epoch + 1) % (MAX_NATIVE_TRANSCRIPT_DELIVERY_EPOCH + 1))
        scheduleRetry()
      }, NATIVE_TRANSCRIPT_READY_RETRY_DELAY_MS)
    }
    scheduleRetry()
    return () => { if (timeout !== null) clearTimeout(timeout) }
  }, [active, focusNonce, ready])
  useEffect(() => {
    if (!restarted || !active || ready) return
    const timeout = setTimeout(onPageGone, PAGE_RESTART_READY_MS)
    return () => clearTimeout(timeout)
  }, [active, onPageGone, ready, restarted])
  // A chat's first message shows the moment it is sent, not after the transcript has loaded.
  const first = effectiveView.exchanges.length === 1 && !paging.hasOlder ? effectiveView.exchanges[0] : null
  const opening = first?.user.text && first.status !== 'completed' && !first.user.images.length ? first.user : null
  const domOptions = useMemo(() => ({
    style: { flex: 1, backgroundColor: theme.background },
    onContentProcessDidTerminate: onPageGone,
    onRenderProcessGone: onPageGone,
  }), [onPageGone, theme.background])

  return (
    <View ref={surfaceRef} collapsable={false} style={[styles.surface, { backgroundColor: theme.background }]}>
      <NativeSharedTranscript
        key={`${mountNonce}:${conversationId}`}
        dom={domOptions}
        snapshot={snapshot}
        textSize={textSize}
        onAction={onAction}
        onReady={onReady}
        onPage={onPageRequest}
        onLoadPicture={loadPicture ? onLoadPicture : undefined}
        onOpenPicture={onOpenPicture}
        onDragDown={dismissKeyboard}
        nextQuestions={nextQuestions}
        onNextQuestion={pickNextQuestion}
      />
      {!ready ? (
        <View pointerEvents="auto" style={[styles.cover, { backgroundColor: theme.background }]}>
          {!(authorityActive && appActive && navigationFocused) ? null
            : opening ? <OpeningMessage text={opening.text} at={opening.createdAt} theme={theme} dark={isDark} />
              : <TranscriptSkeleton style={{ alignSelf: 'stretch' }} />}
        </View>
      ) : null}
      <DraftReviewSheet
        state={draftSession?.state ?? null}
        saving={savingDraftToken !== null}
        saveError={draftSaveError ?? undefined}
        onClose={onDraftClose}
        onSave={(state) => { void onDraftSave(state) }}
      />
    </View>
  )
}

/** The first message of a chat, exactly where the transcript will draw it. */
function OpeningMessage({ text, at, theme, dark }: { text: string; at?: number; theme: Theme; dark: boolean }) {
  const colors = agentBubbleColors({}, dark)
  const size = useChatTextSize()
  const [now] = useState(Date.now)
  return (
    <View style={styles.opening}>
      <T style={{ alignSelf: 'center', color: theme.muted, fontSize: 12.5, lineHeight: 18 }}>
        {new Date(at ?? now).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
      </T>
      <View style={[styles.openingBubble, { backgroundColor: colors.background }]}>
        <T style={{ color: colors.text, fontSize: size, lineHeight: size * 1.47 }}>{text}</T>
      </View>
    </View>
  )
}

/** Closes the keyboard when the reader drags the transcript down. */
const dismissKeyboard = async () => { Keyboard.dismiss() }

const styles = StyleSheet.create({
  surface: { flex: 1, minHeight: 0, overflow: 'hidden' },
  opening: { flex: 1, alignSelf: 'stretch', paddingTop: 20, paddingHorizontal: 12, gap: 9 },
  openingBubble: { alignSelf: 'flex-end', maxWidth: '92%', borderRadius: 21, borderCurve: 'continuous', paddingHorizontal: 15, paddingVertical: 10 },
  cover: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 2 },
})
