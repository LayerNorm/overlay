/* eslint-disable @typescript-eslint/no-require-imports */
// Mounts the native transcript list in Chromium through react-native-web, over the real paging helper and an in-memory
// thread. react-native-web has no `maintainVisibleContentPosition`, so the fixture applies the iOS rule after each commit.
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { build } = require('esbuild')
const { chromium } = require('playwright')

const fixture = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { Text, TextInput, View } from 'react-native'
  import { TranscriptList } from '../components/chat/TranscriptList'
  import { watchMessageWindow } from '../services/messageWindow'
  import { NO_TRANSCRIPT_PAGING, transcriptPaging } from '../lib/transcriptPaging'
  import { server, watches } from 'fixture-convex'

  const theme = { textSecondary: '#777', surfaceSubtle: '#222', surfaceElevated: '#333', border: '#444' }
  let pages
  const actions = {
    loadOlder: () => pages.loadOlder(), loadNewer: () => pages.loadNewer(),
    showLatest: () => pages.showLatest(), keepPages: near => pages.keepPages(near),
  }
  const renderRow = row => (
    <View testID="content" style={{ height: row.height, paddingHorizontal: 8 }}>
      <Text nativeID={'row-' + row.index}>{row.text}</Text>
      {row.index === server.last() ? <TextInput accessibilityLabel="Answer" /> : null}
    </View>
  )
  function Thread() {
    const [loaded, setLoaded] = React.useState({ messages: [], paging: NO_TRANSCRIPT_PAGING })
    const [sent, setSent] = React.useState(0)
    const [target, setTarget] = React.useState(null)
    React.useEffect(() => {
      pages = watchMessageWindow({
        query: 'messagePage', args: {}, pageSize: 100,
        replies: { query: 'streams', args: {}, generatingId: () => null },
        onChange: view => setLoaded({ messages: view.rows.map(row => row.message).reverse(), paging: transcriptPaging(view, row => row.id) }),
      })
      return () => pages.stop()
    }, [])
    window.openMessage = index => { pages.openAround(server.place(index)); setTarget({ id: 'm' + index }) }
    window.send = () => { server.add(); setSent(count => count + 1) }
    const live = React.useMemo(() => new Set(loaded.messages.filter(row => row.live).map(row => row.id)), [loaded])
    return <TranscriptList rows={loaded.messages} renderRow={renderRow} paging={loaded.paging} actions={actions} theme={theme}
      followKey={sent} target={target} keepMounted={live} empty={<Text>Nothing here</Text>} />
  }
  window.server = server
  window.activePages = () => watches.filter(watch => watch.active).length
  createRoot(document.getElementById('root')).render(<Thread />)
`

const convex = `
  export const watches = []
  const client = {}
  // Heights vary a lot, like real messages, so a guess is never right.
  const row = index => ({
    message: { id: 'm' + index, index, text: 'Message ' + index, height: 30 + (index * 7919) % 260 }, at: { createdAt: Math.floor(index / 3), insertedAt: index },
  })
  let rows = Array.from({ length: Number(new URLSearchParams(location.hash.slice(1)).get('count')) }, (_, index) => row(index))
  const compare = (left, right) => left.createdAt - right.createdAt || left.insertedAt - right.insertedAt
  const read = ({ direction, newest, oldest, limit }) => {
    const found = rows.filter(({ at }) => (!newest || compare(at, newest) < (newest.inclusive ? 1 : 0)) && (!oldest || compare(at, oldest) > (oldest.inclusive ? -1 : 0)))
    const page = (direction === 'older' ? found.slice(-limit) : found.slice(0, limit)).reverse()
    return { messages: page.map(item => item.message), positions: page.map(item => item.at), complete: page.length === found.length }
  }
  const answer = watch => setTimeout(() => {
    if (!watch.active) return
    const result = read(watch.args)
    const key = JSON.stringify(result)
    if (watch.key === key) return
    watch.key = key
    watch.onValue(result)
  }, 20)
  const changed = () => watches.filter(watch => watch.active).forEach(answer)
  export const server = {
    last: () => rows.length - 1,
    place: index => rows[index].at,
    add: () => { rows = [...rows, row(rows.length)]; changed() },
    setLast: values => { const last = rows.at(-1); rows = [...rows.slice(0, -1), { ...last, message: { ...last.message, ...values } }]; changed() },
    clear: () => { rows = []; changed() },
  }
  export const getMobileConvexClient = () => client
  export const subscribeConvex = (query, args, onValue) => {
    const watch = { args, onValue, active: true }
    watches.push(watch)
    answer(watch)
    return () => { watch.active = false }
  }
`

let browser
let bundle
test.before(async () => {
  const result = await build({
    stdin: { contents: fixture, resolveDir: __dirname, sourcefile: 'transcript-list-fixture.tsx', loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'error',
    alias: {
      react: path.dirname(require.resolve('react/package.json')),
      'react-dom': path.dirname(require.resolve('react-dom/package.json')),
    },
    resolveExtensions: ['.web.tsx', '.tsx', '.web.ts', '.ts', '.web.js', '.js', '.json'],
    define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    plugins: [{ name: 'fixture-convex', setup(setup) {
      // react-native-web always says a screen reader is on, so the page says instead.
      // The fade under the header only draws, and its gradient is a native view.
      setup.onResolve({ filter: /\/TopFade$/ }, () => ({ path: 'top-fade', namespace: 'fade' }))
      setup.onLoad({ filter: /.*/, namespace: 'fade' }, () => ({ contents: 'export const TopFade = () => null; export const BottomFade = () => null', loader: 'js' }))
      // Its movement is a native library's. The box itself is an ordinary view.
      setup.onResolve({ filter: /\/GlidingBox$/ }, () => ({ path: 'gliding-box', namespace: 'box' }))
      setup.onLoad({ filter: /.*/, namespace: 'box' }, () => ({ resolveDir: __dirname, contents: "import React from 'react'; import { View } from 'react-native'; export const GlidingBox = ({ glide, ...props }) => React.createElement(View, props)", loader: 'js' }))
      setup.onResolve({ filter: /^react-native$/ }, () => ({ path: 'react-native', namespace: 'native' }))
      setup.onLoad({ filter: /.*/, namespace: 'native' }, () => ({ resolveDir: __dirname, loader: 'js', contents: `
        import React from 'react'
        import { ScrollView as WebScrollView } from 'react-native-web'
        export * from 'react-native-web'
        // What RCTScrollViewComponentView does once a commit and its layout effects are done: the offset is first kept
        // inside the new content, then moved as far as the first visible child (from the given index) did.
        class HeldScrollView extends React.Component {
          scroll = React.createRef()
          held = null
          scrollToEnd(options) { this.scroll.current.scrollToEnd(options) }
          scrollTo(options) { this.scroll.current.scrollTo(options) }
          getSnapshotBeforeUpdate() {
            if (this.held || !this.props.maintainVisibleContentPosition) return null
            const node = this.scroll.current.getScrollableNode()
            const view = [...node.firstElementChild.children].slice(this.props.maintainVisibleContentPosition.minIndexForVisible)
              .find(child => child.offsetTop + child.offsetHeight > node.scrollTop)
            this.held = { view, top: view?.offsetTop }
            queueMicrotask(() => {
              const { view, top } = this.held
              this.held = null
              const moved = view?.isConnected ? view.offsetTop - top : 0
              if (Math.abs(moved) > 0.5) node.scrollTop += moved
            })
            return null
          }
          componentDidUpdate() {}
          render() {
            return React.createElement(WebScrollView, { ...this.props, ref: this.scroll, style: [this.props.style, { overflowAnchor: 'none' }] })
          }
        }
        export const ScrollView = HeldScrollView
        export const AccessibilityInfo = {
          isScreenReaderEnabled: async () => location.hash.includes('screen-reader'),
          isReduceMotionEnabled: async () => false,
          addEventListener: () => ({ remove() {} }),
        }
      ` }))
      setup.onResolve({ filter: /^(?:fixture-convex|\.\/convexClient)$/ }, () => ({ path: 'fixture-convex', namespace: 'fixture' }))
      setup.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: convex, loader: 'js' }))
    } }],
  })
  bundle = result.outputFiles[0].text
  browser = await chromium.launch({ headless: true })
})
test.after(() => browser?.close())

async function open(count, options = '') {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
  await page.goto(`about:blank#count=${count}${options}`)
  await page.setContent('<style>*{box-sizing:border-box}body{margin:0}#root{width:390px;height:800px;display:flex}</style><div id="root"></div>')
  await page.addScriptTag({ content: bundle })
  await page.evaluate(() => {
    const frames = async (number) => { for (let index = 0; index < number; index++) await new Promise(requestAnimationFrame) }
    const scroller = () => [...document.querySelectorAll('#root div')].find(node => node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'hidden'
      && getComputedStyle(node).overflowY !== 'visible')
    const rowAt = (y) => {
      for (const node of document.querySelectorAll('[id^="row-"]')) {
        const rect = node.parentElement.getBoundingClientRect()
        if (rect.top <= y && rect.bottom > y) return { index: Number(node.id.slice(4)), top: rect.top }
      }
      return null
    }
    // Waits until nothing has moved, mounted or loaded for longer than react-native-web takes to report a scroll.
    const settle = async () => {
      let last = ''
      for (let still = 0, round = 0; still < 10 && round < 400; round++) {
        await frames(1)
        const now = JSON.stringify([scroller()?.scrollTop, scroller()?.scrollHeight, window.activePages(), document.querySelectorAll('[data-testid="content"]').length])
        still = now === last ? still + 1 : 0
        last = now
      }
    }
    const atEnd = () => { const node = scroller(); return node.scrollHeight - node.scrollTop - node.clientHeight }
    Object.assign(window, { frames, scroller, rowAt, settle, atEnd })
  })
  await page.waitForSelector('[data-testid="content"]')
  await page.evaluate(() => window.settle())
  return page
}
const jump = page => page.getByRole('button', { name: 'Jump to latest message' })

test('opens at the newest message with one page and only the rows near the screen', async () => {
  const page = await open(5_000)
  const opened = await page.evaluate(() => ({
    end: window.atEnd(), bottom: window.rowAt(795)?.index, mounted: document.querySelectorAll('[data-testid="content"]').length, pages: window.activePages(),
  }))
  assert.ok(opened.end < 2, `${opened.end}px from the end`)
  assert.equal(opened.bottom, 4_999)
  assert.equal(opened.pages, 1)
  assert.ok(opened.mounted < 40, `${opened.mounted} rows mounted`)
  assert.equal(await jump(page).count(), 0)
  await page.close()
})

test('a screen reader can reach every loaded row, and only those', async () => {
  const page = await open(5_000, '&screen-reader')
  assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('[data-testid="content"]').length, window.activePages()]), [100, 1])
  await page.getByRole('button', { name: 'Load earlier messages' }).click()
  await page.evaluate(() => window.settle())
  assert.ok(await page.evaluate(() => document.querySelectorAll('[data-testid="content"]').length) <= 300)
  await page.close()
})

test('reading to the first message and back never jumps and keeps rows, boxes and subscriptions bounded', async (context) => {
  const page = await open(400)
  const result = await page.evaluate(async () => {
    const most = { mounted: 0, boxes: 0, pages: 0, jump: 0 }
    const look = () => {
      most.mounted = Math.max(most.mounted, document.querySelectorAll('[data-testid="content"]').length)
      most.boxes = Math.max(most.boxes, window.scroller().firstElementChild.children.length)
      most.pages = Math.max(most.pages, window.activePages())
    }
    const read = async (step) => {
      for (let stuck = 0, count = 0; stuck < 3 && count < 150; count++) {
        const from = window.rowAt(400)
        window.scroller().scrollTop += step
        await window.frames(3)
        look()
        // The message in the middle of the screen must stay where it is while pages load and unload around it.
        const reading = window.rowAt(400)
        await window.settle()
        look()
        const node = reading && document.getElementById('row-' + reading.index)
        if (!node) throw new Error('The message being read was unloaded.')
        most.jump = Math.max(most.jump, Math.abs(node.parentElement.getBoundingClientRect().top - reading.top))
        stuck = from && window.rowAt(400)?.index === from.index && window.rowAt(400)?.top === from.top ? stuck + 1 : 0
      }
    }
    await read(-800)
    const first = window.rowAt(1)?.index ?? window.rowAt(60)?.index
    await read(800)
    return { ...most, first, last: window.rowAt(795)?.index, end: window.atEnd() }
  })
  context.diagnostic(`at most ${result.mounted} rows mounted, ${result.boxes} boxes and ${result.pages} subscriptions; largest jump ${result.jump.toFixed(1)}px`)
  assert.equal(result.first, 0)
  assert.equal(result.last, 399)
  assert.ok(result.jump < 2, `moved ${result.jump}px while reading`)
  assert.ok(result.mounted < 70, `${result.mounted} rows mounted`)
  assert.ok(result.pages <= 4, `${result.pages} subscriptions`)
  assert.ok(result.boxes <= 4 * 100 + 1, `${result.boxes} boxes`)
  assert.ok(result.end < 2)
  await page.close()
})

test('new messages follow at the end, leave a reader alone, and jump to latest closes the gap', async () => {
  const page = await open(1_000)
  await page.evaluate(async () => { window.server.add(); await window.settle() })
  assert.equal(await page.evaluate(() => window.rowAt(795)?.index), 1_000)

  await page.evaluate(async () => {
    for (let index = 0; index < 40; index++) { window.scroller().scrollTop -= 1_000; await window.settle() }
  })
  const reading = await page.evaluate(() => window.rowAt(400))
  assert.ok(reading.index < 800)
  await page.evaluate(async () => { window.server.add(); await window.settle() })
  assert.deepEqual(await page.evaluate(() => window.rowAt(400)), reading)

  await jump(page).click()
  await page.evaluate(() => window.settle())
  assert.deepEqual(await page.evaluate(() => [window.rowAt(795)?.index, window.activePages(), Math.round(window.atEnd())]), [1_001, 1, 0])
  assert.equal(await jump(page).count(), 0)

  await page.evaluate(async () => {
    for (let index = 0; index < 40; index++) { window.scroller().scrollTop -= 1_000; await window.settle() }
    window.send()
    await window.settle()
  })
  assert.deepEqual(await page.evaluate(() => [window.rowAt(795)?.index, Math.round(window.atEnd())]), [1_002, 0], 'sending goes to the newest message')
  await page.close()
})

test('a search result opens in the middle of the screen, highlighted, then pages as usual', async () => {
  const page = await open(3_000)
  const middleOf = index => page.evaluate((wanted) => {
    const rect = document.getElementById('row-' + wanted)?.parentElement.getBoundingClientRect()
    return rect && (rect.top + rect.bottom) / 2
  }, index)
  // Next to the newest page, so their pages join, then unloaded, then close to the first message, then near the result before it, then the same one again.
  for (const index of [2_850, 1_500, 1_500, 1_530, 2, 2_500]) {
    await page.evaluate((wanted) => window.openMessage(wanted), index)
    await page.waitForFunction(wanted => {
      const row = document.getElementById('row-' + wanted)?.parentElement.parentElement
      return row && getComputedStyle(row).backgroundColor === 'rgb(34, 34, 34)'
    }, index)
    await page.waitForTimeout(800)
    await page.evaluate(() => window.settle())
    const middle = await middleOf(index)
    if (index > 10) assert.ok(Math.abs(middle - 400) < 2, `message ${index} is at ${middle}`)
    else assert.ok(middle > 0 && middle < 800)
    assert.ok(await page.evaluate(() => window.activePages()) <= 4)
  }
  await page.waitForFunction(() => getComputedStyle(document.getElementById('row-2500').parentElement.parentElement).backgroundColor !== 'rgb(34, 34, 34)')
  await jump(page).click()
  await page.evaluate(() => window.settle())
  assert.deepEqual(await page.evaluate(() => [window.rowAt(795)?.index, window.activePages()]), [2_999, 1])
  await page.close()
})

test('a live reply and a field in use stay mounted off screen, and losing access empties the list', async () => {
  const page = await open(1_000)
  const answer = page.getByLabel('Answer')
  await page.evaluate(async () => { window.server.setLast({ live: true, text: 'Writing' }); await window.settle() })
  await answer.fill('My answer')
  await page.evaluate(async () => {
    for (let index = 0; index < 40; index++) { window.scroller().scrollTop -= 1_000; await window.settle() }
    window.server.setLast({ text: 'Still writing' })
    await window.settle()
  })
  assert.equal(await page.locator('#row-999').textContent(), 'Still writing')
  assert.equal(await answer.inputValue(), 'My answer')
  assert.equal(await answer.evaluate(node => document.activeElement === node), true)
  assert.equal(await page.locator('#row-998').count(), 0, 'its neighbours are not mounted')

  await page.evaluate(async () => { window.server.clear(); await window.settle() })
  assert.equal(await page.locator('[data-testid="content"]').count(), 0)
  await page.getByText('Nothing here').waitFor()
  await page.close()
})
