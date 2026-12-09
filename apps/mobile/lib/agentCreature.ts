/**
 * Creature avatar helpers + the agent avatar palette.
 *
 * The pure helpers come straight from web `src/shared/agents/agent-creature.ts`;
 * the swatch lists mirror `AVATAR_COLORS` from `AgentEditorForm`.
 */
import {
  WORKSPACE_AGENT_CREATURE_SHAPES,
  type WorkspaceAgentCreatureShape,
} from '@overlay/workspace-contracts'

export const DEFAULT_CREATURE_SHAPE: WorkspaceAgentCreatureShape = 'circle'
export const CREATURE_SHAPES = WORKSPACE_AGENT_CREATURE_SHAPES

/** Swatch palette from the web agent editor (`AgentEditorForm.AVATAR_COLORS`). */
export const AGENT_AVATAR_COLORS = [
  '#64748b',
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#d97706',
  '#dc2626',
] as const

export const DEFAULT_AGENT_AVATAR_COLOR = AGENT_AVATAR_COLORS[0]

/** Body colors offered when creating or restyling an agent (web `AVATAR_COLORS`). */
export const CREATURE_COLORS = [
  '#f5f5f4', '#8a6240', '#dc2626', '#ea580c', '#f59e0b', '#16a34a',
  '#14b8a6', '#2563eb', '#7c3aed', '#db2777', '#64748b',
] as const

export {
  contrastTextColor,
  creatureEyeColor,
  hexToRgb,
  normalizeCreatureShape,
  themeCreatureFills,
} from '../../../src/shared/agents/agent-creature'
