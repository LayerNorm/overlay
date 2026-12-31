import assert from 'node:assert/strict'
import test from 'node:test'
import { fitPhone, withFirstTags, withoutFieldZoom } from './webPage'

test('a page without a viewport gets one, after its doctype, and other pages are left alone', () => {
  assert.equal(fitPhone('<!DOCTYPE html><h1>Hi</h1>'), '<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1"><h1>Hi</h1>')
  assert.match(fitPhone('<h1>Hi</h1>'), /^<!doctype html><meta name="viewport"/)
  const own = '<!doctype html><meta content="width=600" name=viewport><p>Wide</p>'
  assert.equal(fitPhone(own), own)
})

test('field zoom is turned off in the page\'s own viewport', () => {
  assert.match(withoutFieldZoom(fitPhone('<input>')), /initial-scale=1, maximum-scale=1"/)
  const own = '<meta name="viewport" content="width=device-width, maximum-scale=2">'
  assert.equal(withoutFieldZoom(own), own)
})

test('first tags come before everything else in the page', () => {
  assert.equal(withFirstTags('\n<!doctype html>\n<p>', '<meta>'), '\n<!doctype html><meta>\n<p>')
})
