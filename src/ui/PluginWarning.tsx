import { soundName } from '../audio/sounds'
import { useT } from '../i18n/strings'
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
