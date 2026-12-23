import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Linking } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import type { Attachment } from '../lib/outgoingMessage'
import { fitPhoto, MESSAGE_PHOTO_BUDGET } from '../lib/photoFit'
import { uploadDocument } from '../services/aiService'

export const MAX_ATTACHMENTS = 5

type PhotoSource = { uri: string; width?: number; height?: number }

async function shrinkPhoto(source: PhotoSource, limit: number): Promise<{ uri: string; dataUrl: string }> {
  const { width, height } = source.width && source.height
    ? { width: source.width, height: source.height }
    : await ImageManipulator.manipulate(source.uri).renderAsync()
  return fitPhoto(limit, async ({ edge, quality }) => {
    const context = ImageManipulator.manipulate(source.uri)
    if (Math.max(width, height) > edge) context.resize(width >= height ? { width: edge } : { height: edge })
    const saved = await (await context.renderAsync()).saveAsync({ base64: true, compress: quality, format: SaveFormat.JPEG })
    if (!saved.base64) throw new Error('Could not read this photo.')
    return { uri: saved.uri, dataUrl: `data:image/jpeg;base64,${saved.base64}` }
  })
}

/** The photos and files being added to a message: picking, preparing, uploading and removing them. */
export function useAttachments(workspaceId: string | null) {
  const [items, setItems] = useState<Attachment[]>([])
  const uploads = useRef(new Map<string, AbortController>())
  const count = useRef(0)
  useEffect(() => {
    const active = uploads.current
    return () => active.forEach((upload) => upload.abort())
  }, [])
  const patch = useCallback((id: string, change: Partial<Attachment>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...change } : item)))
  }, [])
  const add = useCallback((item: Omit<Attachment, 'id' | 'status'>, prepare: (signal: AbortSignal) => Promise<Partial<Attachment>>) => {
    const id = `attachment-${Date.now()}-${++count.current}`
    const upload = new AbortController()
    uploads.current.set(id, upload)
    setItems((current) => (current.length >= MAX_ATTACHMENTS ? current : [...current, { ...item, id, status: 'uploading' }]))
    void prepare(upload.signal)
      .then((ready) => patch(id, { ...ready, status: 'ready' }))
      .catch(() => { if (!upload.signal.aborted) patch(id, { status: 'failed' }) })
      .finally(() => uploads.current.delete(id))
    return id
  }, [patch])
  /** The original of every photo here, so adding more can make the earlier ones smaller. */
  const originals = useRef(new Map<string, PhotoSource>())
  const addPhotos = useCallback((photos: ReadonlyArray<PhotoSource & { name: string }>) => {
    if (!photos.length) return
    const earlier = items.filter((item) => item.kind === 'photo')
    const limit = Math.floor(MESSAGE_PHOTO_BUDGET / (earlier.length + photos.length))
    for (const photo of earlier) {
      const original = originals.current.get(photo.id)
      if (!original || (photo.dataUrl && photo.dataUrl.length <= limit)) continue
      patch(photo.id, { status: 'uploading' })
      void shrinkPhoto(original, limit)
        .then((ready) => patch(photo.id, { ...ready, status: 'ready' }))
        .catch(() => patch(photo.id, { status: 'failed' }))
    }
    for (const photo of photos) {
      const id = add({ kind: 'photo', name: photo.name, uri: photo.uri, mimeType: 'image/jpeg' }, () => shrinkPhoto(photo, limit))
      originals.current.set(id, photo)
    }
  }, [add, items, patch])
  const addPicked = useCallback((assets: readonly ImagePicker.ImagePickerAsset[]) => {
    addPhotos(assets.map(({ uri, width, height, fileName }) => ({ uri, width, height, name: fileName?.replace(/\.[^.]+$/, '.jpg') ?? 'photo.jpg' })))
  }, [addPhotos])
  const room = MAX_ATTACHMENTS - items.length
  const pickPhotos = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: room > 1, selectionLimit: room, quality: 1 })
    if (!result.canceled) addPicked(result.assets.slice(0, room))
  }, [addPicked, room])
  const takePhoto = useCallback(async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) {
      Alert.alert('Camera is off for Overlay', 'Turn it on in Settings to take a photo here.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => void Linking.openSettings() },
      ])
      return
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 1 }).catch(() => null)
    if (!result) Alert.alert('No camera here', 'Choose a photo from your library instead.')
    else if (!result.canceled) addPicked(result.assets)
  }, [addPicked])
  const pickFiles = useCallback(async () => {
    const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: room > 1 })
    if (result.canceled) return
    const picked = result.assets.slice(0, room)
    const isPhoto = (asset: DocumentPicker.DocumentPickerAsset) => Boolean(asset.mimeType?.startsWith('image/'))
    addPhotos(picked.filter(isPhoto).map(({ uri, name }) => ({ uri, name })))
    for (const asset of picked) {
      if (isPhoto(asset)) continue
      const mimeType = asset.mimeType ?? 'application/octet-stream'
      add({ kind: 'file', name: asset.name, uri: asset.uri, mimeType }, async (signal) => {
        const saved = await uploadDocument(asset.uri, asset.name, mimeType, { workspaceId: workspaceId ?? undefined, signal })
        if (!saved.ids.length) throw new Error('Could not add this file.')
        return { fileIds: saved.ids }
      })
    }
  }, [add, addPhotos, room, workspaceId])
  const remove = useCallback((id: string) => {
    uploads.current.get(id)?.abort()
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])
  return { items, setItems, remove, pickPhotos, takePhoto, pickFiles, full: room <= 0 }
}

export type Attachments = ReturnType<typeof useAttachments>
