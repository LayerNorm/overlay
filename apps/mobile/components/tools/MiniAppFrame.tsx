import React from 'react'
import { WebView } from 'react-native-webview'
import { fitPhone, PAGE_BACKGROUND, withFirstTags, withoutFieldZoom } from '../../lib/webPage'

/** The same limits the web's app page has: its own scripts and secure addresses, no frames and no forms sent away. */
const POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; connect-src https:; form-action 'none'"
const POLICY_TAG = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`

/** Runs a mini-app on a blank page of its own: no sign-in, no cookies, nothing kept, and it can't go anywhere else. */
export function MiniAppFrame({ html }: { html: string }) {
  return (
    <WebView
      key={html}
      source={{ html: withFirstTags(withoutFieldZoom(fitPhone(html)), POLICY_TAG), baseUrl: 'about:blank' }}
      originWhitelist={['*']}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      setSupportMultipleWindows={false}
      webviewDebuggingEnabled={false}
      allowsInlineMediaPlayback
      contentInsetAdjustmentBehavior="automatic"
      onShouldStartLoadWithRequest={request => request.url.startsWith('about:')}
      style={{ flex: 1, backgroundColor: PAGE_BACKGROUND }}
    />
  )
}
