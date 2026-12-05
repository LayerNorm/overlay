/**
 * What someone typed into the loading screen's message box before the real composer was ready. The real composer
 * takes it once, when it first mounts, so typing during startup is never lost. In memory only: a reload starts empty.
 */
let draft = { text: '', focused: false }

export function setEarlyComposerDraft(next: { text: string; focused: boolean }): void {
  draft = next
}

/** The early text without taking it: the loading screen passes through several stages, each a new box. */
export function peekEarlyComposerDraft(): { text: string; focused: boolean } {
  return draft
}

/** The early text and whether the early box had focus, cleared so only one composer adopts it. */
export function takeEarlyComposerDraft(): { text: string; focused: boolean } {
  const taken = draft
  draft = { text: '', focused: false }
  return taken
}
