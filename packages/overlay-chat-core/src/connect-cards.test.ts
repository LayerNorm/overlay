import assert from 'node:assert/strict'
import test from 'node:test'
import { connectServiceName, oneConnectCardPerApp } from './connect-cards'
import type { AssistantVisualBlock } from './types'

const text = (value: string): AssistantVisualBlock => ({ kind: 'text', text: value })
const card = (id: string, serviceName: string, slug?: string): AssistantVisualBlock => ({
  kind: 'generated-ui',
  part: { type: 'data', id, dataType: 'overlay.generated_ui', data: { version: 1, kind: 'connector.connect', serviceName, ...(slug ? { slug } : {}) } },
} as AssistantVisualBlock)
const URL = 'https://connect.example/link/1'

test('a link offered while working and again in the answer is one card, in the answer', () => {
  assert.deepEqual(oneConnectCardPerApp([
    text(`I will get a fresh link. [**Connect PostHog**](${URL})`), text(`[**Connect PostHog**](${URL})\n\nUse read-only access.`),
  ]), [text('I will get a fresh link. '.trimEnd()), text(`[Connect PostHog](${URL})\n\nUse read-only access.`)])
})

test('repeats inside one text keep the last link', () => {
  assert.deepEqual(oneConnectCardPerApp([text(`[Connect PostHog](${URL})\n\nOr:\n\n[Connect PostHog](${URL}2)`)]),
    [text(`\n\nOr:\n\n[Connect PostHog](${URL}2)`)])
})

test('a card from the tool replaces links to the same app, however it is written', () => {
  const tool = card('a', 'Google Sheets', 'googlesheets')
  assert.deepEqual(oneConnectCardPerApp([tool, text(`[Connect GoogleSheets](${URL})`)]), [tool])
  assert.deepEqual(oneConnectCardPerApp([card('a', 'PostHog'), card('b', 'PostHog', 'posthog')]), [card('b', 'PostHog', 'posthog')])
})

test('a link in the middle of a sentence keeps its words and puts the card under them', () => {
  assert.deepEqual(oneConnectCardPerApp([text(`2. **[Connect PostHog](${URL})**. This shows activations.\n3. Next`)]),
    [text(`2. **Connect PostHog**. This shows activations.\n\n   [Connect PostHog](${URL})\n\n3. Next`)])
})

test('other replies, code and ordinary links are left alone', () => {
  for (const value of ['Nothing here', `[Connect with us](${URL})`, `\`\`\`\n[Connect PostHog](${URL})\n\`\`\``]) {
    const blocks = [text(value)]
    assert.equal(oneConnectCardPerApp(blocks), blocks)
  }
  assert.equal(connectServiceName('Connect your account'), null)
  assert.equal(connectServiceName('connect X (Twitter)'), 'X (Twitter)')
})
