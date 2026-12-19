/* eslint-disable @typescript-eslint/no-require-imports */
require('./register-native-transcript-test-runtime.cjs')
require('tsx/cjs')
const assert = require('node:assert/strict')
const test = require('node:test')
const Module = require('node:module')
const { createElement: h } = require('../../../node_modules/react')
const { act, create } = require('../../../node_modules/react-test-renderer')
const original = Module._load
let picker
const mocks = {
  'react-native': { ...Object.fromEntries('Text View ScrollView Button Switch Modal Pressable TextInput'.split(' ').map(k => [k, k])), Platform: { OS: 'android' } },
  '@react-native-community/datetimepicker': { DateTimePickerAndroid: { open: options => { picker = options } } },
  '../PlatformImage.android': { SymbolIcon: 'SymbolIcon' },
  '../../hooks/useTheme': { useTheme: () => ({ theme: {} }) },
  '../hooks/useTheme': { useTheme: () => ({ theme: {} }) },
}
Module._load = function (name, ...args) { return mocks[name] ?? original.call(this, name, ...args) }
const { Menu, Button, DatePicker, SecureField, Group, Picker, Text } = require('../lib/android/controls.tsx')
const { PromptHost, promptText } = require('../lib/promptText.tsx')
Module._load = original
function mount(t, element) {
  let tree
  act(() => { tree = create(element) })
  t.after(() => act(() => tree.unmount()))
  return tree.root
}
test('Android nested menu: back closes one level, action closes both', t => {
  let calls = 0
  const root = mount(t, h(Menu, { label: 'Options' }, h(Menu, { label: 'React' }, h(Button, { label: '👍', onPress: () => calls++ }))))
  const press = () => act(() => root.findAllByType('Pressable').at(-1).props.onPress())
  const dialogs = () => root.findAllByType('Modal')
  press(); press()
  assert.equal(dialogs().length, 2)
  act(() => dialogs()[1].props.onRequestClose())
  assert.equal(dialogs().length, 1)
  assert.equal(calls, 0)
  press(); press()
  assert.equal(calls, 1)
  assert.equal(dialogs().length, 0)
})
test('Android schedule segments expose the current choice and respect inherited disabled state', t => {
  const { useState } = require('../../../node_modules/react')
  function Schedule() {
    const [selection, onSelectionChange] = useState('daily')
    return h(Group, { disabled: selection === 'weekly' },
      h(Picker, { selection, onSelectionChange, modifiers: [{ pickerStyle: 'segmented' }] },
        ['interval', 'daily', 'weekly', 'monthly'].map(tag => h(Text, { key: tag, modifiers: [{ tag }] }, tag))))
  }
  const root = mount(t, h(Schedule))
  const buttons = () => root.findAllByType('Pressable').map(node => node.props)
  const selected = () => buttons().map(button => button.accessibilityState.selected)
  assert.deepEqual(selected(), [false, true, false, false])
  assert.ok(buttons().every(button => !button.disabled))
  act(() => buttons()[2].onPress())
  assert.deepEqual(selected(), [false, false, true, false])
  assert.ok(buttons().every(button => button.disabled && button.accessibilityState.disabled))
})
test('Android prompt discards cancelled edits and submits only the new value', t => {
  const root = mount(t, h(PromptHost))
  const values = []
  const show = () => act(() => promptText('Rename', undefined, [{ text: 'Save', onPress: v => values.push(v) }], 'plain-text', 'Draft'))
  const field = () => root.findByType('TextInput').props
  show()
  act(() => field().onChangeText('Discard'))
  act(() => root.findByType('Modal').props.onRequestClose())
  show()
  assert.equal(field().value, 'Draft')
  act(() => field().onChangeText('Review'))
  act(() => root.findByType('Button').props.onPress())
  assert.deepEqual(values, ['Review'])
  assert.equal(root.findAllByType('Modal').length, 0)
})
test('Android secure fields inherit disabled state and mask secrets', t => {
  const root = mount(t, h(Group, { modifiers: [{ disabled: true }] }, h(SecureField)))
  const props = root.findByType('TextInput').props
  assert.equal(props.secureTextEntry, true)
  assert.equal(props.editable, false)
  assert.equal(props.autoCorrect, false)
})
for (const [component, mode] of [['date', 'date'], ['hourAndMinute', 'time']]) {
  test(`Android ${mode} only commits confirmed selections`, t => {
    const values = [], selection = new Date(2026, 11, 14, 9, 30)
    const root = mount(t, h(DatePicker, { title: 'Due', selection, displayedComponents: [component], onDateChange: v => values.push(v) }))
    act(() => root.findByType('Pressable').props.onPress())
    assert.equal(picker.mode, mode)
    picker.onChange({ type: 'dismissed' }, selection)
    assert.deepEqual(values, [])
    picker.onChange({ type: 'set' }, selection)
    assert.deepEqual(values, [selection])
  })
}
test('Android production requires Firebase; QA and iOS do not', t => {
  const config = require('../app.config.js')
  const run = (platform, profile, services = '') => {
    const env = process.env
    try {
      process.env = { ...env, EAS_BUILD: 'true', EXPO_PUBLIC_CONVEX_URL: 'https://example.convex.cloud', EAS_BUILD_PLATFORM: platform, EAS_BUILD_PROFILE: profile, GOOGLE_SERVICES_JSON: services }
      return config({ config: { android: { package: 'com.layernorm.overlay_mobile' } } })
    } finally { process.env = env }
  }
  assert.throws(() => run('android', 'production', ' '), /GOOGLE_SERVICES_JSON/)
  const fs = require('node:fs')
  const path = require('node:path')
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'overlay-firebase-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'google-services.json')
  const build = () => run('android', 'production', file)
  assert.throws(build, /readable Firebase/)
  fs.writeFileSync(file, 'sensitive-invalid-json')
  assert.throws(build, error => /readable Firebase/.test(error.message) && !error.message.includes('sensitive'))
  const write = (project, packages) => fs.writeFileSync(file, JSON.stringify({
    project_info: { project_id: project },
    client: packages.map(package_name => ({ client_info: { android_client_info: { package_name } } })),
  }))
  const pkg = 'com.layernorm.overlay_mobile'
  write('other', [pkg])
  assert.throws(build, /does not match/)
  write('overlay-mobile', ['other'])
  assert.throws(build, /does not match/)
  write('overlay-mobile', ['other', pkg])
  assert.equal(build().android.googleServicesFile, file)
  assert.equal(run('ios', 'production', file).android.googleServicesFile, undefined)
  assert.equal(run('android', 'android-qa').android.googleServicesFile, undefined)
  assert.equal(run('ios', 'production').android.googleServicesFile, undefined)
})
