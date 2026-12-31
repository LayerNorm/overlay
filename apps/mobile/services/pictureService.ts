import * as ImagePicker from 'expo-image-picker'
import { appJson } from './appApi'

/** Lets the person choose a square photo and uploads it. False when they cancel. */
export async function choosePicture(path: string, workspaceId?: string): Promise<boolean> {
  const choice = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.9 })
  const file = choice.canceled ? undefined : choice.assets[0]
  if (!file) return false
  const formData = new FormData()
  formData.append('file', { uri: file.uri, name: file.fileName ?? 'photo.jpg', type: file.mimeType ?? 'image/jpeg' } as unknown as Blob)
  await appJson(path, { method: 'POST', formData, workspaceId })
  return true
}
