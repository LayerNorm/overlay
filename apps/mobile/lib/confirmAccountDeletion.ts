import { Alert } from 'react-native'
import { deleteAccountWithReauthentication } from '../services/accountDeletionService'

/** Account deletion for screens shown before Settings can open: confirm, sign in again, then delete. */
export function confirmAccountDeletion(userId: string, signOut: () => Promise<void>): void {
  Alert.alert(
    'Delete your account?',
    'This permanently deletes your account and its data. You’ll sign in once more to confirm.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete account',
        style: 'destructive',
        onPress: () =>
          void deleteAccountWithReauthentication(userId, signOut).catch((value) =>
            Alert.alert(
              'Could not delete your account',
              value instanceof Error ? value.message : 'Please try again.',
            ),
          ),
      },
    ],
  )
}
