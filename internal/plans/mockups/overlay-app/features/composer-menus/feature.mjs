// A message box that starts at one line, composer and @ menus, private thread titles and reply alignment, placed into the real app. A proposal: production is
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

/** Replaces text that must be there exactly once. */
function swap(source, find, replacement) {
  if (source.split(find).length !== 2) throw new Error(`[mockup] expected one ${JSON.stringify(find.slice(0, 90))}`)
  return source.replace(find, () => replacement)
}

/** A patch that rewrites a whole file. */
function rewrite(file, edit, imports) {
  const source = readFileSync(new URL(file, root), 'utf8')
  const next = edit(source)
  if (next === source) throw new Error(`[mockup] ${file}: nothing to change`)
  return { file, imports, replace: [[source, next]] }
}

/** The message box: + and send stay at the bottom corners, and the text grows up between them. */
function messageBox(source) {
  let next = swap(source, `      <PromptInputBody>
        {props.currentTabScope`, `      <PromptInputBody className="flex items-end gap-1 p-1.5!">
        {props.textOnly ? null : <AttachMenu {...props} mixedFileInputRef={mixedFileInputRef} />}
        <div className={\`min-w-0 flex-1 \${props.textOnly ? 'pl-2' : 'pl-0.5'}\`}>
        {props.currentTabScope`)
  next = swap(next, '        <MentionInput\n', '        <ComposerChips {...props} />\n        <MentionInput\n')
  next = swap(next, `        <ComposerControls
          {...props}
          mixedFileInputRef={mixedFileInputRef}
        />
`, '        </div>\n        <ComposerSend {...props} />\n')
  const chips = next.slice(next.indexOf('        {props.capabilities.memory && props.capabilities.vectorSearch && !props.memoryEnabled'), next.indexOf('      </PromptInputTools>'))
  const send = next.slice(next.indexOf('      {props.queue?.running && props.hasComposerText ? ('), next.indexOf('    </PromptInputFooter>'))
    .replace('className="shrink-0" onClick', 'className="size-8! shrink-0 rounded-[10px]!" onClick')
    .replace('<PromptInputSubmit\n', '<PromptInputSubmit\n            className="size-8! rounded-[10px]!"\n')
  next = between(next, 'type ComposerControlsProps', 'function mentionReferenceLabel(', `function ComposerChips(props: any) {
  const memoryOff = props.capabilities.memory && props.capabilities.vectorSearch && !props.memoryEnabled
  if (!memoryOff && !props.generationChip && !props.selectedToolIds.some((id: any) => isToolRequestEnabled(id, props))) return null
  return <div data-composer-chips className="flex flex-wrap gap-1.5 pt-0.5 pb-1">
${chips.replace('map((toolId)', 'map((toolId: any)')}
  </div>
}

function ComposerSend(props: any) {
  return <>
${send}
  </>
}

`)
  return between(next, '          {viewProps.afterComposerContent ? viewProps', '        </div>\n      </div>\n    </>', `          <ComposerBelow
            left={viewProps.afterComposerContent ?? (viewProps.mode === 'chat'
              ? <p className="h-6 min-w-0 flex-1 truncate px-1.5 text-[11px] leading-6 text-(--muted-light)">Overlay can make mistakes. Check important info.</p>
              : null)}
            queueing={Boolean(viewProps.queue?.running && viewProps.hasComposerText)}
            steerKey={steerShortcutLabel()}
            contextUsage={viewProps.contextUsage}
            controls={<>{viewProps.composerControls}{viewProps.modelControl}</>}
          />
`)
}

/** The @ menu in the same style: one-line rows, no lines between them, and a plain way back from a category. */
function mentionMenu(source) {
  let next = swap(source, "`flex w-full items-center gap-2.5 px-3 ${compact ? 'py-1.5' : 'py-2'} text-left text-xs transition-colors ${", "`flex h-8 w-full shrink-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-normal text-(--foreground) transition-colors ${compact ? '' : ''} ${")
  next = swap(next, `      ? 'bg-(--surface-muted) text-(--foreground)'
      : 'text-(--muted) hover:bg-(--surface-muted)'`, `      ? 'bg-(--foreground)/7'
      : ''`)
  next = swap(next, 'return <Icon size={14} strokeWidth={1.75} className={className} />', "return <Icon size={15} strokeWidth={1.75} className={\`text-(--muted) \${className ?? ''}\`} />")
  next = swap(next, `    <div className="border-t border-(--border)">
      <OptionButton`, `    <div>
      <OptionButton`)
  next = swap(next, '<Upload size={12} strokeWidth={1.75} className="shrink-0 opacity-70" />', '<Upload size={15} strokeWidth={1.75} className="shrink-0 text-(--muted)" />')
  next = swap(next, 'Upload a file...', 'Upload a file…')
  next = swap(next, "label: 'MCP Servers'", "label: 'MCP servers'")
  next = swap(next, '<ChevronRight size={12} strokeWidth={1.75} className="shrink-0 opacity-50" />', '<ChevronRight size={14} strokeWidth={1.75} className="shrink-0 text-(--muted-light)" />')
  next = swap(next, 'text-[10px] text-(--muted-light) max-w-[100px]', 'max-w-28 text-xs text-(--muted-light)')
  next = next.replaceAll('truncate font-medium', 'truncate').replaceAll('flex-1 font-medium', 'flex-1').replaceAll('<span className="font-medium">', '<span>')
    .replaceAll('className="shrink-0 opacity-70"', 'className="shrink-0"')
  next = between(next, '    <div className="flex items-center gap-1.5 border-b', 'function LoadingMentions', `    <Button variant="ghost" type="button" onClick={onBack} aria-label="Back to all mentions"
      className={unstyledButton('flex h-8 w-full shrink-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-normal text-(--muted) hover:text-(--foreground)')}>
      <ChevronLeft size={15} strokeWidth={1.75} className="shrink-0" />
      <span>{meta.label}</span>
    </Button>
  )
}

`)
  next = swap(next, 'fixed z-50 w-72 max-h-80 overflow-hidden rounded-xl border border-(--border) bg-(--surface-elevated) shadow-xl flex flex-col', 'fixed z-50 flex max-h-80 w-64 flex-col overflow-hidden rounded-xl bg-(--menu-fill) p-1 shadow-xl')
  // Clicking a row must not take the cursor out of the message box: typing then searches the open category.
  next = swap(next, '      ref={popupRef}\n', '      ref={popupRef}\n      onMouseDown={(event) => event.preventDefault()}\n')
  return swap(next, 'const popupWidth = 288', 'const popupWidth = 256')
}

const chat = 'src/features/chat/components/'
const react = 'packages/overlay-chat-react/src/components/'

const feature = {
  out: 'composer-menus.html',
  title: 'Overlay | Composer menus mockup',
  // Sentences in a tooltip read better left-aligned and at normal weight.
  // The message box stands out from the page: clearly lighter in dark mode (it is darker today), light gray in light
  // mode. Menus are a step further from it, so they stand out over the box too.
  css: `
[data-slot=tooltip-content] { text-align: left !important; font-weight: 400 !important; text-wrap: wrap !important }
:root { --menu-fill: var(--surface-elevated) }
[data-theme='dark'] { --menu-fill: color-mix(in srgb, var(--foreground) 17%, var(--surface-elevated)) }
[data-app-shell]:has([data-double-sidebar]) [data-slot='prompt-input'] { background: color-mix(in srgb, var(--foreground) 5%, var(--shell-panel, var(--background))); border-color: var(--shell-outline, var(--border)) }
[data-theme='dark'] [data-app-shell]:has([data-double-sidebar]) [data-slot='prompt-input'] {
  background: color-mix(in srgb, var(--foreground) 10%, var(--shell-panel, var(--background))); border-color: color-mix(in srgb, var(--foreground) 8%, transparent)
}
@media (min-width: 640px) { [data-composer-below] [data-tour='model-picker'] :is(button, span) { max-width: 280px } }
[data-composer-chips] :is(.rounded-full.border), [data-slot='prompt-input-body'] .mb-2.flex-wrap > .group {
  background: color-mix(in srgb, var(--foreground) 7%, transparent); border-color: transparent
}`,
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
    onMention={() => props.textareaRef.current?.openMentionPopup()}
    onToggleTool={props.onToggleTool}
    onToggleMemory={props.onToggleMemory}
  />
}

`)
      return messageBox(withMenu)
        .replace("label: 'Web Search'", "label: 'Web search'")
        .replace("    Icon: MousePointerClick,\n  },\n]", "    Icon: MousePointerClick,\n  },\n  { id: 'media' as never, label: 'Generate media', description: '', Icon: ImagePlay },\n]")
    }, `import { ComposerBelow, PlusMenu } from ${components}\nimport { ImagePlay } from 'lucide-react'\n`),
    rewrite(`${chat}chat-interface/mention-input-dom.ts`, (source) => swap(source, 'const MIN_EDITOR_HEIGHT = 44', 'const MIN_EDITOR_HEIGHT = 32')),
    rewrite(`${chat}chat-interface/MentionInput.tsx`, (source) => swap(source, 'min-h-11', 'min-h-8')),
    rewrite('src/components/mentions/MentionPopup.tsx', mentionMenu, "import { ChevronLeft } from 'lucide-react'\n"),
    rewrite('packages/overlay-ui/src/components/overlays/DelayedTooltip.tsx', (source) => [
      ["  side = 'top',\n", "  side = 'top',\n  sideOffset,\n"],
      ["  side?: 'top' | 'bottom' | 'left' | 'right'\n", "  side?: 'top' | 'bottom' | 'left' | 'right'\n  sideOffset?: number\n"],
      ['side={side} className', 'side={side} {...(sideOffset === undefined ? {} : { sideOffset })} className'],
    ].reduce((text, [find, replacement]) => swap(text, find, replacement), source)),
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
` + swap(source.slice(end), `      <PrivateSwitch shown={local} onMakePrivate={onMakePrivate} disabled={connecting || switching} />
      <span className="flex-1" />
`, `      <span className="flex-1" />
      <PrivateSwitch shown={local} onMakePrivate={onMakePrivate} disabled={connecting || switching} />
`)
    }, `import { FolderMenu, RunsOnMenu, folderPlace } from ${components}\n`),
    rewrite(`${chat}private-threads/CloudSyncChoice.tsx`, (source) => (
      swap(between(source, 'export function CloudSyncChoice(', '/** After the first message', 'export { SyncMenu as CloudSyncChoice }\n\n'),
        'className="inline-flex h-6 min-w-0', 'className="order-last inline-flex h-6 min-w-0')
    ), `import { SyncMenu } from ${components}\n`),
    rewrite(`${chat}private-threads/PrivateThreadExperience.tsx`, (original) => {
      const source = swap(original, '        <NotSyncedLabel />\n', '        <span className="flex-1" />\n        <NotSyncedLabel />\n')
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
      <span className="flex-1" />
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
