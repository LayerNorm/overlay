import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkspaceSharingPolicy } from '@overlay/workspace-contracts'
import { WORKSPACE_POLICY_TOGGLES, policyTogglePatch, policyToggleValues } from './policy-toggles'

const policy = {
  workspaceId: 'w', publicLinksEnabled: false, memberCanCreateChannels: false, memberCanCreateAgents: false, memberCanInvite: false,
  workspaceExtensionsEditors: 'admins', workspaceContentEditors: 'admins', memberCanMoveScope: false, usageTopUpBy: 'admins', legalHold: false,
  rolloutStage: 'general', updatedAt: 1,
} as WorkspaceSharingPolicy

test('switching a rule on or off reads back as switched', () => {
  for (const { key } of WORKSPACE_POLICY_TOGGLES) {
    assert.equal(policyToggleValues(policy)[key], false, key)
    const on = { ...policy, ...policyTogglePatch(key, true) } as WorkspaceSharingPolicy
    assert.equal(policyToggleValues(on)[key], true, key)
    assert.equal(policyToggleValues({ ...on, ...policyTogglePatch(key, false) } as WorkspaceSharingPolicy)[key], false, key)
  }
})
