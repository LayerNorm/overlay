import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, View, type ColorValue, type ViewProps } from 'react-native'
import { requireNativeView } from 'expo'
import { WebView } from 'react-native-webview'
import { useHeaderHeight } from '@react-navigation/elements'
import type { Theme } from '../../constants/theme'
import { fitPhone, PAGE_BACKGROUND } from '../../lib/webPage'
import { FilePageError } from './FilePageError'

/** Apple's own PDF pages on the app's background (`modules/overlay-pdf`). */
const PdfPages = requireNativeView<ViewProps & { uri: string; pageBackground: ColorValue; onFail: () => void }>('OverlayPdf')

/** Starts under the bar, whose name and buttons can't be read over a white page. */
function BelowHeader({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  return <View style={{ flex: 1, paddingTop: useHeaderHeight(), backgroundColor: theme.background }}>{children}</View>
}

function Loading({ theme }: { theme: Theme }) {
  return (
    <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator color={theme.muted as string} />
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
  if (/\.pdf$/i.test(uri)) return <BelowHeader theme={theme}><PdfPages style={{ flex: 1 }} uri={uri} pageBackground={theme.background} onFail={() => setFailed(true)} /></BelowHeader>
  const media = /\.(mp4|m4v|mov|webm|mp3|m4a|aac|wav)$/i.test(uri)
  return (
    <BelowHeader theme={theme}>
      <WebView
        source={{ uri }}
        // It may read this one file and never leaves for another page. Documents run no scripts; video and sound carry
        // none, but iOS's own player needs them on to load and show its controls.
        allowingReadAccessToURL={uri}
        allowFileAccess
        originWhitelist={['file://*']}
        javaScriptEnabled={media}
        allowsInlineMediaPlayback
        // A playing file never counts as finished loading, so its spinner would stay on top.
        startInLoadingState={!media}
        renderLoading={() => <Loading theme={theme} />}
        onError={() => setFailed(true)}
        style={{ flex: 1, backgroundColor: theme.background }}
      />
    </BelowHeader>
  )
}

/**
 * A web page someone's agent made. It runs with an address of its own, so it can't reach Overlay, this phone's files or
 * the sign-in, and a tapped link opens in the browser instead of replacing it.
 */
export function WebPageView({ html, theme }: { html: string; theme: Theme }) {
  return (
    <BelowHeader theme={theme}>
      <WebView
        source={{ html: fitPhone(html), baseUrl: 'about:blank' }}
        originWhitelist={['*']}
        incognito
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false || request.url.startsWith('about:')) return true
          if (request.navigationType === 'click' && request.url.startsWith('https://')) void Linking.openURL(request.url).catch(() => undefined)
          return false
        }}
        style={{ flex: 1, backgroundColor: PAGE_BACKGROUND }}
      />
    </BelowHeader>
  )
}
