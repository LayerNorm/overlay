import styles from './story.module.css'

/** The story's flights: icons and the first task travel from the page into the sidebar, drawn on a layer above both. */

type Sleep = (ms: number) => Promise<void>

/** An icon appears in the middle of the page with its name, then lands in its place in the sidebar. */
export async function flyIcon({ slot, stage, main, layer, label, sleep }: { slot: HTMLElement; stage: HTMLElement; main: HTMLElement; layer: HTMLElement; label: string; sleep: Sleep }) {
  const box = stage.getBoundingClientRect(), area = main.getBoundingClientRect()
  const x = area.left - box.left + area.width / 2 - 42, y = box.height * 0.44 - 42, at = `translate(${x}px, ${y}px)`
  const scrim = document.createElement('div')
  scrim.className = styles.scrim
  Object.assign(scrim.style, { left: `${area.left - box.left}px`, top: `${area.top - box.top}px`, width: `${area.width}px`, height: `${area.height}px` })
  const caption = document.createElement('div')
  caption.className = styles.tileLabel
  caption.textContent = label
  Object.assign(caption.style, { left: `${x + 42}px`, top: `${y + 98}px` })
  const tile = document.createElement('div')
  tile.className = styles.tile
  tile.innerHTML = slot.querySelector('svg')?.outerHTML.replace(/width="\d+"/, 'width="34"').replace(/height="\d+"/, 'height="34"') ?? ''
  tile.querySelector('svg')?.setAttribute('style', 'opacity:1;transform:none')
  layer.append(scrim, tile, caption)
  tile.animate([{ opacity: 0, transform: `${at} scale(.4)` }, { opacity: 1, transform: `${at} scale(1)` }], { duration: 480, easing: 'cubic-bezier(.3,1.5,.5,1)', fill: 'forwards' })
  try { await sleep(1250) } catch (stop) { scrim.remove(); caption.remove(); tile.remove(); throw stop }
  scrim.classList.add(styles.hide); caption.classList.add(styles.hide)
  window.setTimeout(() => { scrim.remove(); caption.remove() }, 450)
  const target = slot.getBoundingClientRect()
  const to = `translate(${target.left - box.left + target.width / 2 - 42}px, ${target.top - box.top + target.height / 2 - 42}px) scale(${36 / 84})`
  tile.animate([{ opacity: 1, transform: `${at} scale(1)` }, { opacity: 1, transform: to }], { duration: 720, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'forwards' })
  try { await sleep(700) } finally { tile.remove() }
}

/** The name beside an icon that has just landed. */
export function showTip({ slot, stage, layer, label }: { slot: HTMLElement; stage: HTMLElement; layer: HTMLElement; label: string }) {
  const target = slot.getBoundingClientRect(), box = stage.getBoundingClientRect()
  const tip = document.createElement('div')
  tip.className = styles.tip
  tip.textContent = label
  Object.assign(tip.style, { left: `${target.right - box.left + 10}px`, top: `${target.top - box.top + target.height / 2}px` })
  layer.append(tip)
  window.setTimeout(() => tip.remove(), 1800)
}

/** A copy of the card shrinks into a place in the sidebar. */
export async function flyCard({ card, slot, stage, layer, sleep }: { card: HTMLElement; slot: HTMLElement; stage: HTMLElement; layer: HTMLElement; sleep: Sleep }) {
  const box = stage.getBoundingClientRect(), from = card.getBoundingClientRect(), to = slot.getBoundingClientRect()
  const ghost = card.cloneNode(true) as HTMLElement
  ghost.querySelectorAll('input').forEach((input, index) => { input.value = card.querySelectorAll('input')[index]?.value ?? '' })
  Object.assign(ghost.style, { position: 'absolute', left: `${from.left - box.left}px`, top: `${from.top - box.top}px`, width: `${from.width}px`, margin: '0' })
  layer.append(ghost)
  card.style.visibility = 'hidden'
  const dx = to.left + to.width / 2 - (from.left + from.width / 2), dy = to.top + to.height / 2 - (from.top + from.height / 2)
  ghost.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.06)`, opacity: 0.2 }], { duration: 680, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'forwards' })
  try { await sleep(660) } finally { ghost.remove() }
}
