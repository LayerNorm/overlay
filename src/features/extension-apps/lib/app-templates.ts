/** Starting points for a new app. Each is one self-contained HTML document. */
export interface AppTemplate {
  id: string
  name: string
  description: string
  html: string
}

const BASE_STYLE = `
  :root { color-scheme: light dark; --bg: #fff; --fg: #111; --muted: #6b7280; --card: #f6f6f7; --border: #e5e7eb; --accent: #111; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0b0b0c; --fg: #f4f4f5; --muted: #a1a1aa; --card: #18181b; --border: #27272a; --accent: #f4f4f5; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px; }
  h1 { font-size: 22px; margin: 0 0 4px; } p.sub { color: var(--muted); margin: 0 0 24px; }
  input, button { font: inherit; color: inherit; }
  input { width: 100%; padding: 9px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); }
  button { padding: 9px 14px; border-radius: 10px; border: 1px solid var(--accent); background: var(--accent); color: var(--bg); cursor: pointer; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px; }`

export const BLANK_APP_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>My app</title>
<style>${BASE_STYLE}
</style>
</head>
<body>
<main>
  <h1>My app</h1>
  <p class="sub">Edit the HTML to build your app. Scripts run in a sandbox.</p>
  <div class="card"><button id="btn">Clicked 0 times</button></div>
</main>
<script>
  let count = 0
  document.getElementById('btn').addEventListener('click', (e) => { e.target.textContent = 'Clicked ' + (++count) + ' times' })
</script>
</body>
</html>
`

export const APP_TEMPLATES: readonly AppTemplate[] = [
  {
    id: 'checklist',
    name: 'Checklist',
    description: 'A simple to-do list that remembers items in this browser.',
    html: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Checklist</title>
<style>${BASE_STYLE}
  form { display: flex; gap: 8px; margin-bottom: 16px; }
  ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
  li { display: flex; align-items: center; gap: 10px; }
  li.done span { text-decoration: line-through; color: var(--muted); }
  li button { margin-left: auto; background: transparent; color: var(--muted); border-color: var(--border); padding: 4px 10px; }
</style>
</head>
<body>
<main>
  <h1>Checklist</h1>
  <p class="sub"><span id="left">0</span> left</p>
  <form id="form"><input id="text" placeholder="Add an item" autocomplete="off" /><button>Add</button></form>
  <ul id="list"></ul>
</main>
<script>
  const KEY = 'checklist-items'
  let items = []
  try { items = JSON.parse(localStorage.getItem(KEY) || '[]') } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(items)) } catch (e) {} }
  function render() {
    const list = document.getElementById('list')
    list.innerHTML = ''
    items.forEach((item, i) => {
      const li = document.createElement('li')
      li.className = 'card' + (item.done ? ' done' : '')
      const box = document.createElement('input'); box.type = 'checkbox'; box.checked = item.done; box.style.width = 'auto'
      box.onchange = () => { item.done = box.checked; save(); render() }
      const label = document.createElement('span'); label.textContent = item.text
      const del = document.createElement('button'); del.textContent = 'Remove'
      del.onclick = () => { items.splice(i, 1); save(); render() }
      li.append(box, label, del); list.append(li)
    })
    document.getElementById('left').textContent = items.filter(i => !i.done).length
  }
  document.getElementById('form').onsubmit = (e) => {
    e.preventDefault()
    const input = document.getElementById('text')
    if (!input.value.trim()) return
    items.push({ text: input.value.trim(), done: false }); input.value = ''; save(); render()
  }
  render()
</script>
</body>
</html>
`,
  },
  {
    id: 'kpi-dashboard',
    name: 'KPI dashboard',
    description: 'Metric cards and a bar chart, ready for your own numbers.',
    html: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>KPI dashboard</title>
<style>${BASE_STYLE}
  main { max-width: 960px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .label { color: var(--muted); font-size: 12px; } .value { font-size: 26px; font-weight: 600; } .delta { font-size: 12px; color: #16a34a; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 180px; padding-top: 8px; }
  .bar { flex: 1; background: var(--accent); border-radius: 6px 6px 0 0; position: relative; }
  .bar span { position: absolute; bottom: -20px; left: 0; right: 0; text-align: center; font-size: 11px; color: var(--muted); }
</style>
</head>
<body>
<main>
  <h1>KPI dashboard</h1>
  <p class="sub">Replace the data in the script with your own.</p>
  <div class="grid" id="cards"></div>
  <div class="card"><div class="label">Weekly signups</div><div class="bars" id="bars"></div><div style="height:20px"></div></div>
</main>
<script>
  const metrics = [
    { label: 'Revenue', value: '$48.2k', delta: '+12%' },
    { label: 'Active users', value: '3,904', delta: '+5%' },
    { label: 'Conversion', value: '4.8%', delta: '+0.6pt' },
    { label: 'NPS', value: '62', delta: '+3' },
  ]
  const weeks = [120, 180, 150, 220, 260, 240, 310, 290]
  document.getElementById('cards').innerHTML = metrics.map(m =>
    '<div class="card"><div class="label">' + m.label + '</div><div class="value">' + m.value + '</div><div class="delta">' + m.delta + '</div></div>').join('')
  const max = Math.max(...weeks)
  document.getElementById('bars').innerHTML = weeks.map((w, i) =>
    '<div class="bar" style="height:' + (w / max * 100) + '%" title="' + w + '"><span>W' + (i + 1) + '</span></div>').join('')
</script>
</body>
</html>
`,
  },
]
