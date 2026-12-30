import assert from 'node:assert/strict'
import test from 'node:test'
import { cloudComputerState, keyPress, lastUsedLabel, typeKeyScript } from './cloudComputer'
import { computerStateLabel, folderChoices, lastSeenLabel, placeChoices, placeLabel } from './threadPlace'

const NOW = 1_800_000_000_000
const mac = { environmentId: 'm1', name: 'MacBook Pro', status: 'online', lastSeenAt: NOW, platform: 'darwin', createdAt: 1, roots: ['/Users/sam/Overlay Files', '/Users/sam/site'] }

test('a computer that connected twice is one choice, and says when it can’t be used', () => {
  const older = { ...mac, environmentId: 'm0', lastSeenAt: NOW - 86_400_000 * 2 }
  const [choice, ...rest] = placeChoices([older, mac], { kind: 'mac', environmentId: 'm0' }, NOW)
  assert.equal(rest.length, 0)
  assert.deepEqual([choice!.id, choice!.online, choice!.selected], ['m1', true, true])
  assert.equal(placeChoices([{ ...mac, lastSeenAt: NOW - 600_000 }], { kind: 'cloud' }, NOW)[0]!.online, false)
  assert.equal(computerStateLabel({ online: true, off: true }, NOW), 'Off for agents')
  assert.equal(lastSeenLabel(NOW - 3_600_000, NOW), 'Last seen 1 hour ago')
})

test('folders follow the computer: its own ones there, GitHub only in the cloud', () => {
  const options = { macs: [mac], folders: [{ fileId: 'f', name: 'Website', path: 'Work/Website' }] }
  const repositories = [{ repository: 'northwind/site', installationId: 1 }]
  const there = folderChoices({ computer: { kind: 'mac', environmentId: 'm1' }, folders: [] }, options, repositories)
  assert.deepEqual([there.computer.map((item) => item.title), there.files.length, there.github.length], [['site'], 1, 0])
  const cloud = folderChoices({ folders: [{ source: 'github', ...repositories[0]! }] }, options, repositories)
  assert.deepEqual([cloud.computer.length, cloud.github[0]!.title, cloud.github[0]!.selected], [0, 'site', true])
  assert.deepEqual(placeLabel({ folders: [] }, null), { computer: 'Cloud', folder: null })
})

test('a cloud computer says who is using it, and each key is typed whole', () => {
  const computer = { status: 'ready', lastActiveAt: NOW - 1_000 } as never
  assert.equal(cloudComputerState(computer, 'Nova', 'me', NOW), 'On, Nova is using it')
  assert.equal(cloudComputerState({ ...(computer as object), controlledByUserId: 'me' } as never, 'Nova', 'me', NOW), 'On, you’re in control')
  assert.equal(lastUsedLabel(NOW - 7_200_000, NOW), '2 hours ago')
  assert.deepEqual(keyPress('A'), { key: 'A', code: 'KeyA', keyCode: 65, shiftKey: true })
  assert.deepEqual(keyPress('|'), { key: '|', code: 'Backslash', keyCode: 220, shiftKey: true })
  assert.deepEqual(keyPress('-'), { key: '-', code: 'Minus', keyCode: 189, shiftKey: false })
  assert.equal(keyPress('’')?.key, "'")
  assert.equal(typeKeyScript('🙂'), null)
})
