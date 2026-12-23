/** A draft as threads saved before the draft card carry it: a long step diagram and a UTC schedule. */
const STEPS = Array.from({ length: 11 }, (_, index) => `Gather and summarize story group number ${index + 1}`)

exports.savedAutomationDraft = () => ({
  name: 'Daily tech news digest',
  description: 'Sends a daily digest of tech news by email.',
  instructions: STEPS.map((step, index) => `${index + 1}. ${step}`).join('\n'),
  graphSource: ['flowchart TD', ...STEPS.map((step, index) => `  step${index + 1}["${index + 1}. ${step}"]`)].join('\n'),
  schedule: { kind: 'daily', hourUTC: 14, minuteUTC: 0 },
  timezone: 'UTC',
  detectedIntegrations: ['Gmail'],
  missingFields: [],
  confidence: 'high',
  reason: 'This looks like a recurring or scheduled workflow.',
})
