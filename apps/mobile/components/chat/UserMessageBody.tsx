import React from 'react'
import { View } from 'react-native'
import type { Theme } from '../../constants/theme'
import { fileSymbol, fileTypeLabel } from '../../lib/fileKinds'
import { attachedFileNames, personText } from '../../lib/messageText'
import type { RoomMessageRecord } from '../../lib/roomMessages'
import { Bubble, PlainText } from './bubbles'
import { FileCard, FileCards, MessageImage } from './cards'

/** What a person sent: their photos, their files, then their words. */
export function UserMessageBody({ message, mine, workspaceId, background, color, onHold, theme, dark }: {
  message: RoomMessageRecord
  mine: boolean
  workspaceId: string | null
  background: string
  color: string
  onHold?: () => void
  theme: Theme
  dark: boolean
}) {
  const text = personText(message.content)
  const photos = (message.parts ?? []).filter((part) => part.type === 'file' && part.url && (part.mediaType ?? 'image/').startsWith('image/'))
  // Only the person who attached a file is sure to be able to open it; everyone else sees its name.
  const openable = mine && message.attachedFileIds?.length ? message.attachedFileIds : null
  const names = openable ? [] : attachedFileNames(message.content)
  return (
    <View style={{ gap: 4, alignItems: mine ? 'flex-end' : 'flex-start' }}>
      {photos.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, maxWidth: 300, justifyContent: mine ? 'flex-end' : 'flex-start' }}>
          {photos.map((photo, index) => (
            <MessageImage key={index} url={photo.url!} name={photo.fileName} small={photos.length > 1} onHold={onHold} theme={theme} />
          ))}
        </View>
      ) : null}
      {openable ? <FileCards ids={openable} workspaceId={workspaceId} mine={mine} onHold={onHold} theme={theme} dark={dark} /> : null}
      {names.map((name) => (
        <FileCard key={name} name={name} detail={fileTypeLabel({ name })} symbol={fileSymbol({ name })} onHold={onHold} theme={theme} dark={dark} />
      ))}
      {text ? (
        <Bubble mine={mine} background={background} onHold={onHold}>
          <PlainText text={text} color={color} />
        </Bubble>
      ) : null}
    </View>
  )
}
