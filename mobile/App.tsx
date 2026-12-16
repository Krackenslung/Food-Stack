import { useCallback, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { Linking, Platform, SafeAreaView, StatusBar } from 'react-native'
import { WebView } from 'react-native-webview'
import type { WebViewMessageEvent } from 'react-native-webview'
import { injectedFlags, parsePageMessage, toPageScript } from './src/bridge'
import type { AppToPage } from './src/bridge'
import { FOODSTACK_ORIGIN, FOODSTACK_URL } from './src/config'
import { StripeTerminalProvider, useTapToPay } from './src/tapToPay'

/** Tap to Pay needs Android 13+ (API 33) with NFC. The SDK checks again when it connects. */
const SUPPORTED = Platform.OS === 'android' && Number(Platform.Version) >= 33
const TOKEN_TIMEOUT_MS = 15_000

type Pending = Map<string, (secret: string) => void>

function sameOrigin(url: string): boolean {
  try {
    return new URL(url).origin === FOODSTACK_ORIGIN
  } catch {
    return false
  }
}

function Shell({
  webview,
  pending,
  send,
}: {
  webview: RefObject<WebView>
  pending: Pending
  send: (message: AppToPage) => void
}) {
  const tap = useTapToPay()

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      // Only the FoodStack page may talk to the app.
      if (!sameOrigin(event.nativeEvent.url)) return
      const message = parsePageMessage(event.nativeEvent.data)
      if (!message) return
      if (message.type === 'tapToPay.connectionToken') {
        pending.get(message.requestId)?.(message.secret)
        pending.delete(message.requestId)
      } else if (message.type === 'tapToPay.cancel') {
        void tap.cancel()
      } else if (message.type === 'tapToPay.start') {
        if (!SUPPORTED) send({ type: 'tapToPay.result', status: 'error', message: 'UNSUPPORTED' })
        else void tap.run(message.clientSecret, message.locationId).then(send)
      }
    },
    [pending, send, tap],
  )

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <StatusBar barStyle="dark-content" />
      <WebView
        ref={webview}
        source={{ uri: FOODSTACK_URL }}
        originWhitelist={[FOODSTACK_ORIGIN]}
        injectedJavaScriptBeforeContentLoaded={injectedFlags(SUPPORTED)}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(request) => {
          const same = sameOrigin(request.url)
          if (!same) void Linking.openURL(request.url) // every other link opens in the browser
          return same
        }}
        setSupportMultipleWindows={false}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
      />
    </SafeAreaView>
  )
}

export default function App() {
  const webview = useRef<WebView>(null)
  const pending = useRef<Pending>(new Map()).current

  const send = useCallback((message: AppToPage) => {
    webview.current?.injectJavaScript(toPageScript(message))
  }, [])

  // The SDK needs a connection token: ask the page, which holds the session. No key lives here.
  const tokenProvider = useMemo(
    () => () =>
      new Promise<string>((resolve, reject) => {
        const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
        const timer = setTimeout(() => {
          pending.delete(requestId)
          reject(new Error('token timeout'))
        }, TOKEN_TIMEOUT_MS)
        pending.set(requestId, (secret) => {
          clearTimeout(timer)
          resolve(secret)
        })
        send({ type: 'tapToPay.connectionTokenRequest', requestId })
      }),
    [pending, send],
  )

  return (
    <StripeTerminalProvider tokenProvider={tokenProvider}>
      <Shell webview={webview} pending={pending} send={send} />
    </StripeTerminalProvider>
  )
}
