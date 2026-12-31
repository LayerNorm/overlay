import React, { useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { Image } from 'expo-image'
import { useChatTextSize } from '../../hooks/useChatTextSize'
import type { Attachments } from '../../hooks/useAttachments'
import type { Dictation } from '../../hooks/useDictation'
import { useTheme } from '../../hooks/useTheme'
import { fileSymbol } from '../../lib/fileKinds'
import { hapticImpact } from '../../lib/haptics'
import { Fold } from '../motion/Fold'
import { APPEAR, LEAVE, LIST_GLIDE, RISE } from '../motion/transitions'
import { T } from '../shell/primitives'
import { GlassSurface } from '../ui/GlassSurface'
import { AddMenu } from './AddMenu'
import { FIELD_HEIGHT as HEIGHT } from './messageBar'
import { Waveform } from './Waveform'


/**
 * The message composer of every conversation: a round + for photos and files, and a field that grows with its text.
 * One button sits inside the field on the right: the microphone while it is empty, Send once there is something to
 * send, and Stop while a reply runs. A tap with text while a reply runs steers (the reply stops and the message goes
 * now); with `onQueue`, a long press holds it until the reply ends.
 */
export function MessageCapsule({
  value,
  onChangeText,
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
  const items = attachments?.items ?? []
  /** This press queued the message, so letting go does nothing more. */
  const held = useRef(false)
  // Its words stay while the bar folds away.
  const [shownReply, setShownReply] = useState(reply)
  if (reply && reply !== shownReply && (reply.label !== shownReply?.label || reply.text !== shownReply?.text)) setShownReply(reply)
  const preparing = items.some((item) => item.status === 'uploading')
  const hasContent = value.trim().length > 0 || items.some((item) => item.status === 'ready')
  const canSend = !disabled && !sending && !preparing && hasContent
  const showStop = generating && Boolean(onStop) && !hasContent
  const listening = dictation?.state === 'listening'
  const writing = dictation?.state === 'writing'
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
        <Fold open={Boolean(reply)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 17, paddingRight: 8, paddingTop: 9 }}>
            <View style={{ flex: 1 }}>
              <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 13, fontFamily: 'GeistMedium' }}>{shownReply?.label}</T>
              <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{shownReply?.text}</T>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel reply" hitSlop={8} onPress={onClearReply}
              style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}>
              <Image alt="" source="sf:xmark" style={{ width: 13, height: 13 }} contentFit="contain" tintColor={theme.muted as string} />
            </Pressable>
          </View>
        </Fold>
        {items.length ? (
          <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 10, paddingBottom: 0 }}>
            {items.map((item) => (
              <Animated.View key={item.id} entering={RISE} exiting={LEAVE} layout={LIST_GLIDE} accessible={false} style={{ width: item.kind === 'photo' ? 76 : 158, height: 76, borderRadius: 15, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#3a3a41' : theme.surfaceSubtle }}>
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
              </Animated.View>
            ))}
          </ScrollView>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', minHeight: HEIGHT }}>
          {listening || writing ? (
            <View accessible accessibilityLiveRegion="polite" accessibilityLabel={listening ? 'Listening' : 'Writing down what you said'}
              style={{ flex: 1, height: HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 9, paddingLeft: 17 }}>
              {listening ? <Waveform level={dictation.level} color={theme.foreground as string} /> : null}
              <T style={{ color: theme.muted, fontSize: listening ? 14 : 16, fontVariant: ['tabular-nums'] }}>
                {listening ? `${Math.floor(dictation.seconds / 60)}:${String(dictation.seconds % 60).padStart(2, '0')}` : 'Writing it down'}
              </T>
            </View>
          ) : (
            <TextInput
              ref={inputRef}
              accessibilityLabel={accessibilityLabel ?? placeholder}
              placeholder={placeholder}
              placeholderTextColor={theme.muted}
              value={value}
              onChangeText={onChangeText}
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={button.label}
            accessibilityHint={generating && canSend && onQueue ? 'Stops the reply and sends now. Hold to send after the reply instead.' : undefined}
            accessibilityState={{ disabled: idle, busy }}
            disabled={idle}
            hitSlop={5}
            onPressIn={() => { held.current = false }}
            onPress={() => {
              // Holding Send empties the box, so the button is Stop by the time the finger lifts.
              if (held.current) return
              hapticImpact()
              button.run()
            }}
            onLongPress={generating && canSend && onQueue ? () => {
              held.current = true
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
              // Each face of the button replaces the last one in place.
              <Animated.View key={button.icon} entering={APPEAR}>
              <Image
                alt=""
                source={`sf:${button.icon}`}
                style={{ width: showStop ? 12 : showMic ? 19 : 16, height: showStop ? 12 : showMic ? 19 : 16 }}
                contentFit="contain"
                tintColor={(filled ? (isDark ? '#f5f5f5' : '#ffffff') : showMic ? theme.muted : theme.mutedLight) as string}
              />
              </Animated.View>
            )}
          </Pressable>
        </View>
      </GlassSurface>
    </View>
  )
}
