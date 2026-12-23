import assert from 'node:assert/strict'
import test from 'node:test'
import { nextRevealLength, revealSpeed } from './smooth-stream'

test('a reveal always ends on a word boundary', () => {
  const text = 'The quick brown fox jumps over the lazy dog'
  for (let shown = 0; shown < text.length; shown += 3) {
    const next = nextRevealLength(text, shown, 2)
    assert.ok(next > shown)
    assert.ok(next === text.length || /\s/.test(text[next]!), `stopped mid-word at ${next}`)
  }
})

test('nothing shows until a character is due, and text without spaces still moves a little at a time', () => {
  assert.equal(nextRevealLength('hello there', 0, 0.4), 0)
  assert.ok(nextRevealLength('文'.repeat(400), 0, 4) < 60)
  assert.equal(nextRevealLength('👋'.repeat(400), 0, 4) % 2, 0, 'never half an emoji')
})

test('caught-up or shrunken text shows in full', () => {
  assert.equal(nextRevealLength('hello', 5, 3), 5)
  assert.equal(nextRevealLength('hi', 5, 3), 2)
})

/** Longest time without a new word while `burst` characters arrive every `everyMs`, after the first two bursts. */
function longestPause(burst: number, everyMs: number) {
  const text = 'word '.repeat(4_000)
  let arrived = 0, shown = 0, speed = 0, budget = 0, last = 0, longest = 0
  for (let now = 0; now < everyMs * 12; now += 32) {
    arrived = Math.min(text.length, burst * (Math.floor(now / everyMs) + 1))
    speed = revealSpeed(speed, arrived - shown, 32, false)
    budget += (speed * 32) / 1000
    const next = nextRevealLength(text.slice(0, arrived), shown, budget)
    budget -= next - shown
    if (next > shown) {
      if (now > everyMs * 2) longest = Math.max(longest, now - last)
      last = now
    }
    shown = next
  }
  return longest
}

test('bursts from the server read as one steady flow', () => {
  assert.ok(longestPause(60, 500) < 250, `paused ${longestPause(60, 500)}ms`)
  assert.ok(longestPause(90, 800) < 250, `paused ${longestPause(90, 800)}ms`)
})

test('text that is over finishes faster than text still arriving', () => {
  assert.ok(revealSpeed(0, 300, 100, true) > revealSpeed(0, 300, 100, false))
})
