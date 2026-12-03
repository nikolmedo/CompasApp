import { soundName } from '../audio/sounds'
import { isPluginSound } from '../core/plugins'
import { useT } from '../i18n/strings'
import { openPluginEditor } from '../state/plugins'
import { useStore } from '../state/store'

/** A mark beside a sound whose plugin the host could not open, with the reason as its tooltip. */
export function PluginWarning({ sound }: { sound: string }) {
  const t = useT()
  const failure = useStore((s) => s.pluginFailures[sound])
  const plugins = useStore((s) => s.plugins)
  if (!failure) return null
  const message = t(failure).replace('{name}', soundName(sound, plugins, t('pluginUnknown')))
  return (
    <span className="plugin-warning" role="img" title={message} aria-label={message}>
      !
    </span>
  )
}

/**
 * The button that opens a channel's plugin window. While the plugin is still opening it shows, disabled, with a
 * spinner, so a layer never looks idle when its plugin takes a few seconds to load.
 */
export function PluginEditorButton({ channelId, sound }: { channelId: string; sound: string }) {
  const t = useT()
  const failed = useStore((s) => s.pluginFailures[sound] !== undefined)
  const unavailable = useStore((s) => s.pluginScan === 'unavailable')
  const open = useStore((s) => s.pluginsOpen.includes(channelId))
  const editor = useStore((s) => s.pluginEditors.includes(channelId))
  if (!isPluginSound(sound) || failed || unavailable || (open && !editor)) return null
  if (!open) {
    return (
      <button type="button" className="plugin-editor loading" disabled aria-busy="true" title={t('pluginLoading')} aria-label={t('pluginLoading')}>
        <span className="spinner" aria-hidden="true" />
      </button>
    )
  }
  return (
    <button type="button" className="plugin-editor" title={t('pluginEditor')} aria-label={t('pluginEditor')} onClick={() => openPluginEditor(channelId)}>
      ⧉
    </button>
  )
}
