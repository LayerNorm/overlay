import assert from 'node:assert/strict'
import test from 'node:test'
import { trialStatus, trialTerms } from './trial-copy'

test('the terms say how long, how much, the price, the card and how to avoid paying', () => {
  for (const part of [/3 days/, /\$1 of usage/, /\$20 a month until you cancel/, /need a card/, /Cancel before/]) assert.match(trialTerms(2_000), part)
})

test('a running trial says what happens next: the plan, nothing if canceled, or the first payment', () => {
  const status = (canceled: boolean, now = 1) => trialStatus({ running: { endsAt: 10, canceled }, planAmountCents: 800, now, formatDate: () => 'Dec 2' })
  assert.equal(status(false), 'Your trial ends Dec 2. Then it’s $8 a month until you cancel.')
  assert.equal(status(true), 'Canceled. Your trial ends Dec 2, and you won’t be charged.')
  assert.match(status(false, 10), /confirming your first payment/)
})
