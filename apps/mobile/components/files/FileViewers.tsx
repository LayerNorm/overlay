import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, ScrollView, View, useWindowDimensions, type ColorValue, type ViewProps } from 'react-native'
import { Image } from 'expo-image'
import { requireNativeView } from 'expo'
import { WebView } from 'react-native-webview'
import type { Theme } from '../../constants/theme'
import { useContentWidth } from '../../hooks/useContentWidth'
import { FilePageError } from './FilePageError'

/** Apple's own PDF pages on the app's background (`modules/overlay-pdf`). */
const PdfPages = requireNativeView<ViewProps & { uri: string; pageBackground: ColorValue; onFail: () => void }>('OverlayPdf')

type PictureSource = { uri: string; headers?: Record<string, string> }

function Loading({ theme }: { theme: Theme }) {
  return (
    <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator color={theme.muted as string} />
    </View>
  )
}

/** A picture filling the page: pinch or double-tap to look closer. */
export function PhotoView({ source, name, theme }: { source: PictureSource; name: string; theme: Theme }) {
  const { height } = useWindowDimensions()
  const width = useContentWidth()
  const scroll = useRef<ScrollView>(null)
  const zoomed = useRef(false)
  const lastTap = useRef(0)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  if (state === 'failed')
    return <FilePageError theme={theme} text="Could not load this picture." onRetry={() => setState('loading')} />
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{ width, height }}
        contentInsetAdjustmentBehavior="never"
        maximumZoomScale={5}
        minimumZoomScale={1}
        centerContent
        bouncesZoom
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(event) => { zoomed.current = event.nativeEvent.zoomScale > 1.05 }}
      >
        <Pressable
          accessibilityRole="image"
          accessibilityLabel={name}
          accessibilityHint="Pinch or double-tap to zoom"
          onPress={({ nativeEvent: { locationX, locationY } }) => {
            const now = Date.now()
            const double = now - lastTap.current < 280
            lastTap.current = double ? 0 : now
            if (!double) return
            const size = zoomed.current ? { width, height } : { width: width / 2.5, height: height / 2.5 }
            scroll.current?.getScrollResponder().scrollResponderZoomTo({
              x: zoomed.current ? 0 : locationX - size.width / 2,
              y: zoomed.current ? 0 : locationY - size.height / 2,
              ...size,
              animated: true,
            })
          }}
          style={{ width, height }}
        >
          <Image
            alt={name}
            source={source}
            style={{ width, height }}
            contentFit="contain"
            transition={140}
            onLoad={() => setState('ready')}
            onError={() => setState('failed')}
          />
        </Pressable>
      </ScrollView>
      {state === 'loading' ? <View pointerEvents="none" style={{ position: 'absolute', inset: 0 }}><Loading theme={theme} /></View> : null}
    </View>
  )
}

/** PDFs, slides, Excel files, documents, video and sound, drawn by iOS itself from a copy on this phone. */
export function NativeFileView({ load, theme }: { load: () => Promise<string>; theme: Theme }) {
  const [uri, setUri] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(load)
  useEffect(() => { latest.current = load }, [load])
  useEffect(() => {
    let active = true
    void latest.current()
      .then((value) => { if (active) setUri(value) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [attempt])
  if (failed)
    return (
      <FilePageError theme={theme} text="Could not open this file. Check your connection, or save a copy to open it in another app."
        onRetry={() => { setFailed(false); setUri(null); setAttempt((value) => value + 1) }} />
    )
  if (!uri) return <View style={{ flex: 1, backgroundColor: theme.background }}><Loading theme={theme} /></View>
  if (/\.pdf$/i.test(uri)) return <PdfPages style={{ flex: 1 }} uri={uri} pageBackground={theme.background} onFail={() => setFailed(true)} />
  const media = /\.(mp4|m4v|mov|webm|mp3|m4a|aac|wav)$/i.test(uri)
  return (
    <WebView
      source={{ uri }}
      // It may read this one file and never leaves for another page. Documents run no scripts; video and sound carry
      // none, but iOS's own player needs them on to load and show its controls.
      allowingReadAccessToURL={uri}
      allowFileAccess
      originWhitelist={['file://*']}
      javaScriptEnabled={media}
      allowsInlineMediaPlayback
      contentInsetAdjustmentBehavior="automatic"
      // A playing file never counts as finished loading, so its spinner would stay on top.
      startInLoadingState={!media}
      renderLoading={() => <Loading theme={theme} />}
      onError={() => setFailed(true)}
      style={{ flex: 1, backgroundColor: theme.background }}
    />
  )
}

/**
 * A web page someone's agent made. It runs with an address of its own, so it can't reach Overlay, this phone's files or
 * the sign-in, and a tapped link opens in the browser instead of replacing it.
 */
export function WebPageView({ html, theme }: { html: string; theme: Theme }) {
  return (
    <WebView
      source={{ html, baseUrl: 'about:blank' }}
      originWhitelist={['*']}
      incognito
      contentInsetAdjustmentBehavior="automatic"
      onShouldStartLoadWithRequest={(request) => {
        if (request.isTopFrame === false || request.url.startsWith('about:')) return true
        if (request.navigationType === 'click' && request.url.startsWith('https://')) void Linking.openURL(request.url).catch(() => undefined)
        return false
      }}
      style={{ flex: 1, backgroundColor: theme.background }}
    />
  )
}
