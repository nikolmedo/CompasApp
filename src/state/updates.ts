import { checkRelease } from '../core/update'
import { get, set } from './store'

interface AppInfo {
  version: string
  packaged: boolean
  platform: string
  arch: string
}

/** Exposed by electron/preload.cjs. Absent when the renderer runs in a plain browser. */
interface CompasBridge {
  appInfo(): Promise<AppInfo | null>
  latestRelease(): Promise<{ ok: true; release: unknown } | { ok: false; error: string }>
}

declare global {
  interface Window {
    compas?: CompasBridge
  }
}

const FIRST_CHECK_MS = 8_000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

let info: AppInfo | null = null
let running: Promise<void> | null = null

export function checkForUpdates(): Promise<void> {
  const bridge = window.compas
  if (!bridge || !info) return Promise.resolve()
  running ??= (async () => {
    const app = info!
    set({ update: { status: 'checking' } })
    const response = await bridge.latestRelease().catch((err: unknown) => ({ ok: false as const, error: String(err) }))
    if (!response.ok) {
      set({ update: { status: 'error', error: response.error } })
      return
    }
    const result = checkRelease(response.release, app.version, app.platform, app.arch)
    if (result.kind === 'available') set({ update: { status: 'available', version: result.version, pageUrl: result.pageUrl, downloadUrl: result.downloadUrl } })
    else if (result.kind === 'current') set({ update: { status: 'current' } })
    else set({ update: { status: 'error', error: 'unexpected response' } })
  })().finally(() => {
    running = null
  })
  return running
}

/** Reads the app version, then checks shortly after launch and every few hours. Automatic checks run only in installed builds. */
export async function startUpdateChecks(): Promise<() => void> {
  const bridge = window.compas
  if (!bridge) return () => {}
  info = await bridge.appInfo().catch(() => null)
  if (!info) return () => {}
  set({ appVersion: info.version })
  if (!info.packaged) return () => {}
  const scheduled = () => {
    if (get().checkUpdates && get().update.status !== 'available') void checkForUpdates()
  }
  const first = setTimeout(scheduled, FIRST_CHECK_MS)
  const every = setInterval(scheduled, CHECK_EVERY_MS)
  return () => {
    clearTimeout(first)
    clearInterval(every)
  }
}
