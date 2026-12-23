import React from 'react'
import { Button, ConfirmationDialog, Host, Text } from '@expo/ui/swift-ui'
import { frame } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'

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
  // The dialog points at its anchor, so keep the invisible anchor mid-screen.
  return (
    <Host matchContents style={{ position: 'absolute', left: '50%', top: '42%' }} colorScheme={isDark ? 'dark' : 'light'} ignoreSafeArea="keyboard">
      <ConfirmationDialog
        title={request?.title ?? ''}
        titleVisibility="visible"
        isPresented={Boolean(request)}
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
  )
}
