import assert from 'node:assert/strict'
import test from 'node:test'
import { paidInvoiceFunding, type PaidInvoice } from './paid-invoice'

const expected = { customerId: 'cus_paid', subscriptionId: 'sub_paid', priceId: 'price_unit' }
function invoice(): PaidInvoice {
  return {
    id: 'in_paid', status: 'paid', currency: 'usd', amount_paid: 800, billing_reason: 'subscription_cycle',
    customer: expected.customerId, parent: { subscription_details: { subscription: expected.subscriptionId } },
    lines: { has_more: false, data: [{ quantity: 8, period: { start: 1000, end: 2000 },
      pricing: { price_details: { price: expected.priceId } }, parent: { subscription_item_details: { proration: false } } }] },
  }
}

test('only a fully paid recurring invoice yields funding evidence', () => {
  assert.deepEqual(paidInvoiceFunding(invoice(), expected), {
    paidInvoiceId: 'in_paid', paidPeriodStart: 1_000_000, paidPeriodEnd: 2_000_000, amountCents: 800, quantity: 8,
  })
  for (const change of [{ status: 'open' }, { amount_paid: 0 }, { amount_paid: 799 }, { currency: 'eur' }, { billing_reason: 'manual' }]) {
    assert.equal(paidInvoiceFunding({ ...invoice(), ...change }, expected), null)
  }
})

test('paying at the end of a trial, or before it, funds the plan; a prorated plan change never does', () => {
  // Stripe calls the invoice for ending a trial early `subscription_update` (checked with a sandbox subscription).
  const early = { ...invoice(), billing_reason: 'subscription_update' }
  assert.equal(paidInvoiceFunding(early, expected)?.amountCents, 800)
  early.lines!.data![0]!.parent!.subscription_item_details!.proration = true
  assert.equal(paidInvoiceFunding(early, expected), null)
})

test('foreign customer, subscription or product cannot fund the workspace', () => {
  for (const change of [{ customerId: 'foreign' }, { subscriptionId: 'foreign' }, { priceId: 'foreign' }]) {
    assert.equal(paidInvoiceFunding(invoice(), { ...expected, ...change }), null)
  }
})

test('partial, prorated and out-of-range invoices fail closed', () => {
  const partial = invoice(); partial.lines!.has_more = true
  assert.equal(paidInvoiceFunding(partial, expected), null)
  for (const quantity of [0, 1, 7.5, 501]) {
    const bad = invoice(); bad.lines!.data![0]!.quantity = quantity
    assert.equal(paidInvoiceFunding(bad, expected), null)
  }
  const prorated = invoice(); prorated.lines!.data![0]!.parent!.subscription_item_details!.proration = true
  assert.equal(paidInvoiceFunding(prorated, expected), null)
})

test('a configured historical fixed-price subscription can prove its existing paid allowance', () => {
  const legacy = invoice()
  legacy.amount_paid = 2000
  legacy.lines!.data![0]!.quantity = 1
  assert.equal(paidInvoiceFunding(legacy, { ...expected, unitAmountCents: 2000 })?.amountCents, 2000)
  assert.equal(paidInvoiceFunding(legacy, expected), null)
  assert.equal(paidInvoiceFunding(legacy, { ...expected, unitAmountCents: -2000 }), null)
})

test('a renewal paid partly from customer balance (credit from a downgrade) funds the period', () => {
  const covered = { ...invoice(), amount_paid: 300, total: 800, amount_due: 300 }
  assert.equal(paidInvoiceFunding(covered, expected)?.amountCents, 800)
  const fullyCovered = { ...invoice(), amount_paid: 0, total: 800, amount_due: 0 }
  assert.equal(paidInvoiceFunding(fullyCovered, expected)?.amountCents, 800)
})

test('a Stripe coupon funds the full plan, but only for what it took off', () => {
  const free = { ...invoice(), amount_paid: 0, total: 0, amount_due: 0, total_discount_amounts: [{ amount: 800 }] }
  assert.equal(paidInvoiceFunding(free, expected)?.amountCents, 800)
  const half = { ...invoice(), amount_paid: 400, total: 400, amount_due: 400, total_discount_amounts: [{ amount: 400 }] }
  assert.equal(paidInvoiceFunding(half, expected)?.amountCents, 800)
  const withBalance = { ...half, amount_paid: 100, amount_due: 100 }
  assert.equal(paidInvoiceFunding(withBalance, expected)?.amountCents, 800)
  assert.equal(paidInvoiceFunding({ ...half, status: 'open', amount_paid: 0 }, expected), null)
  assert.equal(paidInvoiceFunding({ ...half, amount_paid: 399 }, expected), null)
  for (const total_discount_amounts of [null, [], [{ amount: 399 }]]) {
    assert.equal(paidInvoiceFunding({ ...half, total_discount_amounts }, expected), null)
  }
})
