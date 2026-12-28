import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { fitPhoto } from './photoFit'

export type PhotoSource = { uri: string; width?: number; height?: number }

/** A JPEG copy of a photo that is at most `limit` characters long as a data URL, so it fits in a saved message. */
export async function shrinkPhoto(source: PhotoSource, limit: number): Promise<{ uri: string; dataUrl: string }> {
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
