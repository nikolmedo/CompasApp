import { useRef, useState } from 'react'
import { CATEGORIES, INSTRUMENTS, KITS, kitById, soundName } from '../audio/sounds'
import { isPluginSound, openingTab, pickerTabs, pluginSound, type SoundTab } from '../core/plugins'
import { userSound } from '../core/userSounds'
import { useT } from '../i18n/strings'
import { useStore } from '../state/store'
import { PluginEditorButton, PluginWarning } from './PluginWarning'

export interface SoundPickerProps {
  /** Unique popover id. */
  id: string
  /** Current sound id (built-in, `user:<path>`, or `vst3:<classId>`). */
  sound: string
  /** Engine channel id used to read plugin program names and open plugin editors. */
  channelId: string
  /** When true, lists drum kits instead of melodic instruments. */
  drums?: boolean
  /** Accessible label for the trigger button. */
  label?: string
  /** Compact trigger styling (used in Groove's dense track headers and kit bar). */
  compact?: boolean
  onChange: (sound: string) => void
}

/**
 * Shared sound & kit picker popover for both Play and Groove, with library tabs (Own / External)
 * and instant search across built-in sounds, user sounds, and VST3 plugins.
 */
export function SoundPicker({ id, sound, channelId, drums = false, label, compact = false, onChange }: SoundPickerProps) {
  const t = useT()
  const library = useStore((s) => s.library)
  const plugins = useStore((s) => s.plugins)
  const userSounds = useStore((s) => s.userSounds)
  const tabs = pickerTabs(library, plugins.length)
  const [tab, setTab] = useState<SoundTab>(() => openingTab(tabs, sound))
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const shown = tabs.includes(tab) ? tab : tabs[0]
  // A plugin that names its selected program (preset) shows it beside its own name.
  const program = useStore((s) => (isPluginSound(sound) ? s.pluginParams[channelId]?.program ?? null : null))
  const named = drums && !isPluginSound(sound) ? kitById(sound).name : soundName(sound, plugins, t('pluginUnknown'))
  const current = program ? `${named} · ${program}` : named

  // The player's own sounds from the sound folder head the app's own library, kits for drums, instruments otherwise.
  const mine = userSounds.filter((item) => (item.kind === 'kit') === drums).map((item) => ({ id: userSound(item.id), name: item.name }))
  const rawGroups =
    shown === 'external'
      ? plugins.length ? [{ title: t('libraryExternal'), items: plugins.map((plugin) => ({ id: pluginSound(plugin.id), name: plugin.name })) }] : []
      : [
          ...(mine.length ? [{ title: t('mySounds'), items: mine }] : []),
          ...(drums
            ? [{ title: t('kits'), items: KITS.map((kit) => ({ id: kit.id, name: kit.name })) }]
            : CATEGORIES.map((category) => ({
                title: t(category),
                items: INSTRUMENTS.filter((instrument) => instrument.category === category),
              }))),
        ]

  const needle = query.trim().toLowerCase()
  const groups = needle
    ? rawGroups
        .map((group) => {
          const titleMatch = group.title.toLowerCase().includes(needle)
          const items = titleMatch ? group.items : group.items.filter((item) => item.name.toLowerCase().includes(needle))
          return { ...group, items }
        })
        .filter((group) => group.items.length > 0)
    : rawGroups

  return (
    <>
      <span className={`sound-row${compact ? ' compact' : ''}`}>
        <button
          type="button"
          className={`sound${compact ? ' compact' : ''}`}
          popoverTarget={id}
          aria-label={label ? `${label}: ${current}` : undefined}
          title={`${current} · ${t('chooseSound')}`}
        >
          {current}
        </button>
        <PluginWarning sound={sound} />
        <PluginEditorButton channelId={channelId} sound={sound} />
      </span>
      <div
        ref={panel}
        id={id}
        popover="auto"
        className={`picker${drums ? ' kits' : ''}`}
        onToggle={(event) => {
          if (event.newState !== 'open') {
            setQuery('')
            return
          }
          setTab(openingTab(tabs, sound))
          const el = event.currentTarget
          requestAnimationFrame(() => el.querySelector('.current')?.scrollIntoView({ block: 'nearest' }))
        }}
      >
        <div className="picker-head">
          <input
            ref={searchRef}
            type="search"
            className="picker-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchSounds')}
            aria-label={t('searchSounds')}
          />
          <button
            type="button"
            className="picker-close"
            aria-label={t('dismiss')}
            title={`${t('dismiss')} (Esc)`}
            onClick={() => panel.current?.hidePopover()}
          >
            ×
          </button>
        </div>
        {tabs.length > 1 && (
          <div className="picker-tabs" role="tablist">
            {tabs.map((name) => (
              <button key={name} type="button" role="tab" aria-selected={name === shown} className={name === shown ? 'on' : ''} onClick={() => setTab(name)}>
                {t(name === 'own' ? 'libraryOwn' : 'libraryExternal')}
              </button>
            ))}
          </div>
        )}
        {shown === 'external' && !plugins.length && <p className="hint picker-empty">{t('externalEmpty')}</p>}
        {needle && groups.length === 0 && <p className="hint picker-empty">{t('noMatchingSounds')}</p>}
        {groups.map((group) => (
          <div key={group.title}>
            <h4>{group.title}</h4>
            {group.items.map((item) => (
              <button key={item.id} type="button" className={item.id === sound ? 'current' : ''} onClick={() => onChange(item.id)}>
                {item.name}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}
