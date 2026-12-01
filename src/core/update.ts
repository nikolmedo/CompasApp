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
