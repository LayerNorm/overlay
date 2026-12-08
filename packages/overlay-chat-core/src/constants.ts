import type { VideoSubMode } from './types'

export const TOOL_UI_DONE_STATES = new Set([
  'output-available',
  'output-error',
  'output-denied',
  'result',
  'complete',
  'completed',
])

/** A call paused until a person decides. It isn't running, and it hasn't failed. */
export const TOOL_AWAITING_APPROVAL_STATE = 'approval-requested'

export function isToolRunning(state: string): boolean {
  return !TOOL_UI_DONE_STATES.has(state) && state !== TOOL_AWAITING_APPROVAL_STATE && state !== 'input-error'
}

/** Said after the action on a call that hasn't run. Null for any other call. */
export function toolNotRunNote(state: string | undefined): string | null {
  if (state === TOOL_AWAITING_APPROVAL_STATE) return 'waiting for approval'
  return state === 'output-denied' ? 'not run' : null
}

export const INTEGRATION_SERVICE_NAMES: Record<string, string> = {
  GMAIL: 'Gmail',
  GOOGLE_CALENDAR: 'Google Calendar',
  GOOGLE_DRIVE: 'Google Drive',
  GOOGLE_SHEETS: 'Google Sheets',
  GOOGLE_DOCS: 'Google Docs',
  SLACK: 'Slack',
  NOTION: 'Notion',
  GITHUB: 'GitHub',
  LINEAR: 'Linear',
  DISCORD: 'Discord',
  OUTLOOK: 'Outlook',
  CAL_COM: 'Cal.com',
  TWITTER: 'Twitter',
  HUBSPOT: 'HubSpot',
  SALESFORCE: 'Salesforce',
  AIRTABLE: 'Airtable',
  ZOOM: 'Zoom',
  TRELLO: 'Trello',
  JIRA: 'Jira',
  DROPBOX: 'Dropbox',
}

export const DEFAULT_CHAT_TITLE = 'New Chat'
export const DEFAULT_CHAT_MODEL_ID = 'claude-sonnet-4-6'
export const CHAT_GEN_MODE_KEY = 'overlay_chat_generation_mode'
export const VIDEO_SUB_MODE_KEY = 'overlay_video_sub_mode'

export const VIDEO_SUB_MODES: { value: VideoSubMode; label: string }[] = [
  { value: 'text-to-video', label: 'Text to Video' },
  { value: 'image-to-video', label: 'Image to Video' },
  { value: 'reference-to-video', label: 'Reference to Video' },
  { value: 'motion-control', label: 'Motion Control' },
  { value: 'video-editing', label: 'Video Editing' },
]

export const VIDEO_SUB_MODE_LABELS = Object.fromEntries(
  VIDEO_SUB_MODES.map(({ value, label }) => [value, label]),
) as Record<VideoSubMode, string>

export const SUPPORTED_INPUT_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
])

export const ASSISTANT_COLLAPSIBLE_BODY_CLASS =
  'max-h-[min(42vh,300px)] overflow-y-auto overflow-x-hidden overscroll-contain'
