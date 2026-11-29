import { describe, expect, it } from 'vitest'
import { CONSENT_VERSION, currentAnswer } from '../src/consent'

describe('currentAnswer', () => {
  it('counts only an answer to the current version', () => {
    expect(currentAnswer({ version: CONSENT_VERSION, agreed: true })).toBe(true)
    expect(currentAnswer({ version: CONSENT_VERSION, agreed: false })).toBe(false)
    expect(currentAnswer({ version: CONSENT_VERSION - 1, agreed: true })).toBeNull()
  })

  it('treats anything missing or damaged as not answered', () => {
    for (const value of [undefined, null, true, 'yes', {}, { agreed: true }, { version: CONSENT_VERSION, agreed: 'true' }]) {
      expect(currentAnswer(value)).toBeNull()
    }
  })
})
