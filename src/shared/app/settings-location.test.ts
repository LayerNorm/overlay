import test from 'node:test'
import assert from 'node:assert/strict'
import { isSettingsPathname, settingsPageAfterNavigation, settingsSearchFromHref } from './settings-location'

const ORIGIN = 'https://overlay.works'

test('settings URLs are recognized in every workspace form', () => {
  assert.equal(isSettingsPathname('/app/settings'), true)
  assert.equal(isSettingsPathname('/app/w/ws_1/settings'), true)
  assert.equal(isSettingsPathname('/app/agents'), false)
  assert.equal(isSettingsPathname('/app/settings-old'), false)
  assert.equal(isSettingsPathname(null), false)
})

test('a settings href gives the dialog its params; other hrefs and /account do not', () => {
  assert.equal(settingsSearchFromHref('/app/settings?section=workspace&workspace_tab=billing', ORIGIN), 'section=workspace&workspace_tab=billing')
  assert.equal(settingsSearchFromHref(`${ORIGIN}/app/w/ws_1/settings?section=computers`, ORIGIN), 'section=computers')
  assert.equal(settingsSearchFromHref('/app/settings', ORIGIN), '')
  assert.equal(settingsSearchFromHref('/app/settings?section=account', ORIGIN), null)
  assert.equal(settingsSearchFromHref('/app/chat?id=1', ORIGIN), null)
  assert.equal(settingsSearchFromHref('https://example.com/app/settings', ORIGIN), null)
})

test('Settings stays open through the redirect after a direct visit, and closes when the person leaves', () => {
  assert.equal(settingsPageAfterNavigation('', true, '/app/w/ws_1/agents'), '/app/w/ws_1/agents')
  assert.equal(settingsPageAfterNavigation('/app/w/ws_1/agents', true, '/w/northwind/personal/agents'), '/w/northwind/personal/agents')
  assert.equal(settingsPageAfterNavigation('/w/northwind/personal/agents', true, '/w/northwind/personal/agents'), '/w/northwind/personal/agents')
  assert.equal(settingsPageAfterNavigation('/w/northwind/personal/agents', true, '/w/northwind/personal/chat'), null)
  assert.equal(settingsPageAfterNavigation('/app/w/ws_1/agents', false, '/w/northwind/personal/agents'), null)
})
