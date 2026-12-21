import { realpath, stat } from 'node:fs/promises'
import { extname } from 'node:path'

/**
 * Files a reply's link may open in their own app. They are media and documents that only show content. Anything else
 * (programs, scripts, installers, app bundles, web pages, Office files with macros) is shown in its folder instead, so a link
 * the agent wrote can never run a program, even when something it read told it to.
 */
const OPENABLE_EXTENSIONS = new Set([
  '.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi',
  '.mp3', '.wav', '.m4a', '.aac', '.flac', '.aiff', '.ogg',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.tif', '.tiff', '.bmp',
  '.pdf', '.txt', '.md', '.csv', '.log',
])

export type LocalFileAction = 'open' | 'reveal'

/**
 * What a link to `path` does. A plain folder opens in Finder. A folder with an extension may be a bundle (`.app`,
 * `.pkg`, `.workflow`) that macOS would run, so it is only shown.
 */
export function localFileAction(path: string, isDirectory: boolean): LocalFileAction {
  const extension = extname(path).toLowerCase()
  if (isDirectory) return extension ? 'reveal' : 'open'
  return OPENABLE_EXTENSIONS.has(extension) ? 'open' : 'reveal'
}

/** Opens or shows a file or folder that a reply links to. Links are resolved first, so the check sees the real file. */
export async function openLocalFile(
  path: string,
  shell: { openPath(path: string): Promise<string>; showItemInFolder(path: string): void },
): Promise<{ shown: 'opened' | 'revealed' }> {
  // Asking Windows for a file on another computer sends it the person's sign-in.
  if (/^[\\/]{2}/.test(path)) throw new Error('Files on another computer can’t be opened from a reply.')
  let real: string
  try {
    real = await realpath(path)
  } catch {
    throw new Error('That file isn’t on this computer any more.')
  }
  const action = localFileAction(real, (await stat(real)).isDirectory())
  if (action === 'reveal') {
    shell.showItemInFolder(real)
    return { shown: 'revealed' }
  }
  const failure = await shell.openPath(real)
  if (failure) throw new Error(`Couldn’t open that file: ${failure}`)
  return { shown: 'opened' }
}
