import { checkRelease, DOWNLOAD_STALL_MS, needsCheck, nextUpdateState, releaseThenInstall, type UpdaterEvent } from '../core/update'
import type { PluginBridge } from '../audio/pluginRack'
import type { SoundBridge } from '../audio/userSounds'
import type { MidiBridge } from './midiHelper'
import { disconnectMidi } from './performer'
import { get, set } from './store'

interface AppInfo {
  version: string
  packaged: boolean
  platform: string
  arch: string
  /** True where the app downloads and installs updates by itself (the Windows installer build). */
  selfUpdate?: boolean
}

/** Exposed by electron/preload.cjs. Absent when the renderer runs in a plain browser. */
interface CompasBridge {
  appInfo(): Promise<AppInfo | null>
  latestRelease(): Promise<{ ok: true; release: unknown } | { ok: false; error: string }>
  checkUpdates(): Promise<void>
  installUpdate(): Promise<void>
  onUpdateEvent(listener: (event: UpdaterEvent) => void): () => void
  midi?: MidiBridge
  plugins?: PluginBridge
  sounds?: SoundBridge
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
let lastEventAt = 0

/** Manual path: read the latest release and offer its installer as a link. */
async function checkLatestRelease(bridge: CompasBridge, app: AppInfo) {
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
}

export function checkForUpdates(): Promise<void> {
  const bridge = window.compas
  if (!bridge || !info || !needsCheck(get().update, Date.now() - lastEventAt)) return Promise.resolve()
  const app = info
  // In the background path the state follows the events the main process sends.
  running ??= (app.selfUpdate ? bridge.checkUpdates().catch(() => {}) : checkLatestRelease(bridge, app)).finally(() => {
    running = null
  })
  return running
}

/** Closing the MIDI ports takes a few milliseconds; a driver that takes longer must not leave Restart doing nothing. */
const RELEASE_LIMIT_MS = 2_000
let installing = false

/** Releases the MIDI ports, then quits, installs the downloaded update and starts the new version. */
export function installUpdate() {
  const bridge = window.compas
  if (!bridge || installing) return
  installing = true
  void releaseThenInstall(disconnectMidi, () => bridge.installUpdate().catch(() => {}), RELEASE_LIMIT_MS).finally(() => {
    // Install errors come back as update events; the button must work again so the user can retry.
    installing = false
  })
}

/** Reads the app version, then checks shortly after launch and every few hours. Automatic checks run only in installed builds. */
export async function startUpdateChecks(): Promise<() => void> {
  const bridge = window.compas
  if (!bridge) return () => {}
  info = await bridge.appInfo().catch(() => null)
  if (!info) return () => {}
  set({ appVersion: info.version })
  if (!info.packaged) return () => {}
  const onEvent = (event: UpdaterEvent) => {
    lastEventAt = Date.now()
    const update = nextUpdateState(get().update, event)
    if (update !== get().update) set({ update })
  }
  const unsubscribe = info.selfUpdate ? bridge.onUpdateEvent(onEvent) : () => {}
  const scheduled = () => {
    if (get().checkUpdates && get().update.status !== 'available') void checkForUpdates()
  }
  const first = setTimeout(scheduled, FIRST_CHECK_MS)
  const every = setInterval(scheduled, CHECK_EVERY_MS)
  // A download that stops sending events is restarted instead of showing "Downloading…" until the next launch.
  const watchdog = setInterval(() => {
    if (get().update.status === 'downloading') void checkForUpdates()
  }, DOWNLOAD_STALL_MS / 3)
  return () => {
    unsubscribe()
    clearTimeout(first)
    clearInterval(every)
    clearInterval(watchdog)
  }
}
