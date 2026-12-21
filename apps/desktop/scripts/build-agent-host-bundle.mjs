import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'

// Assembles agent-host-bundle/runtime (`node`, `overlay-agent-host.mjs`, `agent-desktop` and
// `agent-desktop-macos-helper`): the Node.js runtime and the Agent Host that the app starts for threads on this
// computer, so nobody has to install Node.js, and agent-desktop, which the host runs to use apps through the
// accessibility tree. All are pinned: Node.js by the checksum of its official archive and of the extracted binary
// (native-artifacts.json), the host and agent-desktop by agent-host-bundle/package-lock.json, and agent-desktop's
// binaries again by their checksums. electron-builder signs and notarizes every binary here with the app.
const NODE_VERSION = '24.22.3'
// The bundle is built on the system it is for: it runs the result before finishing. The Mac binary's own checksum is in
// native-artifacts.json with the other Mac binaries, which are signed with the app.
const NODE_BUILDS = {
  'darwin-arm64': {
    extension: 'tar.gz', binary: 'bin/node', name: 'node',
    archiveSha256: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd'
  },
  'linux-x64': {
    extension: 'tar.gz', binary: 'bin/node', name: 'node',
    archiveSha256: '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2',
    sha256: 'a7ec1b37e6ff9d187e4198c5b6df9a4eb1c74dd31804fb3bac55cc4ceca1ac01'
  },
  'win32-x64': {
    extension: 'zip', binary: 'node.exe', name: 'node.exe',
    archiveSha256: 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f',
    sha256: '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6'
  }
}
const nodeBuild = NODE_BUILDS[`${process.platform}-${process.arch}`]
if (!nodeBuild) throw new Error(`Overlay Desktop has no Agent Host bundle for ${process.platform}-${process.arch}`)
const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const NODE_ARCHIVE = `node-v${NODE_VERSION}-${windows ? 'win' : process.platform}-${process.arch}`
const NODE_ARCHIVE_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ARCHIVE}.${nodeBuild.extension}`
const NODE_ARCHIVE_SHA256 = nodeBuild.archiveSha256
// `--from-source` bundles this checkout's packages/overlay-agent-host instead of the published package, to try host
// changes before they are released. Releases never use it.
const fromSource = process.argv.includes('--from-source')

const root = path.resolve(import.meta.dirname, '..')
const bundle = path.join(root, 'agent-host-bundle')
const runtime = path.join(bundle, 'runtime')
const nodeBinary = path.join(runtime, nodeBuild.name)
const hostCli = path.join(runtime, 'overlay-agent-host.mjs')
const stamp = path.join(runtime, '.bundle-stamp')
// agent-desktop (vercel-labs/agent-desktop, Apache-2.0): the npm package ships prebuilt binaries for every platform;
// only the Apple silicon CLI and its helper are copied. Its install script is never run. 1.3.1 was released from
// commit b0b7277bea09b770ef9d1fb45aad667bc432cd57.
const AGENT_DESKTOP_VERSION = '1.3.1'
const AGENT_DESKTOP_INTEGRITY = 'sha512-5pBKkFkdB/VIAWRfqoA8lYp5/fenfxUHI15Pc4k8Nn2LmLxxo1PkAb0WLypknyOCczuIwuzFp/rZHGGawEV+hw=='
// agent-desktop is used on macOS only.
const AGENT_DESKTOP_FILES = !mac ? [] : [
  ['agent-desktop-darwin-arm64', 'agent-desktop'],
  ['agent-desktop-macos-helper-darwin-arm64', 'agent-desktop-macos-helper']
]

/** Node's Windows archive has the same license text with Windows line endings. */
const licenseText = (file) => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const macNode = JSON.parse(fs.readFileSync(path.join(root, 'native-artifacts.json'), 'utf8')).artifacts.find(
  (artifact) => artifact.path === 'agent-host-bundle/runtime/node'
)
if (!macNode) throw new Error('native-artifacts.json does not pin agent-host-bundle/runtime/node')
const pinnedNode = mac ? macNode : { sha256: nodeBuild.sha256, licenseFile: macNode.licenseFile }
const pinnedAgentDesktop = AGENT_DESKTOP_FILES.map(([, name]) => {
  const pin = JSON.parse(fs.readFileSync(path.join(root, 'native-artifacts.json'), 'utf8')).artifacts.find(
    (artifact) => artifact.path === `agent-host-bundle/runtime/${name}`
  )
  if (!pin) throw new Error(`native-artifacts.json does not pin agent-host-bundle/runtime/${name}`)
  return pin
})
const lockedAgentDesktop = JSON.parse(fs.readFileSync(path.join(bundle, 'package-lock.json'), 'utf8')).packages['node_modules/agent-desktop']
if (lockedAgentDesktop?.version !== AGENT_DESKTOP_VERSION || lockedAgentDesktop?.integrity !== AGENT_DESKTOP_INTEGRITY) {
  throw new Error(`agent-host-bundle/package-lock.json must pin agent-desktop ${AGENT_DESKTOP_VERSION} with ${AGENT_DESKTOP_INTEGRITY}`)
}
const wanted = `${NODE_ARCHIVE_SHA256}:${sha256(path.join(bundle, 'package-lock.json'))}`

if (
  !fromSource &&
  fs.existsSync(stamp) &&
  fs.readFileSync(stamp, 'utf8') === wanted &&
  fs.existsSync(hostCli) &&
  sha256(nodeBinary) === pinnedNode.sha256 &&
  pinnedAgentDesktop.every((pin) => fs.existsSync(path.join(root, pin.path)) && sha256(path.join(root, pin.path)) === pin.sha256)
) {
  console.log('Agent host bundle is up to date.')
  process.exit(0)
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-agent-host-'))
try {
  fs.rmSync(runtime, { recursive: true, force: true })
  fs.mkdirSync(runtime, { recursive: true })

  const archive = path.join(work, `node.${nodeBuild.extension}`)
  const response = await fetch(NODE_ARCHIVE_URL)
  if (!response.ok) throw new Error(`Node.js download failed (${response.status})`)
  fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
  if (sha256(archive) !== NODE_ARCHIVE_SHA256) throw new Error('Node.js archive checksum does not match the pin')
  // Windows' own tar reads zip files; Git's, which may come first on PATH, doesn't.
  const tar = windows ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar'
  execFileSync(tar, ['-xf', archive, '-C', work, `${NODE_ARCHIVE}/${nodeBuild.binary}`, `${NODE_ARCHIVE}/LICENSE`])
  fs.copyFileSync(path.join(work, NODE_ARCHIVE, nodeBuild.binary), nodeBinary)
  fs.chmodSync(nodeBinary, 0o755)
  if (sha256(nodeBinary) !== pinnedNode.sha256) {
    throw new Error(`Node.js binary is ${sha256(nodeBinary)}, the pin is ${pinnedNode.sha256}`)
  }
  if (licenseText(path.join(work, NODE_ARCHIVE, 'LICENSE')) !== licenseText(path.join(root, pinnedNode.licenseFile))) {
    throw new Error(`${pinnedNode.licenseFile} is not the license of Node.js ${NODE_VERSION}`)
  }

  const stage = path.join(work, 'stage')
  fs.mkdirSync(stage)
  for (const file of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(bundle, file), path.join(stage, file))
  execFileSync(windows ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: stage, stdio: 'inherit', shell: windows })
  const repository = path.resolve(root, '../..')
  if (fromSource) execFileSync('bun', ['run', '--cwd', 'packages/overlay-agent-host', 'build'], { cwd: repository, stdio: 'inherit', shell: windows })
  // One file with the host and its dependencies: electron-builder leaves
  // node_modules folders out of extra resources, and the host reads nothing
  // from its own package folder.
  await build({
    // Paths in the output are relative to this, so it is the same on every machine.
    absWorkingDir: fromSource ? repository : stage,
    entryPoints: [fromSource ? 'packages/overlay-agent-host/dist/cli.js' : 'node_modules/@layernorm/overlay-agent-host/dist/cli.js'],
    outfile: hostCli,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    // The host's model SDKs pull in CommonJS packages that call require(); an ESM bundle has no require of its own.
    banner: { js: "import { createRequire as __overlayCreateRequire } from 'node:module'; const require = __overlayCreateRequire(import.meta.url);" },
    logLevel: 'warning'
  })

  for (const [index, [packaged, name]] of AGENT_DESKTOP_FILES.entries()) {
    const destination = path.join(runtime, name)
    fs.copyFileSync(path.join(stage, 'node_modules/agent-desktop/bin', packaged), destination)
    fs.chmodSync(destination, 0o755)
    if (sha256(destination) !== pinnedAgentDesktop[index].sha256) {
      throw new Error(`${name} is ${sha256(destination)}, native-artifacts.json pins ${pinnedAgentDesktop[index].sha256}`)
    }
  }

  // The bundled runtime must start the bundled host with nothing else on PATH.
  const usage = spawnSync(nodeBinary, [hostCli, '--help'], { env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' })
  if (!`${usage.stdout}${usage.stderr}`.includes('overlay-agent-host connect')) {
    throw new Error(`The bundled host did not start: ${usage.stderr || usage.error?.message}`)
  }
  fs.writeFileSync(stamp, fromSource ? 'source' : wanted)
  if (/\/Users\/|\/var\/folders\//.test(fs.readFileSync(hostCli, 'utf8'))) {
    throw new Error('The bundled host contains a private workstation path')
  }
  console.log(`Built agent-host-bundle/runtime with Node.js ${NODE_VERSION}${fromSource ? ' and the host from this checkout' : ''}.`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
