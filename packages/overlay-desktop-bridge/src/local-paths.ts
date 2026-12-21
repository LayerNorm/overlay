/**
 * A full path on this computer: `/…` on macOS and Linux, `C:\…` on Windows. Windows network paths (`\\server\…`) are
 * not included, because only asking for one sends the person's sign-in to that server.
 */
export function isLocalPath(value: string): boolean {
  return /^(?:\/(?![\\/])|[A-Za-z]:[\\/])/.test(value);
}
