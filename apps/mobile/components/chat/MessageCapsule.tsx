import React, { useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native'
import type { FollowUp } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { Image } from 'expo-image'
import { useChatTextSize } from '../../hooks/useChatTextSize'
import type { Attachments } from '../../hooks/useAttachments'
import type { Dictation } from '../../hooks/useDictation'
import { useTheme } from '../../hooks/useTheme'
import { fileSymbol } from '../../lib/fileKinds'
import { hapticImpact } from '../../lib/haptics'
import { T } from '../shell/primitives'
import { GlassSurface } from '../ui/GlassSurface'
import { AddMenu } from './AddMenu'

const HEIGHT = 46

/**
 * The message composer of every conversation: a round + for photos and files, and a field that grows with its text.
 * One button sits inside the field on the right: the microphone while it is empty, Send once there is something to
 * send, and Stop while a reply runs. A tap with text while a reply runs steers (the reply stops and the message goes
 * now); with `onQueue`, a long press holds it until the reply ends.
 */
export function MessageCapsule({
  value,
  onChangeText,
  followUp,
  placeholder,
  onSend,
  onStop,
  onQueue,
  generating = false,
  disabled = false,
  sending = false,
  attachments,
  dictation,
  reply,
  onClearReply,
  inputRef,
  accessibilityLabel,
  maxLength,
  options,
}: {
  value: string
  onChangeText: (text: string) => void
  followUp?: FollowUp
  placeholder: string
  onSend: () => void
  onStop?: () => void
  /** Holds the message until the running reply finishes. */
  onQueue?: () => void
  generating?: boolean
  disabled?: boolean
  sending?: boolean
  attachments?: Pick<Attachments, 'items' | 'full' | 'pickPhotos' | 'takePhoto' | 'pickFiles' | 'remove'>
  dictation?: Dictation
  /** What this message answers, shown above the field. */
  reply?: { label: string; text: string } | null
  onClearReply?: () => void
  inputRef?: React.RefObject<TextInput | null>
  accessibilityLabel?: string
  maxLength?: number
  /** More items for the + menu. */
  options?: React.ReactNode
}): React.ReactElement {
  const { theme, isDark } = useTheme()
  const size = useChatTextSize()
  const localInput = useRef<TextInput>(null)
  const editor = inputRef ?? localInput
  const items = attachments?.items ?? []
  const preparing = items.some((item) => item.status === 'uploading')
  const hasContent = value.trim().length > 0 || items.some((item) => item.status === 'ready')
  const canSend = !disabled && !sending && !preparing && hasContent
  const showStop = generating && Boolean(onStop) && !hasContent
  const listening = dictation?.state === 'listening'
  const writing = dictation?.state === 'writing'
  const [dismissedReply, setDismissedReply] = useState<string>()
  const spaceReply = useRef<string | undefined>(undefined)
  const candidate = followUp?.suggestions[0]
  const suggestion = candidate && candidate.length <= (maxLength ?? Infinity) && !value && !items.length && !reply && !disabled && !generating && !sending
    && (!dictation || dictation.state === 'idle') && dismissedReply !== followUp?.id
    ? candidate : undefined
  function fillSuggestion() {
    if (!suggestion) return
    setDismissedReply(followUp?.id)
    onChangeText(suggestion)
    editor.current?.focus()
  }
  const showMic = Boolean(dictation) && !disabled && !hasContent && !items.length && !showStop && !sending
  const filled = showStop || canSend || listening
  const danger = isDark ? '#f87171' : '#dc2626'
  const button = listening
    ? { label: 'Done speaking', icon: 'checkmark', run: () => void dictation?.finish() }
    : showStop
      ? { label: 'Stop response', icon: 'stop.fill', run: () => onStop?.() }
      : showMic
        ? { label: 'Speak your message', icon: 'mic', run: () => void dictation?.start() }
        : { label: generating ? 'Send now' : 'Send message', icon: 'arrow.up', run: onSend }
  const busy = writing || dictation?.state === 'starting' || (sending && !showStop) || (preparing && hasContent)
  const idle = busy || !(listening || showStop || showMic || canSend)
  const glass = {
    borderCurve: 'continuous' as const,
    backgroundColor: isDark ? 'rgba(39,39,43,0.6)' : 'rgba(255,255,255,0.7)',
    boxShadow: isDark ? '0 4px 20px rgba(0,0,0,0.3)' : '0 4px 20px rgba(0,0,0,0.08)',
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 8 }}>
      {listening ? (
        <GlassSurface interactive style={{ ...glass, width: HEIGHT, height: HEIGHT, borderRadius: HEIGHT / 2 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel speaking" onPress={() => void dictation?.cancel()}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Image alt="" source="sf:xmark" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.foreground as string} />
          </Pressable>
        </GlassSurface>
      ) : attachments ? (
        <GlassSurface interactive style={{ ...glass, width: HEIGHT, height: HEIGHT, borderRadius: HEIGHT / 2, opacity: disabled || attachments.full ? 0.45 : 1 }}>
          <AddMenu size={HEIGHT} disabled={disabled || attachments.full}
            onPhotos={() => void attachments.pickPhotos()} onCamera={() => void attachments.takePhoto()} onFile={() => void attachments.pickFiles()} options={options} />
        </GlassSurface>
      ) : null}
      <GlassSurface style={{ ...glass, flex: 1, minHeight: HEIGHT, borderRadius: HEIGHT / 2, overflow: 'hidden' }}>
        {reply ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 17, paddingRight: 8, paddingTop: 9 }}>
            <View style={{ flex: 1 }}>
              <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 13, fontFamily: 'GeistMedium' }}>{reply.label}</T>
              <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{reply.text}</T>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel reply" hitSlop={8} onPress={onClearReply}
              style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}>
              <Image alt="" source="sf:xmark" style={{ width: 13, height: 13 }} contentFit="contain" tintColor={theme.muted as string} />
            </Pressable>
          </View>
        ) : null}
        {items.length ? (
          <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 10, paddingBottom: 0 }}>
            {items.map((item) => (
              <View key={item.id} accessible={false} style={{ width: item.kind === 'photo' ? 76 : 158, height: 76, borderRadius: 15, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#3a3a41' : theme.surfaceSubtle }}>
                {item.kind === 'photo' ? (
                  <Image alt={item.name} source={{ uri: item.uri }} style={{ width: 76, height: 76, opacity: item.status === 'ready' ? 1 : 0.5 }} contentFit="cover" />
                ) : (
                  <View style={{ flex: 1, padding: 11, justifyContent: 'space-between' }}>
                    <Image alt="" source={`sf:${fileSymbol(item)}`} style={{ width: 19, height: 19 }} contentFit="contain" tintColor={theme.foreground as string} />
                    <T numberOfLines={1} style={{ color: item.status === 'failed' ? danger : theme.foreground, fontSize: 13.5 }}>
                      {item.status === 'failed' ? 'Could not add this' : item.name}
                    </T>
                  </View>
                )}
                {item.status === 'uploading' ? (
                  <ActivityIndicator size="small" color={theme.foreground as string} style={{ position: 'absolute', left: item.kind === 'photo' ? 28 : 40, top: item.kind === 'photo' ? 28 : 10 }} />
                ) : null}
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.name}`} hitSlop={8} onPress={() => attachments?.remove(item.id)}
                  style={{ position: 'absolute', top: 5, right: 5, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.6)' }}>
                  <Image alt="" source="sf:xmark" style={{ width: 10, height: 10 }} contentFit="contain" tintColor="#ffffff" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', minHeight: HEIGHT }}>
          {listening || writing ? (
            <View accessible accessibilityLiveRegion="polite" accessibilityLabel={listening ? 'Listening' : 'Writing down what you said'}
              style={{ flex: 1, height: HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 9, paddingLeft: 17 }}>
              {listening ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: danger }} /> : null}
              <T style={{ color: listening ? danger : theme.muted, fontSize: 16, fontVariant: ['tabular-nums'] }}>
                {listening ? `Listening  ${Math.floor(dictation.seconds / 60)}:${String(dictation.seconds % 60).padStart(2, '0')}` : 'Writing it down'}
              </T>
            </View>
          ) : (
            <TextInput
              ref={editor}
              accessibilityLabel={accessibilityLabel ?? placeholder}
              accessibilityHint={suggestion ? `Suggested draft. ${suggestion} Press Space to accept.` : undefined}
              placeholder={suggestion ?? placeholder}
              placeholderTextColor={theme.muted}
              value={value}
              onKeyPress={suggestion ? ({ nativeEvent }) => { spaceReply.current = nativeEvent.key === ' ' ? followUp?.id : undefined } : undefined}
              onChangeText={(text) => {
                const acceptSpace = text === ' ' && suggestion && spaceReply.current === followUp?.id
                spaceReply.current = undefined
                if (acceptSpace) fillSuggestion()
                else onChangeText(text)
              }}
              editable={!disabled}
              maxLength={maxLength}
              multiline
              style={{
                flex: 1,
                color: theme.foreground,
                fontFamily: 'Geist',
                fontSize: size,
                lineHeight: Math.round(size * 1.32),
                paddingTop: (HEIGHT - Math.round(size * 1.32)) / 2,
                paddingBottom: (HEIGHT - Math.round(size * 1.32)) / 2,
                paddingLeft: 17,
                paddingRight: 4,
                maxHeight: 150,
              }}
            />
          )}
          {suggestion ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Use suggestion" accessibilityHint={suggestion}
              onPress={fillSuggestion} style={{ width: 44, height: HEIGHT, alignItems: 'center', justifyContent: 'center' }}>
              <Image alt="" source="sf:arrow.right.to.line" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.muted as string} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={button.label}
            accessibilityHint={generating && canSend && onQueue ? 'Stops the reply and sends now. Hold to send after the reply instead.' : undefined}
            accessibilityState={{ disabled: idle, busy }}
            disabled={idle}
            hitSlop={5}
            onPress={() => {
              hapticImpact()
              button.run()
            }}
            onLongPress={generating && canSend && onQueue ? () => {
              hapticImpact()
              onQueue()
            } : undefined}
            style={({ pressed }) => ({
              width: 36,
              height: 36,
              margin: 5,
              borderRadius: 18,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: filled && !busy ? (isDark ? '#4b4b54' : '#0a0a0a') : 'transparent',
              transform: [{ scale: pressed ? 0.92 : 1 }],
            })}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.muted as string} />
            ) : (
              <Image
                alt=""
                source={`sf:${button.icon}`}
                style={{ width: showStop ? 12 : showMic ? 19 : 16, height: showStop ? 12 : showMic ? 19 : 16 }}
                contentFit="contain"
                tintColor={(filled ? (isDark ? '#f5f5f5' : '#ffffff') : showMic ? theme.muted : theme.mutedLight) as string}
              />
            )}
          </Pressable>
        </View>
      </GlassSurface>
    </View>
  )
}
