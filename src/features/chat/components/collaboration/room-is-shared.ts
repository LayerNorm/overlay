import { isSharedRoom } from '@/shared/agents/room-access'
import type { useDirectMessageRoom } from '../DirectMessageExperience.hooks'

/** Whether agents here use only the workspace's accounts, as the server decides it (`conversationAudienceIsShared`). */
export function roomIsShared(
  conversationType: 'dm' | 'channel',
  { collab, roster, transcript }: Pick<ReturnType<typeof useDirectMessageRoom>, 'collab' | 'roster' | 'transcript'>,
) {
  return collab.usesWorkspaceAccounts || collab.audience?.kind === 'workspace' || Boolean(transcript.surfacePlatform) || isSharedRoom({
    conversationType,
    channelVisibility: collab.channel?.visibility,
    humanParticipants: roster.participants.filter((participant) => participant.principalType === 'human').length,
  })
}
