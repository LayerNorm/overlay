/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const exportsObject = {}
vm.runInNewContext(
  ts.transpileModule(fs.readFileSync(path.join(root, 'lib/incomingLinks.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText,
  { exports: exportsObject, URL, URLSearchParams, Set },
)
const { incomingRoute } = exportsObject
test('incoming workspace activation handles current, missing, valid and denied destinations', async () => {
  const calls = []
  const activate = exportsObject.activateLinkWorkspace
  const change = async (id) => {
    calls.push(id)
  }
  assert.equal(await activate(undefined, 'a', change), false)
  assert.equal(await activate(['b'], 'a', change), false)
  assert.equal(await activate('a', 'a', change), false)
  assert.equal(await activate('b', 'a', change), true)
  assert.deepEqual(calls, ['b'])
  await assert.rejects(
    activate('c', 'a', async () => {
      throw new Error('Denied')
    }),
    /Denied/,
  )
})
test('EAS builds inside the monorepo and builds the agent packages after the root install', () => {
  const { assertMonorepo, buildWorkspacePackages, repositoryRoot, AGENT_WORKSPACES } = require('./prepare-eas-workspace.cjs')
  assert.equal(repositoryRoot(root), path.resolve(root, '../..'))
  assert.equal(assertMonorepo(root), path.resolve(root, '../..'))
  const calls = []
  buildWorkspacePackages(root, (...args) => calls.push(args))
  assert.deepEqual(
    calls.map(([command, args]) => [command, args]),
    AGENT_WORKSPACES.map((workspace) => ['bun', ['run', '--filter', workspace, 'build']]),
  )
  assert.throws(() => assertMonorepo(path.join(root, 'scripts')), /inside the Overlay monorepo/)
})
test('universal and custom links use existing native destinations', () => {
  for (const route of [
    '/work/task',
    '/agent/agent',
    '/dm/thread',
    '/chat/chat',
    '/channel/room',
    '/thread/root',
    '/file/file',
    '/note/note',
    '/settings',
    '/automations',
  ]) {
    assert.equal(
      incomingRoute('https://www.getoverlay.io' + route + '?workspaceId=ws'),
      route + '?workspaceId=ws',
    )
    assert.equal(incomingRoute('https://getoverlay.io' + route), route)
    assert.equal(incomingRoute('https://overlay.works' + route), route)
  }
  assert.equal(incomingRoute('https://getoverlay.io/files/file/id'), '/file/id')
  assert.equal(incomingRoute('https://getoverlay.io/files/output/id'), '/file/id')
  assert.equal(incomingRoute('https://getoverlay.io/automations/id'), '/automations?id=id')
  assert.equal(incomingRoute('https://overlay.works/app/settings?section=memories&memory=m1'), '/memory/m1')
  assert.equal(incomingRoute('overlay://files/memory/m1'), '/memory/m1')
  assert.equal(incomingRoute('https://overlay.works/app/memories'), '/memories')
  assert.equal(incomingRoute('https://getoverlay.io/settings/account'), '/settings?section=account')
  assert.equal(incomingRoute('overlay://dm/id'), '/dm/id')
  assert.equal(incomingRoute('overlay:///dm/id'), '/dm/id')
  assert.equal(incomingRoute('https://getoverlay.io/app/agents/id'), '/agent/id')
  assert.equal(incomingRoute('https://getoverlay.io/app/work/id'), '/work/id')
  assert.equal(incomingRoute('overlay://auth/transfer?token=test'), '/auth/transfer?token=test')
  assert.equal(incomingRoute('/app/invitations/id'), '/invitations/id')
  assert.equal(incomingRoute('overlay://workspace'), '/workspace')
  assert.equal(incomingRoute('https://getoverlay.io/app/settings/workspace?workspaceId=ws'), '/workspace?workspaceId=ws')
  assert.equal(incomingRoute('overlay://account'), '/account')
  // Links copied on the web.
  assert.equal(incomingRoute('https://overlay.works/app/w/ws/chat?view=personal&id=abc'), '/chat/abc?workspaceId=ws')
  assert.equal(incomingRoute('https://overlay.works/app/w/ws/chat?view=dms&id=abc'), '/dm/abc?workspaceId=ws')
  assert.equal(incomingRoute('https://overlay.works/app/chat?view=personal-channels&id=abc'), '/channel/abc')
  assert.equal(incomingRoute('https://overlay.works/app/agents?agent=a1'), '/agent/a1')
  assert.equal(incomingRoute('https://overlay.works/app/agents?agent=a1&id=abc'), '/dm/abc')
  assert.equal(incomingRoute('https://overlay.works/app/chat?id=../x'), '/chat?id=../x')
  assert.equal(incomingRoute('https://overlay.works/app/files?file=f1'), '/file/f1')
  assert.equal(incomingRoute('https://overlay.works/app/w/ws/files?file=f1'), '/file/f1?workspaceId=ws')
  assert.equal(incomingRoute('https://overlay.works/app/w/ws/notes?id=n1'), '/note/n1?workspaceId=ws')
  assert.equal(incomingRoute('/api/v1/files/f1/content'), '/file/f1')
  assert.equal(incomingRoute('https://overlay.works/app/files?file=../x'), '/files?file=../x')
  // Tapped inside the app: a page of its own opens here, everything else in the browser.
  const { inAppRoute } = exportsObject
  assert.equal(inAppRoute('https://overlay.works/app/files?file=f1'), '/file/f1')
  assert.equal(inAppRoute('https://overlay.works/files/file/f1?workspace=x&auth=secret&workspaceId=w1#y'), '/file/f1?workspaceId=w1')
  assert.equal(inAppRoute('overlay://thread/t1?conversation=c1&title=Fake'), '/thread/t1?conversation=c1')
  assert.equal(inAppRoute('https://overlay.works/pricing'), null)
  assert.equal(inAppRoute('https://overlay.works/auth/native/callback?code=x'), null)
  assert.equal(inAppRoute('https://example.com/app/files?file=f1'), null)
})
test('extension links keep the selected workspace when opening Tools', () => {
  assert.equal(incomingRoute('overlay://extensions'), '/tools')
  assert.equal(incomingRoute('https://overlay.works/app/integrations?workspaceId=ws'), '/tools?workspaceId=ws')
  assert.equal(incomingRoute('https://untrusted.example/extensions'), '/')
})
test('integration requests keep workspace and connection scope for reads and writes', async () => {
  const calls = []
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(root, 'services/integrationsService.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    {
      exports,
      require: (name) => {
        if (name === './modeState') return { getCurrentMode: () => 'personal' }
        assert.equal(name, './appApi')
        return { appJson: async (endpoint, options) => { calls.push({ endpoint, ...options }) } }
      },
    },
  )
  const options = { workspaceId: 'ws', scope: 'workspace' }
  await exports.listIntegrationItems(options)
  await exports.searchIntegrations('calendar', options)
  await exports.connectIntegration('calendar', options)
  await exports.disconnectIntegration('calendar', options)
  assert.deepEqual(calls.map(({ endpoint, workspaceId, query, json }) => [
    endpoint, workspaceId, query?.view ?? json?.scope, query?.action ?? json?.action,
  ]), [
    ['/api/v1/integrations', 'ws', 'workspace', undefined],
    ['/api/v1/integrations', 'ws', 'workspace', 'search'],
    ['/api/v1/integrations', 'ws', 'workspace', 'connect'],
    ['/api/v1/integrations', 'ws', 'workspace', 'disconnect'],
  ])
})
test('removed shared Markdown fixture screen has no incoming route', () => {
  for (const value of [
    'overlay://dev/other',
    'overlay://dev/shared-markdown',
    'overlay://dev/shared-markdown/extra',
    'overlay://dev/shared-markdown?workspaceId=test',
    'overlay:///dev/shared-markdown',
    'https://www.getoverlay.io/dev/shared-markdown',
    'javascript:alert(1)',
  ]) {
    assert.equal(incomingRoute(value), '/')
  }
})
test('invalid, empty, unknown or untrusted incoming links return home', () => {
  for (const value of [
    '',
    'https://evil.example/work/id',
    'http://getoverlay.io/work/id',
    '//evil.example/work/id',
    'https://getoverlay.io/settings/buy',
    'https://getoverlay.io/unknown',
    'https://getoverlay.io/dm/a%2Fb',
  ])
    assert.equal(incomingRoute(value), '/')
})
test('EAS environments are explicit; builds fail closed without a Convex URL', () => {
  const eas = require('../eas.json')
  for (const profile of ['development', 'preview', 'production'])
    assert.equal(eas.build[profile].environment, profile)
  assert.equal(eas.build.production.autoIncrement, true)
  const configure = require('../app.config.js')
  const original = {
    build: process.env.EAS_BUILD,
    url: process.env.EXPO_PUBLIC_CONVEX_URL,
  }
  try {
    process.env.EAS_BUILD = 'true'
    delete process.env.EXPO_PUBLIC_CONVEX_URL
    assert.throws(() => configure({ config: {} }), /EXPO_PUBLIC_CONVEX_URL/)
    process.env.EXPO_PUBLIC_CONVEX_URL = 'https://test.convex.cloud'
    assert.deepEqual(configure({ config: { name: 'Overlay' } }), {
      name: 'Overlay',
    })
  } finally {
    for (const [key, value] of [
      ['EAS_BUILD', original.build],
      ['EXPO_PUBLIC_CONVEX_URL', original.url],
    ]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
test('iOS uses the canonical domain and Android keeps its configured intent filters', () => {
  const config = require('../app.json').expo
  assert.deepEqual(config.ios.associatedDomains, ['applinks:overlay.works'])
  const filter = config.android.intentFilters[0]
  assert.equal(filter.autoVerify, true)
  assert.ok(fs.readFileSync(path.join(root, 'ios/Overlay/Overlay.entitlements'), 'utf8').includes('applinks:overlay.works'))
  for (const host of ['www.getoverlay.io'])
    for (const prefix of [
      '/work',
      '/agent/',
      '/dm/',
      '/chat',
      '/channel/',
      '/thread/',
      '/files',
      '/note/',
      '/automations',
      '/settings',
    ])
      assert.ok(
        filter.data.some(
          (entry) => entry.host === host && (entry.path === prefix || entry.pathPrefix === prefix),
        ),
      )
  assert.equal(config.android.package, 'com.layernorm.overlay_mobile')
  assert.ok(config.ios.infoPlist.NSMicrophoneUsageDescription)
  assert.equal(config.ios.privacyManifests.NSPrivacyTracking, false)
})
