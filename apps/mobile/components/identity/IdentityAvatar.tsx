import { Image } from 'expo-image'
import React, { useState } from 'react'
import { Text, View } from 'react-native'
import { useAuth } from '../../contexts/AuthContext'
import { useTheme } from '../../hooks/useTheme'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { identityImageSource, identityInitials } from '../../lib/settingsPhoto'
import { workspaceIconUrl } from '../../../../src/shared/workspaces/icon-presets'

type Source = { uri: string; headers?: Record<string, string> } | null

/**
 * A picture with an initials fallback, shared by people (round) and
 * workspaces (rounded square), matching web `Avatar` and `WorkspaceAvatar`.
 * Falls back to initials while the image is missing or fails to load.
 */
function IdentityImage({
  source,
  name,
  size,
  radius,
  fallback,
}: {
  source: Source
  name: string
  size: number
  radius: number
  fallback: string
}) {
  const { theme } = useTheme()
  const [failed, setFailed] = useState<string | null>(null)
  const showImage = source && failed !== source.uri
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.surfaceSubtle,
        borderWidth: 0.5,
        borderColor: theme.border,
      }}
    >
      {showImage ? (
        <Image
          source={source}
          style={{ width: size, height: size }}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={120}
          recyclingKey={source.uri}
          onError={() => setFailed(source.uri)}
          alt=""
        />
      ) : (
        <Text
          style={{
            fontFamily: 'GeistSemibold',
            fontSize: Math.max(9, Math.round(size * 0.36)),
            color: theme.foreground,
          }}
        >
          {identityInitials(name, fallback)}
        </Text>
      )}
    </View>
  )
}

/** A person's photo (account or member), round, with initials when there is none. */
export function UserAvatar({ name, photo, size = 30 }: { name: string; photo: Source; size?: number }) {
  return <IdentityImage source={photo} name={name} size={size} radius={size / 2} fallback="U" />
}

/** A member photo URL from the API (may be relative and private). */
export function MemberAvatar({ name, photoUrl, size = 30 }: { name: string; photoUrl?: string | null; size?: number }) {
  const { session } = useAuth()
  return <UserAvatar name={name} photo={identityImageSource(photoUrl, AUTH_BASE_URL, session?.accessToken)} size={size} />
}

/** A person's picture with a green dot while they are here. Say it in words beside it too. */
export function OnlineMark({ online, size, children }: { online: boolean; size: number; children: React.ReactNode }) {
  const { theme } = useTheme()
  const dot = Math.max(9, Math.round(size * 0.28))
  return (
    <View>
      {children}
      {online ? <View style={{ position: 'absolute', right: -1, bottom: -1, width: dot, height: dot, borderRadius: dot / 2, backgroundColor: '#22c55e', borderWidth: 2, borderColor: theme.background }} /> : null}
    </View>
  )
}

/** A workspace's uploaded icon or preset shape, as web `WorkspaceAvatar`. */
export function WorkspaceLogo({
  workspace,
  size = 30,
}: {
  workspace: { name: string; iconUrl?: string | null; iconPreset?: string | null }
  size?: number
}) {
  const { session } = useAuth()
  const source = identityImageSource(workspaceIconUrl(workspace), AUTH_BASE_URL, session?.accessToken)
  return <IdentityImage source={source} name={workspace.name} size={size} radius={Math.round(size * 0.28)} fallback="W" />
}
