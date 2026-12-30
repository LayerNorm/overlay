import React from 'react'
import { WebView } from 'react-native-webview'
import { useTheme } from '../../hooks/useTheme'

/** The same limits the web's app page has: its own scripts and secure addresses, no frames and no forms sent away. */
const POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; connect-src https:; form-action 'none'"

/** The app's HTML with the policy as the first thing the page reads. */
function withPolicy(html: string): string {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ''
  return `${doctype || '<!doctype html>'}${tag}${html.slice(doctype.length)}`
}

/**
 * iPhones zoom in on a small text field and never zoom back, which pushes the rest of the page off the screen.
 * A page made for phones says so in its viewport; that is where the zoom is turned off.
 */
export function withoutFieldZoom(html: string): string {
  return html.replace(/<meta\b[^>]*\bname\s*=\s*["']?viewport\b[^>]*>/i, tag =>
    /maximum-scale/i.test(tag) ? tag : tag.replace(/(\bcontent\s*=\s*)(["'])(.*?)\2/i, '$1$2$3, maximum-scale=1$2'))
}

/** Runs a mini-app on a blank page of its own: no sign-in, no cookies, nothing kept, and it can't go anywhere else. */
export function MiniAppFrame({ html }: { html: string }) {
  const { theme } = useTheme()
  return (
    <WebView
      key={html}
      source={{ html: withPolicy(withoutFieldZoom(html)), baseUrl: 'about:blank' }}
      originWhitelist={['*']}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      setSupportMultipleWindows={false}
      webviewDebuggingEnabled={false}
      allowsInlineMediaPlayback
      contentInsetAdjustmentBehavior="automatic"
      onShouldStartLoadWithRequest={request => request.url.startsWith('about:')}
      style={{ flex: 1, backgroundColor: theme.background }}
    />
  )
}
