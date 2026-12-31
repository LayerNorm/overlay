import React, { createContext, useContext, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import type { FunctionReturnType } from 'convex/server'
import { describeToolApproval, type GeneratedQuestionnaireData, type GeneratedUiPart } from '@overlay/chat-core'
import { selectedQuestionnaireChoices, toggleQuestionnaireChoice } from '../../../../packages/overlay-ui/src/components/primitives/questionnaire-draft'
import type { Theme } from '../../constants/theme'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useChatTextSize } from '../../hooks/useChatTextSize'
import { useFileImageSource } from '../../hooks/useFileImageSource'
import { useLiveResource } from '../../hooks/useLiveResource'
import { hapticImpact, hapticSelect } from '../../lib/haptics'
import { fileIdFromUrl, fileSymbol, fileTypeLabel } from '../../lib/fileKinds'
import { rememberItem } from '../../lib/openedItem'
import { api } from '../../services/convexClient'
import { T } from '../shell/primitives'
import { Holdable, type Hold } from './bubbles'
import { errorText } from '../../lib/errorText'

/** What an agent hands you in a conversation: something to decide, open, send or connect. */

export const CARD_WIDTH = 326

export function Card({ children, theme }: { children: React.ReactNode; theme: Theme }) {
  return (
    <View style={{ width: CARD_WIDTH, maxWidth: '100%', padding: 15, gap: 12, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}>
      {children}
    </View>
  )
}

/** The white (or lifted, in dark) surface inside a card. */
export function cardInset(dark: boolean): string {
  return dark ? '#2a2a2f' : '#ffffff'
}

export function CardButton({ label, onPress, dark, theme, primary = false, busy = false, disabled = false }: {
  label: string
  onPress: () => void
  dark: boolean
  theme: Theme
  primary?: boolean
  busy?: boolean
  disabled?: boolean
}) {
  const text = primary ? (dark ? '#f5f5f5' : '#ffffff') : theme.foreground
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={() => {
        hapticImpact()
        onPress()
      }}
      style={({ pressed }) => ({
        height: 44,
        minWidth: 76,
        paddingHorizontal: 18,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? (dark ? '#4b4b54' : '#0a0a0a') : cardInset(dark),
        opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
      })}
    >
      {busy ? <ActivityIndicator size="small" color={text as string} /> : (
        <T style={{ color: text, fontSize: 15.5, fontFamily: 'GeistMedium' }}>{label}</T>
      )}
    </Pressable>
  )
}

function Settled({ text, theme }: { text: string; theme: Theme }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 28 }}>
      <Image alt="" source="sf:checkmark" style={{ width: 14, height: 14 }} contentFit="contain" tintColor={theme.muted as string} />
      <T style={{ color: theme.muted, fontSize: 15 }}>{text}</T>
    </View>
  )
}

/** An agent asking before it does something: what it wants to do in plain words, the exact details, and two buttons. */
export function ApprovalCard({ requests, canRespond, onDecide, theme, dark }: {
  requests: readonly { approvalId: string; toolName: string; input: unknown }[]
  canRespond: boolean
  onDecide: (approved: boolean) => Promise<unknown>
  theme: Theme
  dark: boolean
}) {
  const size = useChatTextSize()
  const [state, setState] = useState<'idle' | 'allowing' | 'declining' | 'allowed' | 'declined'>('idle')
  const [error, setError] = useState('')
  const busy = state === 'allowing' || state === 'declining'
  async function decide(approved: boolean) {
    if (busy) return
    setState(approved ? 'allowing' : 'declining')
    setError('')
    try {
      await onDecide(approved)
      setState(approved ? 'allowed' : 'declined')
    } catch (reason) {
      setState('idle')
      setError(errorText(reason, 'Could not send your answer. Try again.'))
    }
  }
  return (
    <Card theme={theme}>
      {requests.map((request) => {
        const description = describeToolApproval(request.toolName, request.input)
        return (
          <View key={request.approvalId} style={{ gap: 8 }}>
            <T style={{ color: theme.foreground, fontSize: size, lineHeight: Math.round(size * 1.36), fontFamily: 'GeistMedium' }}>
              {`${description.title}?`}
            </T>
            {description.code !== undefined || description.program || description.details.length ? (
              // Everything the action will receive stays visible: nothing is approved unseen.
              <View style={{ borderRadius: 16, borderCurve: 'continuous', padding: 12, gap: 8, backgroundColor: cardInset(dark) }}>
                {description.code !== undefined ? <Code text={description.code} theme={theme} /> : null}
                {description.program ? <Code text={description.program.source} theme={theme} /> : null}
                {description.details.map((detail) => (
                  <View key={detail.label} style={{ gap: 1 }}>
                    <T style={{ color: theme.muted, fontSize: 13 }}>{detail.label}</T>
                    <T selectable style={{ color: theme.foreground, fontSize: 15, lineHeight: 21 }}>{detail.value}</T>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        )
      })}
      {error ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14 }}>{error}</T> : null}
      {state === 'allowed' || state === 'declined' ? (
        <Settled text={state === 'allowed' ? 'You said yes' : 'You said no'} theme={theme} />
      ) : canRespond ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <CardButton primary label="Yes, go ahead" busy={state === 'allowing'} disabled={state === 'declining'} onPress={() => void decide(true)} dark={dark} theme={theme} />
          <CardButton label="No" busy={state === 'declining'} disabled={state === 'allowing'} onPress={() => void decide(false)} dark={dark} theme={theme} />
        </View>
      ) : (
        <T style={{ color: theme.muted, fontSize: 14 }}>Waiting for the person who asked.</T>
      )}
    </Card>
  )
}

function Code({ text, theme }: { text: string; theme: Theme }) {
  return <T selectable style={{ color: theme.foreground, fontFamily: 'Menlo', fontSize: 13, lineHeight: 19 }}>{text}</T>
}

/** A file in a conversation. Tapping it opens the file on its own page. */
export function FileCard({ name, detail, symbol, onPress, hold, theme, dark }: {
  name: string
  detail: string
  symbol: string
  onPress?: () => void
  hold?: Hold
  theme: Theme
  dark: boolean
}) {
  return (
    <Holdable hold={hold} radius={19} style={{ maxWidth: 310 }}>
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`${name}, ${detail}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 10,
        paddingLeft: 10,
        paddingRight: 16,
        borderRadius: 19,
        borderCurve: 'continuous',
        backgroundColor: pressed ? theme.border : theme.surfaceSubtle,
      })}
    >
      <View style={{ width: 40, height: 40, borderRadius: 12, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: cardInset(dark) }}>
        <Image alt="" source={`sf:${symbol}`} style={{ width: 19, height: 19 }} contentFit="contain" tintColor={theme.foreground as string} />
      </View>
      <View style={{ flexShrink: 1 }}>
        <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 15, lineHeight: 20, fontFamily: 'GeistMedium' }}>{name}</T>
        <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13, lineHeight: 17 }}>{detail}</T>
      </View>
    </Pressable>
    </Holdable>
  )
}

type FileSummary = NonNullable<FunctionReturnType<typeof api.files.browse.summariesByIds>>[number]

/** The files a reply made or sent, each opening its own page. Pictures show as pictures. */
export function FileCards({ ids, workspaceId, mine = false, hold, theme, dark }: {
  ids: readonly string[]
  workspaceId: string | null
  mine?: boolean
  hold?: Hold
  theme: Theme
  dark: boolean
}) {
  const router = useRouter()
  const files = useLiveResource(api.files.browse.summariesByIds, workspaceId && ids.length ? { workspaceId, ids: [...ids] } : null)
  if (!files.data?.length) return null
  return (
    <View style={{ gap: 4, alignItems: mine ? 'flex-end' : 'flex-start' }}>
      {files.data.map((file: FileSummary) => {
        const open = () => router.push({ pathname: '/file/[id]', params: { id: file._id } })
        return file.mimeType?.startsWith('image/') && file.downloadUrl ? (
          <MessageImage key={file._id} url={file.downloadUrl} name={file.name} onPress={open} hold={hold} theme={theme} />
        ) : (
          <FileCard key={file._id} name={file.name} detail={fileTypeLabel(file)} symbol={fileSymbol(file)} onPress={open} hold={hold} theme={theme} dark={dark} />
        )
      })}
    </View>
  )
}

/** A file an agent put in its reply by address: it opens on its own page. */
export function LinkedFile({ url, mediaType, hold, theme, dark }: { url: string; mediaType?: string; hold?: Hold; theme: Theme; dark: boolean }) {
  const router = useRouter()
  const { activeWorkspaceId } = useWorkspace()
  const id = fileIdFromUrl(url)
  if (id) return <FileCards ids={[id]} workspaceId={activeWorkspaceId} hold={hold} theme={theme} dark={dark} />
  const name = decodeURIComponentSafe(url.split(/[?#]/)[0]!.split('/').pop() ?? '') || 'File'
  const file = { name, mimeType: mediaType }
  return <FileCard name={name} detail={fileTypeLabel(file)} symbol={fileSymbol(file)} hold={hold} theme={theme} dark={dark}
    onPress={() => router.push({ pathname: '/photo', params: { item: rememberItem({ url, name, mimeType: mediaType || 'application/octet-stream' }) } })} />
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** A picture in a conversation, in its own shape. Tapping it fills the screen. */
export function MessageImage({ url, name, onPress, hold, theme, small = false }: {
  url: string
  name?: string
  onPress?: () => void
  hold?: Hold
  theme: Theme
  /** One of several, drawn as an even square. */
  small?: boolean
}) {
  const router = useRouter()
  const source = useFileImageSource(url)
  const [ratio, setRatio] = useState(1)
  // A renewed sign-in is a new source, and gets another try.
  const [failed, setFailed] = useState<typeof source>()
  if (!source || failed === source) return null
  const width = small ? 146 : ratio >= 1.15 ? 296 : 230
  const height = small ? 146 : Math.min(330, Math.max(150, width / ratio))
  const id = fileIdFromUrl(url)
  return (
    <Holdable hold={hold} radius={22}>
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={name || 'Photo'}
      onPress={onPress ?? (() => id
        ? router.push({ pathname: '/file/[id]', params: { id } })
        : router.push({ pathname: '/photo', params: { item: rememberItem({ url, name: name ?? 'Photo' }) } }))}
      style={({ pressed }) => ({ width, height, borderRadius: 22, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.surfaceSubtle, opacity: pressed ? 0.88 : 1 })}
    >
      <Image
        alt={name || 'Photo'}
        source={source}
        style={{ width: '100%', height: '100%' }}
        contentFit="cover"
        transition={140}
        onLoad={({ source: loaded }) => { if (loaded.width && loaded.height) setRatio(loaded.width / loaded.height) }}
        onError={() => setFailed(source)}
      />
    </Pressable>
    </Holdable>
  )
}

/** What is being written, for a question whose answers fill the message box. Nothing is sent by picking one. */
export const WritingContext = createContext<{ text: string; write: (text: string) => void } | null>(null)

/** A question an agent asked on the way, with answers to pick from. */
function SuggestedAnswers({ data, theme, dark }: { data: GeneratedQuestionnaireData; theme: Theme; dark: boolean }) {
  const size = useChatTextSize()
  const writing = useContext(WritingContext)
  const picked = selectedQuestionnaireChoices(writing?.text ?? '', data.choices)
  return (
    <Card theme={theme}>
      <T style={{ color: theme.foreground, fontSize: size, lineHeight: Math.round(size * 1.36), fontFamily: 'GeistMedium' }}>{data.prompt}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {data.choices.map((choice) => {
          const on = picked.includes(choice.id)
          return (
            <Pressable
              key={choice.id}
              accessibilityRole={data.multiple ? 'checkbox' : 'radio'}
              accessibilityLabel={choice.label}
              accessibilityState={{ checked: on, disabled: !writing }}
              disabled={!writing}
              onPress={() => {
                hapticSelect()
                writing?.write(toggleQuestionnaireChoice(writing.text, data.choices, choice.id, data.multiple))
              }}
              style={({ pressed }) => ({ minHeight: 44, maxWidth: '100%', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, justifyContent: 'center', backgroundColor: on ? (dark ? '#4b4b54' : '#0a0a0a') : cardInset(dark), opacity: pressed ? 0.75 : 1 })}
            >
              <T style={{ color: on ? '#ffffff' : theme.foreground, fontSize: 16, lineHeight: 22 }}>{choice.label}</T>
            </Pressable>
          )
        })}
      </View>
    </Card>
  )
}

/** Something an agent wrote for you to use: a draft, an email, or an app to connect. */
export function GeneratedCard({ part, theme, dark }: { part: GeneratedUiPart; theme: Theme; dark: boolean }) {
  const size = useChatTextSize()
  const [copied, setCopied] = useState(false)
  const data = part.data
  const body = { color: theme.foreground, fontSize: size, lineHeight: Math.round(size * 1.4) }
  const title = { color: theme.foreground, fontSize: size, lineHeight: Math.round(size * 1.36), fontFamily: 'GeistMedium' }
  const copy = (text: string) => {
    void Clipboard.setStringAsync(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }
  if (data.kind === 'questionnaire') return <SuggestedAnswers data={data} theme={theme} dark={dark} />
  if (data.kind === 'connector.connect') {
    return (
      <Card theme={theme}>
        <T style={title}>{data.connected ? `${data.serviceName} is connected` : `Connect ${data.serviceName}`}</T>
        {data.description ? <T style={{ ...body, color: theme.muted }}>{data.description}</T> : null}
        {data.connected ? <Settled text="Connected" theme={theme} /> : data.connectUrl ? (
          <View style={{ flexDirection: 'row' }}>
            <CardButton primary label="Connect" onPress={() => void Linking.openURL(data.connectUrl!).catch(() => undefined)} dark={dark} theme={theme} />
          </View>
        ) : null}
      </Card>
    )
  }
  const email = data.kind === 'draft.email' ? data : null
  const inset = { borderRadius: 16, borderCurve: 'continuous' as const, backgroundColor: cardInset(dark), padding: 13, gap: 8 }
  return (
    <Card theme={theme}>
      <View style={inset}>
        {email ? (
          <View style={{ gap: 3, paddingBottom: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.border }}>
            {email.to?.length ? <T numberOfLines={2} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{`To ${email.to.join(', ')}`}</T> : null}
            {email.cc?.length ? <T numberOfLines={2} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{`Cc ${email.cc.join(', ')}`}</T> : null}
            <T style={title}>{email.subject.trim() || 'No subject'}</T>
          </View>
        ) : data.kind === 'draft.text' && data.title?.trim() ? <T style={title}>{data.title.trim()}</T> : null}
        <T selectable style={body}>{data.body}</T>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {email ? <CardButton primary label="Open in Mail" onPress={() => void Linking.openURL(mailLink(email)).catch(() => undefined)} dark={dark} theme={theme} /> : null}
        <CardButton primary={!email} label={copied ? 'Copied' : 'Copy'} onPress={() => copy(data.body)} dark={dark} theme={theme} />
      </View>
    </Card>
  )
}

function mailLink(email: { to?: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string }): string {
  const query = [
    email.cc?.length ? `cc=${encodeURIComponent(email.cc.join(','))}` : '',
    email.bcc?.length ? `bcc=${encodeURIComponent(email.bcc.join(','))}` : '',
    `subject=${encodeURIComponent(email.subject)}`,
    `body=${encodeURIComponent(email.body)}`,
  ].filter(Boolean).join('&')
  return `mailto:${(email.to ?? []).map(encodeURIComponent).join(',')}?${query}`
}
