import { Image } from 'react-native'
import { File } from 'expo-file-system'
import { Geist_400Regular } from '@expo-google-fonts/geist/400Regular'
import { Geist_600SemiBold } from '@expo-google-fonts/geist/600SemiBold'
import { writeCacheFile } from '../../lib/cachedFile'

const FACES: ReadonlyArray<[weight: number, file: number]> = [
  [400, Geist_400Regular],
  [600, Geist_600SemiBold],
]

let faces: Promise<string> | undefined

/** The app's typeface for a web page, which can't see the fonts the app has loaded. Empty when it can't be read. */
export function noteFonts(): Promise<string> {
  faces ??= Promise.all(FACES.map(async ([weight, file]) => {
    const response = await fetch(Image.resolveAssetSource(file).uri)
    const copy = writeCacheFile('font', `geist-${weight}.ttf`, new Uint8Array(await response.arrayBuffer()))
    return `@font-face { font-family: Geist; font-weight: ${weight}; src: url(data:font/ttf;base64,${await new File(copy).base64()}); }`
  })).then((rules) => rules.join('\n')).catch(() => {
    faces = undefined
    return ''
  })
  return faces
}
