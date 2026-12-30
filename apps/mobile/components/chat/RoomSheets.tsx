import React, { useLayoutEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Button, ConfirmationDialog, Host, Text } from '@expo/ui/swift-ui'
import { frame } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'
import { recentTouch } from '../../lib/lastTouch'

/** A request for a native confirmation dialog (action sheet). */
export type RoomConfirmation = {
  title: string
  message?: string
  label: string
  destructive?: boolean
  run: () => void
}

/**
 * Root-level native confirmation dialog for room actions (delete, report),
 * replacing JS alerts. Mount once; drive it with `request`.
 */
export function RoomConfirmDialog({ request, onClose }: { request: RoomConfirmation | null; onClose: () => void }) {
  const { isDark } = useTheme()
  // The dialog points at its anchor: the button that asked, or mid-screen when that was one of the system's own.
  // It stays there while the dialog closes, after the request is gone.
  const page = useRef<View>(null)
  const [placed, setPlaced] = useState<{ request: RoomConfirmation; anchor: { left: number; top: number } | null } | null>(null)
  useLayoutEffect(() => {
    if (!request) return
    const touch = recentTouch()
    page.current?.measureInWindow((x, y) => setPlaced({ request, anchor: touch && { left: touch.x - x, top: touch.y - y } }))
  }, [request])
  // The system passes a touch outside the dialog on to the page, where it would open whatever is there: caught here.
  return (
    <View ref={page} pointerEvents={request ? 'auto' : 'box-none'} collapsable={false} style={StyleSheet.absoluteFill}>
      <Host matchContents style={{ position: 'absolute', ...(placed?.anchor ?? { left: '50%', top: '42%' }) }} colorScheme={isDark ? 'dark' : 'light'} ignoreSafeArea="keyboard">
        <ConfirmationDialog
          title={request?.title ?? ''}
          titleVisibility="visible"
          isPresented={Boolean(request) && placed?.request === request}
          onIsPresentedChange={(presented) => { if (!presented) onClose() }}
        >
          <ConfirmationDialog.Trigger>
            <Text modifiers={[frame({ width: 0, height: 0 })]}>{' '}</Text>
          </ConfirmationDialog.Trigger>
          <ConfirmationDialog.Actions>
            {request ? (
              <Button
                label={request.label}
                role={request.destructive ? 'destructive' : undefined}
                onPress={() => {
                  request.run()
                  onClose()
                }}
              />
            ) : null}
          </ConfirmationDialog.Actions>
          {request?.message ? (
            <ConfirmationDialog.Message>
              <Text>{request.message}</Text>
            </ConfirmationDialog.Message>
          ) : null}
        </ConfirmationDialog>
      </Host>
    </View>
  )
}
