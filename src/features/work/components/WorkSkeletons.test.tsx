import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WorkBodySkeleton } from './WorkSkeletons'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('every Work view loads clear of the floating header', () => {
  for (const view of ['list', 'board', 'timeline'] as const) {
    assert.match(renderToStaticMarkup(<WorkBodySkeleton view={view} />), /pt-\(--bar-inset\)/)
  }
})

test('list rows use the loaded rows\' surface and height', () => {
  const markup = renderToStaticMarkup(<WorkBodySkeleton view="list" />)
  assert.equal(markup.match(/class="soft-row/g)?.length, 5)
  assert.equal(markup.match(/class="soft-group"/g)?.length, 2)
})

test('the board shows five columns', () => {
  assert.equal(renderToStaticMarkup(<WorkBodySkeleton view="board" />).match(/sm:min-w-42/g)?.length, 5)
})
