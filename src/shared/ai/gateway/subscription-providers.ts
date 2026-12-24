export const SUBSCRIPTION_PROVIDERS = [
  { id: 'codex', label: 'ChatGPT/Codex', description: 'Use your ChatGPT plan.', enabled: false },
  { id: 'claude', label: 'Claude', description: 'Use your Claude plan. You’ll copy one address back to Overlay.', enabled: false },
  { id: 'xai', label: 'Grok Build', description: 'Use your xAI account.', enabled: false },
  { id: 'meta', label: 'Meta Muse', description: 'Use your Meta account.', enabled: false },
  { id: 'kimi', label: 'Kimi', description: 'Use your Kimi account.', enabled: false },
  { id: 'devin', label: 'Devin', description: 'Use your Devin account. You’ll copy one address back to Overlay.', enabled: false },
] as const

export type SubscriptionProviderId = (typeof SUBSCRIPTION_PROVIDERS)[number]['id']

export function isSubscriptionProviderId(value: unknown): value is SubscriptionProviderId {
  return typeof value === 'string' &&
    SUBSCRIPTION_PROVIDERS.some((provider) => provider.id === value)
}

export function subscriptionProvider(value: SubscriptionProviderId) {
  return SUBSCRIPTION_PROVIDERS.find((provider) => provider.id === value)!
}

export function isSubscriptionConnection(
  connection: { authKind?: unknown; providerId?: unknown; subscriptionProvider?: unknown } | null | undefined,
): boolean {
  return Boolean(
    connection?.authKind === 'subscription' &&
    isSubscriptionProviderId(connection.subscriptionProvider) &&
    connection.providerId === `subscription:${connection.subscriptionProvider}`,
  )
}

/**
 * API-key connections that users buy as a subscription. Overlay shows them like
 * subscriptions (picker section, logo with plug badge, no "API key" tag), but
 * inference still uses the ordinary API-key path, never the subscription bridge.
 */
const API_KEY_SUBSCRIPTION_PRESETS = new Set(['opencode-go'])

/** Provider logos for API-key presets whose display name is not a logo key. */
const BYOK_PRESET_LOGOS: Record<string, string> = {
  'opencode-go': 'opencode',
  'opencode-zen': 'opencode',
}

export function isApiKeySubscriptionConnection(
  connection: { providerId?: unknown } | null | undefined,
): boolean {
  return typeof connection?.providerId === 'string' && API_KEY_SUBSCRIPTION_PRESETS.has(connection.providerId)
}

export function byokPresetLogo(providerId: string): string | undefined {
  return BYOK_PRESET_LOGOS[providerId]
}
