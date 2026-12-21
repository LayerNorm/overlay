/**
 * Paths on a person's own computer, as the page and the server see them. Windows paths look like `C:\Users\sam\Work`;
 * macOS and Linux ones like `/Users/sam/Work`. Windows network paths are not folders an agent can be given.
 */
const WINDOWS = /^[A-Za-z]:[\\/]/

export function isWindowsPath(path: string): boolean {
  return WINDOWS.test(path)
}

export function isFullLocalPath(path: string): boolean {
  return isWindowsPath(path) || (path.startsWith('/') && !path.startsWith('//'))
}

/** Without a separator at the end, except for a drive or the root itself. */
export function trimLocalPath(path: string): string {
  if (!isWindowsPath(path)) return path.replace(/\/+$/, '') || '/'
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed.length === 2 ? `${trimmed}\\` : trimmed
}

/** The last part of a path. A backslash is an ordinary character in macOS and Linux names. */
export function localPathName(path: string): string {
  return path.split(isWindowsPath(path) ? /[\\/]/ : '/').filter(Boolean).pop() ?? path
}

/** Adds `/`-separated parts to a full path, with the computer's own separator. */
export function joinLocalPath(base: string, ...parts: string[]): string {
  const rest = parts.filter(Boolean).join('/')
  if (!rest) return base
  if (!isWindowsPath(base)) return `${base.replace(/\/+$/, '')}/${rest}`
  return `${base.replace(/[\\/]+$/, '')}\\${rest.replaceAll('/', '\\')}`
}

/** Whether `path` is `root` or inside it. Windows ignores case. */
export function isInsideLocalPath(root: string, path: string): boolean {
  const comparable = (value: string) => isWindowsPath(value) ? trimLocalPath(value).replaceAll('/', '\\').toLowerCase() : trimLocalPath(value)
  const outer = comparable(root)
  const inner = comparable(path)
  const separator = isWindowsPath(root) ? '\\' : '/'
  return inner === outer || inner.startsWith(outer.endsWith(separator) ? outer : `${outer}${separator}`)
}
