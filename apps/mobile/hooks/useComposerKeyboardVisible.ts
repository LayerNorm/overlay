import { useEffect, useReducer } from 'react'
import { Keyboard, Platform } from 'react-native'
import { keyboardVisibilityReducer } from '../lib/keyboardLayout'

export function useComposerKeyboardVisible(): boolean {
  const [visible, dispatch] = useReducer(
    keyboardVisibilityReducer,
    Keyboard.isVisible(),
  )

  useEffect(() => {
    const ios = Platform.OS === 'ios'

    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => dispatch('show'))
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => dispatch('hide'))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])

  return visible
}
