import { contrastTextColor, hexToRgb, themeCreatureFills } from './agentCreature'

/**
 * Your messages to an agent wear its body color, so each conversation reads as
 * that agent's. The default Overlay agent is monochrome and keeps the neutral
 * bubble; text picks dark or light from the fill.
 */
export function agentBubbleColors(
  agent: { isDefault?: boolean; avatarColor?: string },
  dark: boolean,
): { background: string; text: string } {
  const rgb = agent.avatarColor ? hexToRgb(agent.avatarColor) : null
  // A gray agent would give muddy gray bubbles, and an unreadable color has no safe text: both keep the neutral one.
  if (agent.isDefault || !agent.avatarColor || !rgb || Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b) < 24) {
    return dark ? { background: '#3a3a41', text: '#f5f5f5' } : { background: '#0a0a0a', text: '#ffffff' }
  }
  const fills = themeCreatureFills(agent.avatarColor)
  const background = dark ? fills.dark : fills.light
  return { background, text: contrastTextColor(background) }
}
