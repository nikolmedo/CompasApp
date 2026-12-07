import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'
import { CLOCK_OUTPUTS, CLOCK_SOURCES, type ClockOutTo, type ClockSource } from '../core/clock'
import { ACTIONS, DEFAULT_MAPPING } from '../core/mapping'
import { soundName } from '../audio/sounds'
import { SCREEN_THEME_IDS, type ScreenThemeId } from '../core/display'
import { LIBRARIES, type Library } from '../core/plugins'
import { ACTION_LABELS, CHEATS, useT } from '../i18n/strings'
import { connectMidi, disconnectMidi } from '../state/performer'
import { choosePluginFolder, clearPluginFolder, rescanPlugins } from '../state/plugins'
import { chooseSoundFolder, clearSoundFolder, rescanUserSounds } from '../state/userSounds'
import { set, setTabShown, useStore, type Lang, type LearnTarget } from '../state/store'
import { checkForUpdates, installUpdate } from '../state/updates'

const sameTarget = (a: LearnTarget | null, b: LearnTarget) =>
  a !== null && a.type === b.type && (a.type === 'action' ? a.id === (b as typeof a).id : a.index === (b as typeof a).index)

/** One setting: its name and explanation on the left, the control on the right. */
function Setting({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className="setting">
      <div className="setting-text">
        <label htmlFor={id}>{label}</label>
        {hint && <p id={hintId} className="hint">{hint}</p>}
      </div>
      {children(id, hintId)}
    </div>
  )
}

/**
 * An on/off setting drawn as a switch. Chromium has no native `<input switch>` yet, so this is a checkbox with the
 * switch role, restyled in CSS; it keeps the checkbox's keyboard and form behaviour.
 */
function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Setting label={label} hint={hint}>
      {(id, hintId) => (
        <input id={id} type="checkbox" role="switch" className="switch" aria-describedby={hintId} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      )}
    </Setting>
  )
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="card">
      {title && <h3>{title}</h3>}
      {children}
    </div>
  )
}

const CLOCK_SOURCE_LABELS = { internal: 'clockInternal', follow: 'clockFollow' } as const satisfies Record<ClockSource, string>
const CLOCK_OUT_LABELS = { performance: 'clockToPerformance', din: 'clockToDin', both: 'clockToBoth' } as const satisfies Record<ClockOutTo, string>

const THEME_LABELS = {
  default: 'themeDefault', amber: 'themeAmber', lcd: 'themeLcd', paper: 'themePaper', phosphor: 'themePhosphor', ice: 'themeIce',
} as const satisfies Record<ScreenThemeId, string>

function General() {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const keyMarks = useStore((s) => s.keyMarks)
  const showGroove = useStore((s) => s.showGroove)
  const showLessons = useStore((s) => s.showLessons)
  return (
    <>
      <Card title={t('interfaceHeading')}>
        <Setting label={t('language')}>
          {(id) => (
            <select id={id} value={lang} onChange={(e) => set({ lang: e.target.value as Lang })}>
              <option value="es">Español</option>
              <option value="en">English</option>
            </select>
          )}
        </Setting>
        <Toggle label={t('keyMarks')} hint={t('keyMarksHint')} checked={keyMarks} onChange={(on) => set({ keyMarks: on })} />
      </Card>
      <Card title={t('tabs')}>
        <Toggle label={t('showGroove')} hint={t('showGrooveHint')} checked={showGroove} onChange={(on) => setTabShown('groove', on)} />
        <Toggle label={t('showLessons')} hint={t('showLessonsHint')} checked={showLessons} onChange={(on) => setTabShown('learn', on)} />
      </Card>
      <p className="hint saved">{t('savedSettings')}</p>
    </>
  )
}

function Device() {
  const t = useT()
  const status = useStore((s) => s.midiStatus)
  const inputs = useStore((s) => s.inputs)
  const busy = useStore((s) => s.portBusy)
  const firmware = useStore((s) => s.firmware)
  const openMpk4 = useStore((s) => s.openMpk4)
  const processMidi = useStore((s) => s.processMidi)
  const clockOut = useStore((s) => s.clockOut)
  const clockSource = useStore((s) => s.clockSource)
  const clockOutTo = useStore((s) => s.clockOutTo)
  const metronomeMidi = useStore((s) => s.metronomeMidi)
  const deviceDisplay = useStore((s) => s.deviceDisplay)
  const screenTheme = useStore((s) => s.screenTheme)
  const padLights = useStore((s) => s.padLights)
  return (
    <>
      <Card title={t('connectionHeading')}>
        <div className="setting">
          <span className={`dot${inputs.length ? ' on' : ''}`} />
          <strong className="grow">{inputs.length ? t('connected') : t('noDevice')}</strong>
          {status === 'ready'
            ? <button type="button" title={t('disconnectHint')} onClick={() => void disconnectMidi()}>{t('disconnect')}</button>
            : <button type="button" className="primary" onClick={() => void connectMidi()}>{t('connect')}</button>}
        </div>
        {status === 'unsupported' && <p className="error card-note">{t('unsupported')}</p>}
        {status === 'denied' && <p className="error card-note">{t('denied')}</p>}
        {busy && <p className="error card-note" role="alert">{t('busy')}</p>}
        {status === 'ready' && inputs.length === 0 && <p className="hint card-note">{t('noDeviceHint')}</p>}
        {status === 'released' && <p className="hint card-note">{t('disconnectedHint')}</p>}
        {openMpk4 && <p className="hint card-note">{t('openMpk4')}</p>}
        {firmware && <p className="hint card-note">{t('firmware')}: <span className="mono">{firmware}</span></p>}
        {inputs.length > 0 && (
          <div className="card-block">
            <h4>{t('ports')}</h4>
            <ul className="ports">
              {inputs.map((port) => <li key={port.id}><span className="grow">{port.name}</span><span className="tag">{t(port.role)}</span></li>)}
            </ul>
            <p className="hint">{t('portsHint')}</p>
          </div>
        )}
      </Card>
      <Card title={t('mpkHeading')}>
        <Toggle label={t('deviceDisplay')} hint={t('deviceDisplayHint')} checked={deviceDisplay} onChange={(on) => set({ deviceDisplay: on })} />
        <Setting label={t('screenTheme')} hint={t('screenThemeHint')}>
          {(id, hintId) => (
            <select id={id} aria-describedby={hintId} value={screenTheme} onChange={(e) => set({ screenTheme: e.target.value as ScreenThemeId })}>
              {SCREEN_THEME_IDS.map((choice) => <option key={choice} value={choice}>{t(THEME_LABELS[choice])}</option>)}
            </select>
          )}
        </Setting>
        <Toggle label={t('padLights')} hint={t('padLightsHint')} checked={padLights} onChange={(on) => set({ padLights: on })} />
      </Card>
      <Card title={t('midiHeading')}>
        <Setting label={t('clockSource')} hint={t('clockSourceHint')}>
          {(id, hintId) => (
            <select id={id} aria-describedby={hintId} value={clockSource} onChange={(e) => set({ clockSource: e.target.value as ClockSource })}>
              {CLOCK_SOURCES.map((choice) => <option key={choice} value={choice}>{t(CLOCK_SOURCE_LABELS[choice])}</option>)}
            </select>
          )}
        </Setting>
        {clockSource === 'internal' && <Toggle label={t('clockOut')} hint={t('clockOutHint')} checked={clockOut} onChange={(on) => set({ clockOut: on })} />}
        <Setting label={t('clockOutTo')} hint={t('clockOutToHint')}>
          {(id, hintId) => (
            <select id={id} aria-describedby={hintId} value={clockOutTo} onChange={(e) => set({ clockOutTo: e.target.value as ClockOutTo })}>
              {CLOCK_OUTPUTS.map((choice) => <option key={choice} value={choice}>{t(CLOCK_OUT_LABELS[choice])}</option>)}
            </select>
          )}
        </Setting>
        <Toggle label={t('metronomeMidi')} hint={t('metronomeMidiHint')} checked={metronomeMidi} onChange={(on) => set({ metronomeMidi: on })} />
        <Toggle label={t('processMidi')} hint={t('processMidiHint')} checked={processMidi} onChange={(on) => set({ processMidi: on })} />
      </Card>
    </>
  )
}

function Mapping() {
  const t = useT()
  const mapping = useStore((s) => s.mapping)
  const learn = useStore((s) => s.learn)
  const [confirmReset, setConfirmReset] = useState(false)
  const cell = (target: LearnTarget, label: string, value: string) => (
    <button
      key={label}
      type="button"
      className={`map-cell${sameTarget(learn, target) ? ' learning' : ''}`}
      onClick={() => set({ learn: sameTarget(learn, target) ? null : target })}
    >
      <small>{label}</small>
      <span className="mono">{sameTarget(learn, target) ? t('waiting') : value}</span>
    </button>
  )
  return (
    <>
      <Card>
        <p className="hint card-note">{t('mappingHint')}</p>
        <div className="row card-actions">
          <button type="button" onClick={() => set({ learn: { type: 'pad', index: 0 } })}>{t('learnPads')}</button>
          <button type="button" onClick={() => set({ learn: { type: 'knob', index: 0 } })}>{t('learnKnobs')}</button>
          <button type="button" onClick={() => set({ learn: { type: 'action', id: ACTIONS[0] } })}>{t('learnButtons')}</button>
          {learn && <button type="button" onClick={() => set({ learn: null })}>{t('cancel')}</button>}
          <span className="grow" />
          <button type="button" aria-expanded={confirmReset} onClick={() => setConfirmReset(true)} disabled={confirmReset}>{t('reset')}</button>
        </div>
        {confirmReset && (
          <div className="row confirm" role="alert">
            <span className="grow">{t('resetMappingConfirm')}</span>
            <button type="button" className="primary" onClick={() => { set({ mapping: DEFAULT_MAPPING, learn: null }); setConfirmReset(false) }}>{t('resetMappingYes')}</button>
            <button type="button" autoFocus onClick={() => setConfirmReset(false)}>{t('cancel')}</button>
          </div>
        )}
      </Card>
      <Card title={`${t('padsChannel')} ${mapping.padChannel}`}>
        <div className="map-grid card-block">
          {mapping.padNotes.map((note, i) => cell({ type: 'pad', index: i }, `${i < 8 ? 'A' : 'B'}${(i % 8) + 1}`, `#${note}`))}
        </div>
      </Card>
      <Card title={t('knobsHeading')}>
        <div className="map-grid card-block">
          {mapping.knobCCs.map((cc, i) => cell({ type: 'knob', index: i }, `K${i + 1}`, `CC ${cc}`))}
        </div>
        <Setting label={t('knobMode')}>
          {(id) => (
            <select id={id} value={mapping.knobMode} onChange={(e) => set({ mapping: { ...mapping, knobMode: e.target.value as 'Abs' | 'Rel' } })}>
              <option>Abs</option><option>Rel</option>
            </select>
          )}
        </Setting>
      </Card>
      <Card title={t('transportHeading')}>
        <div className="map-grid wide card-block">
          {ACTIONS.map((id) => {
            const binding = mapping.actions[id]
            return cell({ type: 'action', id }, ACTION_LABELS[id], binding ? `${binding.kind} ${binding.number} · ch ${binding.channel}` : '—')
          })}
        </div>
      </Card>
    </>
  )
}

/** Which instrument library the pickers offer, and where Compas looks for VST3 plugins. */
function Sounds() {
  const t = useT()
  const library = useStore((s) => s.library)
  const plugins = useStore((s) => s.plugins)
  const folder = useStore((s) => s.pluginFolder)
  const scan = useStore((s) => s.pluginScan)
  const failures = useStore((s) => s.pluginFailures)
  const labels: Record<Library, string> = { both: t('libraryBoth'), own: t('libraryOnlyOwn'), external: t('libraryOnlyExternal') }
  const status =
    scan === 'scanning' ? t('pluginScanning')
      : scan === 'unavailable' ? t('pluginsUnavailable')
        : plugins.length ? t('pluginsFound').replace('{count}', String(plugins.length)) : t('pluginsNone')
  return (
    <>
      <Card>
        <Setting label={t('library')} hint={t('libraryHint')}>
          {(id, hintId) => (
            <select id={id} aria-describedby={hintId} value={library} onChange={(e) => set({ library: e.target.value as Library })}>
              {LIBRARIES.map((choice) => <option key={choice} value={choice}>{labels[choice]}</option>)}
            </select>
          )}
        </Setting>
      </Card>
      <Card title={t('pluginFolders')}>
        <p className="hint card-note">{t('pluginFoldersHint')}</p>
        <div className="folder">
          <span className="mono grow">{folder ?? t('pluginFolderNone')}</span>
          {folder && <button type="button" disabled={scan === 'scanning'} onClick={() => void clearPluginFolder()}>{t('pluginFolderClear')}</button>}
          <button type="button" disabled={scan === 'scanning' || scan === 'unavailable'} onClick={() => void choosePluginFolder()}>{t('pluginFolderChoose')}</button>
        </div>
        <div className="setting">
          <p className="hint grow" role="status">{status}</p>
          <button type="button" disabled={scan === 'scanning' || scan === 'unavailable'} onClick={() => void rescanPlugins()}>{t('pluginRescan')}</button>
        </div>
        {Object.entries(failures).map(([sound, failure]) => (
          <p key={sound} className="error card-note">{t(failure).replace('{name}', soundName(sound, plugins, t('pluginUnknown')))}</p>
        ))}
      </Card>
      <SoundFolder />
    </>
  )
}

/** The player's own sound folder: SFZ and Decent Sampler instruments, and folders of audio files as kits. */
function SoundFolder() {
  const t = useT()
  const folder = useStore((s) => s.soundFolder)
  const scan = useStore((s) => s.soundScan)
  const sounds = useStore((s) => s.userSounds)
  const kits = sounds.filter((sound) => sound.kind === 'kit').length
  const busy = scan === 'scanning' || scan === 'unavailable'
  const status =
    scan === 'scanning' ? t('soundsScanning')
      : scan === 'unavailable' ? t('soundsUnavailable')
        : !folder ? ''
          : sounds.length ? t('soundsFound').replace('{instruments}', String(sounds.length - kits)).replace('{kits}', String(kits)) : t('soundsNone')
  return (
    <Card title={t('soundFolder')}>
      <p className="hint card-note">{t('soundFolderHint')}</p>
      <div className="folder">
        <span className="mono grow">{folder ?? t('soundFolderNone')}</span>
        {folder && <button type="button" disabled={busy} onClick={() => void clearSoundFolder()}>{t('pluginFolderClear')}</button>}
        <button type="button" disabled={busy} onClick={() => void chooseSoundFolder()}>{t('pluginFolderChoose')}</button>
      </div>
      <div className="setting">
        <p className="hint grow" role="status">{status}</p>
        <button type="button" disabled={busy || !folder} onClick={() => void rescanUserSounds()}>{t('pluginRescan')}</button>
      </div>
      {scan === 'truncated' && <p className="error card-note">{t('soundsTruncated')}</p>}
    </Card>
  )
}

function Updates() {
  const t = useT()
  const version = useStore((s) => s.appVersion)
  const enabled = useStore((s) => s.checkUpdates)
  const update = useStore((s) => s.update)
  return (
    <>
      <Card>
        <div className="setting">
          <span className="grow">{t('version')} <span className="mono">{version}</span></span>
          <button type="button" disabled={['checking', 'downloading', 'downloaded'].includes(update.status)} onClick={() => void checkForUpdates()}>{t('checkNow')}</button>
        </div>
        {update.status === 'checking' && <p className="hint card-note">{t('checking')}</p>}
        {update.status === 'current' && <p className="hint card-note">{t('upToDate')}</p>}
        {update.status === 'error' && <p className="error card-note">{t('updateError')} ({update.error})</p>}
        {update.status === 'available' && (
          <div className="row card-note">
            <span className="grow">{t('updateAvailable').replace('{version}', update.version)}</span>
            <a className="button primary" href={update.downloadUrl} target="_blank" rel="noreferrer">{t('download')}</a>
            <a className="button" href={update.pageUrl} target="_blank" rel="noreferrer">{t('whatsNew')}</a>
          </div>
        )}
        {update.status === 'downloading' && (
          <p className="hint card-note">{t('updateDownloading').replace('{version}', update.version).replace('{percent}', String(update.percent))}</p>
        )}
        {update.status === 'downloaded' && (
          <div className="row card-note">
            <span className="grow">{t(update.error ? 'updateInstallFailed' : 'updateReady').replace('{version}', update.version)}</span>
            <button type="button" className="primary" onClick={installUpdate}>{t('restartToUpdate')}</button>
            <a className="button" href={update.pageUrl} target="_blank" rel="noreferrer">{t('whatsNew')}</a>
          </div>
        )}
        {update.status === 'downloaded' && update.error && <p className="error card-note">{update.error}</p>}
      </Card>
      <Card>
        <Toggle label={t('checkUpdates')} hint={t('checkUpdatesHint')} checked={enabled} onChange={(on) => set({ checkUpdates: on })} />
      </Card>
    </>
  )
}

function Monitor() {
  const t = useT()
  const lines = useStore((s) => s.monitor)
  return <pre className="monitor">{lines.length ? lines.join('\n') : t('monitorEmpty')}</pre>
}

function Cheats() {
  const lang = useStore((s) => s.lang)
  return (
    <Card>
      <dl className="cheats">
        {CHEATS[lang].map(([combo, what]) => (
          <div key={combo}><dt>{combo}</dt><dd>{what}</dd></div>
        ))}
      </dl>
    </Card>
  )
}

export type SetupCategory = 'general' | 'device' | 'controls' | 'sounds' | 'updates' | 'monitor' | 'shortcuts'

/** The category open when Setup was last left, so coming back lands on the same page. */
let lastCategory: SetupCategory = 'general'
let onCategoryChange: ((id: SetupCategory) => void) | null = null

/** Opens Setup directly on a specific category (e.g. Device from the header chip). */
export function openSetup(id: SetupCategory) {
  lastCategory = id
  onCategoryChange?.(id)
  set({ view: 'setup' })
}

export function Setup() {
  const t = useT()
  const version = useStore((s) => s.appVersion)
  const connected = useStore((s) => s.inputs.length > 0)
  const [category, setCategory] = useState<SetupCategory>(lastCategory)
  useEffect(() => {
    onCategoryChange = setCategory
    return () => { onCategoryChange = null }
  }, [])
  const categories: { id: SetupCategory; label: string; hint: string; accent: string; page: () => ReactNode }[] = [
    { id: 'general', label: t('setupGeneral'), hint: t('setupGeneralHint'), accent: 'var(--cyan)', page: () => <General /> },
    { id: 'device', label: t('setupDevice'), hint: t('setupDeviceHint'), accent: 'var(--lime)', page: () => <Device /> },
    { id: 'controls', label: t('setupControls'), hint: t('setupControlsHint'), accent: 'var(--orange)', page: () => <Mapping /> },
    { id: 'sounds', label: t('setupSounds'), hint: t('setupSoundsHint'), accent: 'var(--magenta)', page: () => <Sounds /> },
    // Updates only exist in the desktop app, which reports its version.
    ...(version ? [{ id: 'updates' as const, label: t('updates'), hint: t('setupUpdatesHint'), accent: 'var(--cyan)', page: () => <Updates /> }] : []),
    { id: 'monitor', label: t('monitor'), hint: t('setupMonitorHint'), accent: 'var(--lime)', page: () => <Monitor /> },
    { id: 'shortcuts', label: t('setupShortcuts'), hint: t('setupShortcutsHint'), accent: 'var(--orange)', page: () => <Cheats /> },
  ]
  const current = categories.find((c) => c.id === category) ?? categories[0]
  const open = (id: SetupCategory) => {
    lastCategory = id
    setCategory(id)
  }
  return (
    <div className="setup">
      <nav className="setup-nav" aria-label={t('setupSections')}>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-current={c.id === current.id ? 'page' : undefined}
            style={{ '--accent': c.accent } as CSSProperties}
            onClick={() => open(c.id)}
          >
            <span className="nav-chip" aria-hidden="true" />
            <span className="grow">{c.label}</span>
            {c.id === 'device' && <span className={`dot${connected ? ' on' : ''}`} aria-hidden="true" />}
          </button>
        ))}
      </nav>
      <div className="setup-page" key={current.id}>
        <section aria-labelledby="setup-title" style={{ '--accent': current.accent } as CSSProperties}>
          <header className="setup-head">
            <h2 id="setup-title">{current.label}</h2>
            <p className="hint">{current.hint}</p>
          </header>
          {current.page()}
        </section>
      </div>
    </div>
  )
}
