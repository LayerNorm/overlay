import React, { useEffect, useState } from 'react'
import { Alert, Modal, Platform, View, TextInput, Button, Text } from 'react-native'
import { useTheme } from '../hooks/useTheme'

type Request = [
  title: string,
  message: string | undefined,
  actions: {
    text: string
    style?: 'default' | 'cancel' | 'destructive'
    onPress?: (value: string) => void
  }[],
  type?: 'plain-text',
  initial?: string,
  keyboard?: import('react-native').KeyboardTypeOptions,
]
let present: ((args: Request) => void) | undefined
export function promptText(...args: Request) {
  if (Platform.OS === 'ios')
    return Alert.prompt(
      args[0],
      args[1],
      args[2].map((action) => ({
        ...action,
        onPress: (value?: string) => action.onPress?.(value ?? ''),
      })),
      args[3],
      args[4],
      args[5],
    )
  present?.(args)
}
export function PromptHost() {
  const [request, setRequest] = useState<Request>()
  const [value, setValue] = useState('')
  const { theme } = useTheme()
  useEffect(() => {
    present = (args) => {
      setValue(args[4] ?? '')
      setRequest(args)
    }
    return () => {
      present = undefined
    }
  }, [])
  if (!request) return null
  const [title, message, actions, , , keyboardType] = request
  const close = () => setRequest(undefined)
  return (
    <Modal transparent onRequestClose={close}>
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          backgroundColor: '#0008',
          padding: 24,
        }}
      >
        <View
          style={{
            backgroundColor: theme.background,
            borderRadius: 20,
            padding: 20,
            gap: 12,
          }}
        >
          <Text style={{ color: theme.foreground, fontSize: 20 }}>{title}</Text>
          {message && <Text style={{ color: theme.muted }}>{message}</Text>}
          <TextInput
            accessibilityLabel={title}
            autoFocus
            selectTextOnFocus
            keyboardType={keyboardType}
            value={value}
            onChangeText={setValue}
            style={{
              color: theme.foreground,
              borderBottomWidth: 1,
              borderColor: theme.muted,
            }}
          />
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'flex-end',
              gap: 12,
            }}
          >
            {Array.isArray(actions) &&
              actions.map((action) => (
                <Button
                  key={action.text}
                  title={action.text || 'OK'}
                  onPress={() => {
                    close()
                    action.onPress?.(value)
                  }}
                />
              ))}
          </View>
        </View>
      </View>
    </Modal>
  )
}
