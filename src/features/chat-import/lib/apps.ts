import type { ComputerChatSource, ExportFileSource } from '@overlay/desktop-bridge/imported-chats'

/** What the person does in each app to get their export, and how long it takes. */
export const EXPORT_APPS: Record<ExportFileSource, { wait: string; open: string; url: string; steps: readonly string[] }> = {
  chatgpt: {
    wait: 'Takes up to 7 days', open: 'Open ChatGPT', url: 'https://chatgpt.com/#settings/DataControls',
    steps: [
      'In ChatGPT, open Settings → Data controls → Export data.',
      'Confirm. ChatGPT sends you a link, which can take up to 7 days.',
      'Download the file within 24 hours, then add it here.',
    ],
  },
  claude: {
    wait: 'Usually quick', open: 'Open Claude', url: 'https://claude.ai/settings/data-privacy-controls',
    steps: [
      'In Claude on the web or your computer, open Settings → Privacy → Export data.',
      'Claude emails you a link. It lasts 24 hours and may work only once.',
      'Download the file, then add it here.',
    ],
  },
  gemini: {
    wait: 'Takes hours to days', open: 'Open Google Takeout', url: 'https://takeout.google.com/takeout/custom/my_activity',
    steps: [
      'In Google Takeout, choose My Activity, then only Gemini Apps.',
      'Create the export. Google emails you a link that lasts 7 days.',
      'Download the file, then add it here.',
    ],
  },
}

/** Chats imported from this computer have ids like `codex:<id>`; the others are Convex ids. */
export function isComputerChatId(id: string): boolean {
  return /^(?:claude-code|codex):/.test(id)
}

export const COMPUTER_APPS: readonly ComputerChatSource[] = ['claude-code', 'codex']

export const plural = (count: number, word: string) => `${count.toLocaleString('en-US')} ${count === 1 ? word : `${word}s`}`

export function chatDay(at: number): string {
  if (!at) return ''
  const date = new Date(at)
  return date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  })
}

export function chatMonth(at: number): string {
  return at ? new Date(at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'No date'
}

export const folderBaseName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder
