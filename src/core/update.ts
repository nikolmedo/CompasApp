/** Where releases are published. The Electron main process fetches `RELEASES_API`; nothing else talks to the network. */
export const RELEASES_API = 'https://api.github.com/repos/nikolmedo/CompasApp/releases/latest'
export const RELEASES_PAGE = 'https://github.com/nikolmedo/CompasApp/releases/latest'
const PAGE_PREFIX = 'https://github.com/nikolmedo/CompasApp/releases/'
const DOWNLOAD_PREFIX = 'https://github.com/nikolmedo/CompasApp/releases/download/'

export type UpdateCheck =
  | { kind: 'available'; version: string; pageUrl: string; downloadUrl: string }
  | { kind: 'current' }
  | { kind: 'invalid' }

export interface ReleaseAsset {
  name?: unknown
  browser_download_url?: unknown
}

/** Dotted numeric versions, leading `v` ignored. A pre-release sorts before its release (`1.0.0-rc.1` < `1.0.0`). */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string) => {
    const [core, pre = ''] = version.trim().replace(/^v/i, '').split('-', 2)
    return { parts: core.split('.').map((part) => Number.parseInt(part, 10) || 0), pre }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.parts.length, pb.parts.length); i++) {
    const diff = (pa.parts[i] ?? 0) - (pb.parts[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (pa.pre === pb.pre) return 0
  if (!pa.pre) return 1
  if (!pb.pre) return -1
  return pa.pre < pb.pre ? -1 : 1
}

/**
 * Download link of the installer that fits this computer, matching `artifactName` in package.json.
 * Windows ships one installer for x64 and arm64; macOS ships one disk image per architecture.
 */
export function installerFor(assets: readonly ReleaseAsset[], platform: string, arch: string): string | undefined {
  const matches = (name: string) => {
    const lower = name.toLowerCase()
    if (platform === 'win32') return lower.includes('-setup-') && lower.endsWith('.exe')
    if (platform === 'darwin') return lower.endsWith(`-mac-${arch}.dmg`)
    return false
  }
  const found = assets.find(
    (asset) =>
      typeof asset.name === 'string' &&
      typeof asset.browser_download_url === 'string' &&
      asset.browser_download_url.startsWith(DOWNLOAD_PREFIX) &&
      matches(asset.name),
  )
  return found?.browser_download_url as string | undefined
}

/**
 * Reads the GitHub "latest release" response. A newer version counts only once its installer for this platform
 * is attached, because the release workflow uploads the files minutes after the release is published.
 */
export function checkRelease(release: unknown, currentVersion: string, platform: string, arch: string): UpdateCheck {
  if (!release || typeof release !== 'object') return { kind: 'invalid' }
  const data = release as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown }
  if (typeof data.tag_name !== 'string' || !data.tag_name) return { kind: 'invalid' }
  if (data.draft === true || data.prerelease === true) return { kind: 'current' }
  const version = data.tag_name.replace(/^v/i, '')
  if (compareVersions(version, currentVersion) <= 0) return { kind: 'current' }
  const downloadUrl = installerFor(Array.isArray(data.assets) ? data.assets : [], platform, arch)
  if (!downloadUrl) return { kind: 'current' }
  const pageUrl = typeof data.html_url === 'string' && data.html_url.startsWith(PAGE_PREFIX) ? data.html_url : RELEASES_PAGE
  return { kind: 'available', version, pageUrl, downloadUrl }
}

/**
 * What the app shows about updates. `available` is the manual path (macOS): a link to the installer.
 * `downloading` and `downloaded` are the background path (Windows): the installer is fetched by itself and
 * the user only chooses when to restart. `downloaded.error` means installing failed and can be retried.
 */
export type UpdateState =
  | { status: 'idle' | 'checking' | 'current' }
  | { status: 'error'; error: string }
  | { status: 'available'; version: string; pageUrl: string; downloadUrl: string }
  | { status: 'downloading'; version: string; percent: number; pageUrl: string }
  | { status: 'downloaded'; version: string; pageUrl: string; error?: string }

/** Events forwarded by electron/main.cjs from electron-updater. `code` is electron-updater's error code. */
export type UpdaterEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string }
  | { type: 'not-available' }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string; code?: string }

/** A release without latest.yml yet (its files are still uploading) or no release at all: nothing to install. */
const NOTHING_TO_INSTALL = new Set(['ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS'])

/**
 * A download with no event for this long is treated as stuck. electron-updater drops a silent socket after 60 s
 * and reports an error, so this only catches the cases where no event arrives at all.
 */
export const DOWNLOAD_STALL_MS = 3 * 60 * 1000

/** Whether a check should run now. A finished download waits for the restart; a running one is left alone until it goes quiet. */
export function needsCheck(state: UpdateState, msSinceLastEvent: number): boolean {
  if (state.status === 'downloaded') return false
  if (state.status === 'downloading') return msSinceLastEvent >= DOWNLOAD_STALL_MS
  return true
}

/**
 * Runs `release` and then `install`, once. The installer force-kills the app shortly after it starts; a process killed
 * while a MIDI driver is still closing its ports can hang unkillable and keep its files locked, so the old version's
 * uninstaller fails ("uninstallFailed: 2"). Releasing first lets the app exit cleanly. A release that fails or never
 * settles must not block the update, so it is bounded by `limitMs`.
 */
export async function releaseThenInstall(release: () => Promise<unknown>, install: () => unknown, limitMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs)
  })
  try {
    await Promise.race([release().catch(() => undefined), limit])
  } finally {
    clearTimeout(timer)
  }
  install()
}

export function releasePageFor(version: string): string {
  return `${PAGE_PREFIX}tag/v${version.replace(/^v/i, '')}`
}

/** Folds one background-updater event into the update state. */
export function nextUpdateState(state: UpdateState, event: UpdaterEvent): UpdateState {
  const busy = state.status === 'downloading' || state.status === 'downloaded'
  switch (event.type) {
    case 'checking':
      return busy ? state : { status: 'checking' }
    case 'available':
      return { status: 'downloading', version: event.version, percent: 0, pageUrl: releasePageFor(event.version) }
    case 'not-available':
      // A download only sees a check when the stall watchdog runs one, so "nothing newer" ends it.
      return state.status === 'checking' || state.status === 'downloading' ? { status: 'current' } : state
    case 'progress': {
      if (state.status !== 'downloading' || !Number.isFinite(event.percent)) return state
      const percent = Math.round(Math.min(100, Math.max(0, event.percent)))
      return percent === state.percent ? state : { ...state, percent }
    }
    case 'downloaded':
      return { status: 'downloaded', version: event.version, pageUrl: releasePageFor(event.version) }
    case 'error':
      if (state.status === 'downloaded') return { ...state, error: event.message }
      if (state.status === 'checking' && event.code && NOTHING_TO_INSTALL.has(event.code)) return { status: 'current' }
      return { status: 'error', error: event.message }
  }
}
