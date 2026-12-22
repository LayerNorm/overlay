import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppBreadcrumbContext, AppBreadcrumbs } from './AppBreadcrumbs'
import { Input } from '@overlay/ui/primitives'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('the trail holds only the pages above this one, and the sidebar already says which section it is', () => {
  const html = renderToStaticMarkup(
    <AppBreadcrumbContext.Provider value={{ items: [{ label: 'Workspace' }, { label: 'Work' }] }}>
      <AppBreadcrumbs items={[{ label: 'Board' }]} title="Launch plan" />
    </AppBreadcrumbContext.Provider>,
  )
  assert.match(html, /aria-label="Breadcrumb"/)
  assert.equal(html.match(/data-slot="breadcrumb-separator"/g)?.length, 1)
  assert.match(html, /Board[\s\S]*Launch plan/)
  assert.doesNotMatch(html, /Workspace|>Work</)
  assert.equal(html.match(/aria-current="page"/g)?.length, 1)
})

test('a page with no name of its own shows its section', () => {
  const html = renderToStaticMarkup(
    <AppBreadcrumbContext.Provider value={{ items: [{ label: 'Workspace' }, { label: 'Work' }] }}>
      <AppBreadcrumbs />
    </AppBreadcrumbContext.Provider>,
  )
  assert.match(html, />Work</)
  assert.doesNotMatch(html, /Workspace/)
})

test('an editable current note title does not inherit disabled link semantics', () => {
  const html = renderToStaticMarkup(
    <AppBreadcrumbs title={<Input aria-label="Note title" defaultValue="Weekly report" />} />,
  )
  assert.match(html, /aria-current="page"/)
  assert.match(html, /aria-label="Note title"/)
  assert.doesNotMatch(html, /aria-disabled=|role="link"| disabled(?:=|\/?\>)/)
})

test('links compose with the app router and preserve the page heading', () => {
  const html = renderToStaticMarkup(
    <AppBreadcrumbContext.Provider value={{
      items: [{ label: 'Work' }],
      renderLink: (item, className) => <a href={item.href} className={className}>{item.label}</a>,
    }}>
      <AppBreadcrumbs asHeading items={[{ label: 'Work', href: '/app/work' }]} title="Organization" />
    </AppBreadcrumbContext.Provider>,
  )
  assert.equal(html.match(/data-slot="breadcrumb-link"/g)?.length, 1)
  assert.equal(html.match(/aria-current="page"/g)?.length, 1)
  assert.match(html, /<h1[^>]*><span[^>]*data-slot="breadcrumb-page"[^>]*>Organization<\/span><\/h1>/)
  assert.doesNotMatch(html, /<a[^>]*>\s*<a/)
})
