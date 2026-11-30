// Composer menus, private thread titles and reply alignment, placed into the real app. A proposal: production is
// unchanged. Uses the private-thread feature's sample threads.
//   MOCKUP_FEATURE=composer-menus node internal/plans/mockups/overlay-app/build.mjs
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../../../../../', import.meta.url)
const source = (name) => JSON.stringify(fileURLToPath(new URL(name, import.meta.url)))
const components = source('./components.tsx')

/** Replaces the text from `start` up to (not including) `end`, each of which must be there. */
function between(source, start, end, replacement) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error(`[mockup] missing ${JSON.stringify(from < 0 ? start : end)}`)
  return source.slice(0, from) + replacement + source.slice(to)
}

/** A patch that rewrites a whole file. */
function rewrite(file, edit, imports) {
  const source = readFileSync(new URL(file, root), 'utf8')
  const next = edit(source)
  if (next === source) throw new Error(`[mockup] ${file}: nothing to change`)
  return { file, imports, replace: [[source, next]] }
}

const chat = 'src/features/chat/components/'
const react = 'packages/overlay-chat-react/src/components/'

const feature = {
  out: 'composer-menus.html',
  title: 'Overlay | Composer menus mockup',
  // Sentences in a tooltip read better left-aligned and at normal weight.
  css: '[data-slot=tooltip-content] { text-align: left !important; font-weight: 400 !important; text-wrap: wrap !important }',
  patches: [
    {
      file: 'internal/plans/mockups/overlay-app/entry.tsx',
      imports: `import { installComposerMenuFixtures } from ${source('./fixtures.ts')}\n`,
      replace: [['installFixtures()\n', 'installFixtures()\ninstallComposerMenuFixtures()\n']],
    },
    rewrite(`${chat}ChatComposer.tsx`, (source) => {
      const withMenu = between(source, 'function AttachMenu(props', 'function isToolRequestEnabled(', `function AttachMenu(props: any) {
  return <PlusMenu
    files={props.capabilities.files}
    memory={props.capabilities.memory && props.capabilities.vectorSearch ? props.memoryEnabled : null}
    tools={TOOL_REQUEST_OPTIONS.filter((tool) => isToolRequestEnabled(tool.id, props)).map((tool) => ({ id: tool.id, label: tool.label, Icon: tool.Icon, selected: props.selectedToolIds.includes(tool.id) }))}
    onAttach={() => props.mixedFileInputRef.current?.click()}
    onToggleTool={props.onToggleTool}
    onToggleMemory={props.onToggleMemory}
  />
}

`)
      return withMenu
        .replace("label: 'Web Search'", "label: 'Web search'")
        .replace("    Icon: MousePointerClick,\n  },\n]", "    Icon: MousePointerClick,\n  },\n  { id: 'media' as never, label: 'Generate media', description: '', Icon: ImagePlay },\n]")
    }, `import { PlusMenu } from ${components}\nimport { ImagePlay } from 'lucide-react'\n`),
    // Agent threads ignore these choices today; here they are kept.
    rewrite(`${chat}DirectMessageExperience.parts.tsx`, (source) => source
      .replace("  const locked = Boolean(guided?.locked)\n", "  const locked = Boolean(guided?.locked)\n  const requested = useRequestedTools()\n")
      .replace('        selectedToolIds: [],\n', '        selectedToolIds: requested.ids as never,\n')
      .replace('        onToggleTool: () => {},\n', '        onToggleTool: requested.toggle,\n')
      .replace('        onRemoveTool: () => {},\n', '        onRemoveTool: requested.toggle,\n'),
    `import { useRequestedTools } from ${components}\n`),
    rewrite(`${chat}thread-work/ThreadWorkFooter.tsx`, (source) => {
      const start = source.lastIndexOf('      <DropdownMenu>', source.indexOf('aria-label="Where this thread runs"'))
      const end = source.indexOf('      <PrivateSwitch shown')
      return source.slice(0, start) + `      <RunsOnMenu
        label={connecting ? 'Connecting…' : where}
        local={local}
        disabled={connecting}
        computerName={thisComputer.name}
        canRunHere={Boolean(options?.localComputer)}
        hasCloud={Boolean(options?.cloud)}
        onThisComputer={() => void controls.chooseThisComputer()}
        onCloud={controls.chooseCloud}
        onSettings={() => router.push('/app/settings?section=desktop')}
      />
      <FolderMenu
        label={folder ? folderLabel(folder) : 'No folder'}
        github={folder?.source === 'github'}
        disabled={connecting}
        onOpen={controls.loadRepositories}
        items={[
          { key: 'none', title: 'No folder', selected: !folder, onSelect: () => controls.chooseFolder(null) },
          ...groups.flatMap((group) => group.choices.map((choice) => ({
            key: choice.key,
            title: choice.title,
            ...folderPlace(choice.folder),
            github: choice.folder.source === 'github',
            selected: selected(choice),
            onSelect: () => controls.chooseFolder(choice.folder),
          }))),
        ]}
        onChoose={local ? () => void controls.chooseLocalFolder() : undefined}
        onGitHub={local ? undefined : controls.connectGitHub}
      />
` + source.slice(end)
    }, `import { FolderMenu, RunsOnMenu, folderPlace } from ${components}\n`),
    rewrite(`${chat}private-threads/CloudSyncChoice.tsx`, (source) => (
      between(source, 'export function CloudSyncChoice(', '/** After the first message', 'export { SyncMenu as CloudSyncChoice }\n\n')
    ), `import { SyncMenu } from ${components}\n`),
    rewrite(`${chat}private-threads/PrivateThreadExperience.tsx`, (source) => {
      const start = source.lastIndexOf('      <DropdownMenu>', source.indexOf('aria-label="Folder this thread works in"'))
      const end = source.indexOf('      <CloudSyncChoice', start)
      return source.slice(0, start) + `      <FolderMenu
        label={folderLabelText}
        disabled={busy}
        items={[
          { key: 'files', title: 'Overlay Files', selected: !thread.folder, onSelect: () => void onFolder(null) },
          ...(thread.folder ? [thread.folder, ...folders] : folders).map((path) => ({
            key: path, title: folderName(path), ...folderPlace({ source: 'mac', path }),
            selected: path === thread.folder, onSelect: () => void onFolder(path),
          })),
        ]}
        onChoose={() => { void bridge.call('localComputer.chooseFolder', undefined).then((chosen) => { if (chosen) void onFolder(chosen.path) }).catch(NOOP) }}
      />
` + source.slice(end)
    }, `import { FolderMenu, folderPlace } from ${components}\n`),
    // Every part of a reply is padded 4px on the left; without it, replies start where the agent's name does.
    ...[
      'transcript/AssistantSegmentItem.tsx', 'transcript/ChatExchange.tsx', 'exchange/tool-call-rows.tsx',
      'exchange/reasoning-block.tsx', 'exchange/trace-step.tsx', 'exchange/worked-for-group.tsx',
      'exchange/draft-suggestion-card.tsx', 'ai-elements/tool-approval.tsx',
    ].map((file) => rewrite(react + file, (source) => source.replace(/(["'` ])px-1(?=[ "'`])/g, '$1pr-1'))),
  ],
}

export default feature
