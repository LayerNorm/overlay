import type { WorkspaceSharingPolicy, WorkspaceSharingPolicyPatch } from '@overlay/workspace-contracts'

export type WorkspacePolicyToggleKey =
  | 'publicLinksEnabled'
  | 'memberCanCreateChannels'
  | 'memberCanCreateAgents'
  | 'memberCanInvite'
  | 'membersCanEditExtensions'
  | 'membersCanEditContent'
  | 'memberCanMoveScope'
  | 'membersCanTopUp'
  | 'legalHold'

/** The policy patch for a toggle: most are plain booleans, the "who may" ones are `members` or `admins`. */
export function policyTogglePatch(key: WorkspacePolicyToggleKey, value: boolean): WorkspaceSharingPolicyPatch {
  const editors = value ? 'members' : 'admins'
  if (key === 'membersCanEditExtensions') return { workspaceExtensionsEditors: editors }
  if (key === 'membersCanEditContent') return { workspaceContentEditors: editors }
  if (key === 'membersCanTopUp') return { usageTopUpBy: editors }
  return { [key]: value }
}

export const WORKSPACE_POLICY_TOGGLES: ReadonlyArray<{
  key: WorkspacePolicyToggleKey
  label: string
  description: string
  onLabel: string
  offLabel: string
}> = [
  {
    key: 'publicLinksEnabled',
    label: 'Public links',
    description: 'Anyone-with-the-link sharing for chats and files. Public views stay read-only and redact attachments that are not public themselves. Turning this off does not remove access granted to people, agents, teams, or rooms.',
    onLabel: 'Allowed for this workspace',
    offLabel: 'Blocked for this workspace',
  },
  {
    key: 'memberCanCreateChannels',
    label: 'Members can create channels',
    description: 'When off, only owners and admins create channels. Existing channels are unaffected.',
    onLabel: 'Members may create channels',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'memberCanCreateAgents',
    label: 'Members can create agents',
    description: 'When off, only owners and admins add named agents to this workspace.',
    onLabel: 'Members may create agents',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'memberCanInvite',
    label: 'Members can invite people',
    description: 'When on, members may send workspace invitations. Owners and admins always may.',
    onLabel: 'Members may invite',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'membersCanEditExtensions',
    label: 'Anyone can share skills, MCP servers, and connectors',
    description: 'When off, only owners and admins create or edit workspace-scoped skills, MCP servers, and connectors (they hold credentials or run code). Personal ones stay with their creator.',
    onLabel: 'Anyone in the workspace',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'membersCanEditContent',
    label: 'Anyone can share notes, files, outputs, and automations',
    description: 'When off, only owners and admins create or edit workspace-scoped notes, files, outputs, and automations.',
    onLabel: 'Anyone in the workspace',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'memberCanMoveScope',
    label: 'Members can move their own items between Personal and Workspace',
    description: 'When off, members cannot move items between scopes; owners and admins still can for items they created. Nobody moves someone else’s item.',
    onLabel: 'Members may move their own items',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'membersCanTopUp',
    label: 'Anyone can add usage to the workspace',
    description: 'When off, only owners and admins add usage (top-ups) to this workspace.',
    onLabel: 'Anyone in the workspace',
    offLabel: 'Owners and admins only',
  },
  {
    key: 'legalHold',
    label: 'Legal hold',
    description: 'While a hold is active, retention never deletes channel history, even when a retention window is set.',
    onLabel: 'Hold active — nothing is swept',
    offLabel: 'No hold',
  },
]

/** How each toggle stands in a policy. */
export function policyToggleValues(policy: WorkspaceSharingPolicy): Record<WorkspacePolicyToggleKey, boolean> {
  return {
    publicLinksEnabled: policy.publicLinksEnabled,
    memberCanCreateChannels: policy.memberCanCreateChannels,
    memberCanCreateAgents: policy.memberCanCreateAgents,
    memberCanInvite: policy.memberCanInvite,
    membersCanEditExtensions: policy.workspaceExtensionsEditors !== 'admins',
    membersCanEditContent: policy.workspaceContentEditors !== 'admins',
    memberCanMoveScope: policy.memberCanMoveScope !== false,
    membersCanTopUp: policy.usageTopUpBy === 'members',
    legalHold: policy.legalHold,
  }
}
