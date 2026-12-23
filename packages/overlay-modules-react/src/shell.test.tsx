import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppBreadcrumbContext, AppScreenHeader, AppScreenShell } from './shell'

test('the sidebar button comes first, then Back, then the title pill', () => {
  const html = renderToStaticMarkup(
    <AppBreadcrumbContext.Provider value={{ leading: <span>Sidebar button</span>, items: [{ label: 'Agents' }] }}>
      <AppScreenHeader leading={<span>Back control</span>} title="Agent editor" />
    </AppBreadcrumbContext.Provider>,
  )
  assert.match(html, /Sidebar button[\s\S]*Back control[\s\S]*Agent editor/)
  assert.doesNotMatch(html, />Agents</)
})

test('search comes before a page\'s actions, and its title is the heading', () => {
  const html = renderToStaticMarkup(<AppScreenHeader title="Work" metadata="3 open" search="Search tasks" actions="New task" />)
  assert.ok(html.indexOf('3 open') < html.indexOf('Search tasks'))
  assert.ok(html.indexOf('Search tasks') < html.indexOf('New task'))
  assert.match(html, /<h1[^>]*>[\s\S]*Work/)
})

test('the pill opens a page\'s views only when there is more than one', () => {
  const view = (id: string) => ({ id, label: id })
  const render = (ids: string[]) => renderToStaticMarkup(
    <AppBreadcrumbContext.Provider value={{ items: [], views: { items: ids.map(view), activeId: 'List', onSelect: () => {} } }}>
      <AppScreenHeader title="List" views />
    </AppBreadcrumbContext.Provider>,
  )
  assert.match(render(['List', 'Board']), /aria-haspopup="menu"/)
  assert.doesNotMatch(render(['List']), /aria-haspopup/)
})

test('extra controls move behind three dots on a narrow window', () => {
  const html = renderToStaticMarkup(<AppScreenHeader title="Chat" extras={<span>Model</span>} />)
  assert.match(html, /class="[^"]*max-md:hidden[^"]*"><span>Model/)
  assert.match(html, /aria-label="More options"/)
})

test('right panels preserve their width without external width control', () => {
  const html = renderToStaticMarkup(<AppScreenShell rightPanel={<div>Details</div>} rightPanelOpen />)
  assert.match(html, /--app-screen-panel-width:384px/)
  assert.match(html, /aria-hidden="true"/)
  assert.match(html, /lg:relative/)
  assert.doesNotMatch(html, /lg:static/)
  const controlled = renderToStaticMarkup(<AppScreenShell rightPanel={<div>Details</div>} rightPanelWidth={480} onRightPanelResize={() => {}} />)
  assert.match(controlled, /--app-screen-panel-width:480px/)
})

test('screen shell exposes separate main and right-panel surfaces for both panel modes', () => {
  for (const mode of ['docked', 'floating'] as const) {
    const html = renderToStaticMarkup(
      <AppScreenShell rightPanel={<div>Sources</div>} rightPanelMode={mode}>
        <span>Conversation</span>
      </AppScreenShell>,
    )
    assert.match(html, /data-slot="app-screen-shell"/)
    assert.match(html, /data-slot="app-screen-layout"/)
    assert.match(html, /data-slot="app-screen-main"[\s\S]*Conversation[\s\S]*data-slot="app-screen-right-panel"/)
    assert.match(html, new RegExp(`data-slot="app-screen-right-panel" data-mode="${mode}"`))
    assert.match(html, /Sources/)
  }
})
