import React from 'react'
import { Image as ExpoImage, type ImageProps } from 'expo-image'
import { Feather } from '@expo/vector-icons'
import { StyleSheet } from 'react-native'

const icons: Record<string, React.ComponentProps<typeof Feather>['name']> = {
  plus: 'plus',
  minus: 'minus',
  xmark: 'x',
  checkmark: 'check',
  'chevron.backward': 'arrow-left',
  'chevron.down': 'chevron-down',
  'chevron.right': 'chevron-right',
  'chevron.up.chevron.down': 'chevrons-down',
  ellipsis: 'more-vertical',
  magnifyingglass: 'search',
  'square.and.arrow.up': 'share-2',
  'square.and.pencil': 'edit',
  'line.3.horizontal.decrease': 'filter',
  'arrow.up': 'arrow-up',
  'arrow.down': 'arrow-down',
  'bubble.left': 'message-circle',
  cursorarrow: 'mouse-pointer',
  number: 'hash',
  shuffle: 'shuffle',
  stop: 'square',
  person: 'user',
  'person.2': 'users',
  'person.crop.circle': 'user',
  building: 'briefcase',
  trash: 'trash-2',
  pencil: 'edit-2',
  paperclip: 'paperclip',
  folder: 'folder',
  doc: 'file-text',
  photo: 'image',
  camera: 'camera',
  gear: 'settings',
  clock: 'clock',
  calendar: 'calendar',
  sparkles: 'star',
  mic: 'mic',
  waveform: 'activity',
  bookmark: 'bookmark',
  archivebox: 'archive',
  link: 'link',
  bell: 'bell',
  lock: 'lock',
  globe: 'globe',
  bolt: 'zap',
  heart: 'heart',
  star: 'star',
  play: 'play',
  pause: 'pause',
  desktopcomputer: 'monitor',
  'arrow.clockwise': 'refresh-cw',
  'arrow.up.right': 'arrow-up-right',
  'exclamationmark.triangle': 'alert-triangle',
}
export function SymbolIcon({ name, size, color }: { name: string; size: number; color?: string }) {
  const key = name.replace(/\.fill$/, '')
  return <Feather name={icons[key] ?? icons[key.split('.')[0]!] ?? 'circle'} size={size} color={color} />
}
export function Image(props: ImageProps) {
  if (typeof props.source !== 'string' || !props.source.startsWith('sf:')) return <ExpoImage {...props} />
  const { width, height } = StyleSheet.flatten(props.style) ?? {}
  return (
    <SymbolIcon
      name={props.source.slice(3)}
      size={Number(width) || Number(height) || 18}
      color={props.tintColor as string}
    />
  )
}
