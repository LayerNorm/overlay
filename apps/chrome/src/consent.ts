/**
 * Whether the person agreed to what `sidepanel/consent-screen.ts` says. Nothing is read from a tab, and no agent may
 * use this browser, without it. Raise the version when what is read or who receives it changes, so everyone is asked
 * again before the change applies to them.
 */
export const CONSENT_VERSION = 1

export type Consent = { version: number; agreed: boolean }

/** The person's answer to the current version, or null if they have not answered it. */
export function currentAnswer(value: unknown): boolean | null {
  if (!value || typeof value !== 'object') return null
  const { version, agreed } = value as Partial<Consent>
  return version === CONSENT_VERSION && typeof agreed === 'boolean' ? agreed : null
}

/** Read from storage every time, so taking consent back applies at once everywhere. */
export async function readAnswer(): Promise<boolean | null> {
  return currentAnswer((await chrome.storage.local.get('consent')).consent)
}

export const hasConsent = async () => (await readAnswer()) === true
