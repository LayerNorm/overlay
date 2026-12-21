const SAFE_ENVIRONMENT_KEYS = [
  'HOME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'PATH',
  'TMPDIR',
  'XDG_CACHE_HOME',
  '__CF_USER_TEXT_ENCODING'
] as const

/** Windows programs don't start, or can't find the person's folders, without these. */
const WINDOWS_ENVIRONMENT_KEYS = [
  'ALLUSERSPROFILE', 'APPDATA', 'ComSpec', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'NUMBER_OF_PROCESSORS', 'OS', 'PATHEXT',
  'PROCESSOR_ARCHITECTURE', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'PUBLIC', 'SystemDrive',
  'SystemRoot', 'TEMP', 'TMP', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'windir'
] as const

/** The person's shell, and what a browser window needs to open on their desktop. */
const LINUX_ENVIRONMENT_KEYS = [
  'DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'SHELL', 'USER', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_CONFIG_HOME',
  'XDG_CURRENT_DESKTOP', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE'
] as const

export function createLocalHelperEnvironment(
  source: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {}
  const keys: readonly string[] = [
    ...SAFE_ENVIRONMENT_KEYS,
    ...(platform === 'win32' ? WINDOWS_ENVIRONMENT_KEYS : platform === 'linux' ? LINUX_ENVIRONMENT_KEYS : [])
  ]
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string' && value.length > 0) {
      environment[key] = value
    }
  }
  // The app's window trusts the certificates this computer trusts. The host does too, so threads also work behind a
  // company proxy or with a self-hosted server that has its own certificate authority.
  if (platform === 'win32' || platform === 'linux') environment.NODE_USE_SYSTEM_CA = '1'
  return environment
}
