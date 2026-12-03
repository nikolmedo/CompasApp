import { useState } from 'react'
import { ACTIONS, DEFAULT_MAPPING } from '../core/mapping'
import { soundName } from '../audio/sounds'
import { LIBRARIES, type Library } from '../core/plugins'
import { ACTION_LABELS, CHEATS, useT } from '../i18n/strings'
import { connectMidi, disconnectMidi } from '../state/performer'
import { choosePluginFolder, clearPluginFolder, rescanPlugins } from '../state/plugins'
import { set, setTabShown, useStore, type Lang, type LearnTarget } from '../state/store'
import { checkForUpdates, installUpdate } from '../state/updates'

const sameTarget = (a: LearnTarget | null, b: LearnTarget) =>
  a !== null && a.type === b.type && (a.type === 'action' ? a.id === (b as typeof a).id : a.index === (b as typeof a).index)

/** Which instrument library the pickers offer, and where Compas looks for VST3 plugins. */
function Plugins() {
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
      <h3>{t('library')}</h3>
      <select aria-label={t('library')} value={library} onChange={(e) => set({ library: e.target.value as Library })}>
        {LIBRARIES.map((choice) => <option key={choice} value={choice}>{labels[choice]}</option>)}
      </select>
      <p className="hint">{t('libraryHint')}</p>
      <h3>{t('pluginFolders')}</h3>
      <p className="hint">{t('pluginFoldersHint')}</p>
      <p className="mono">{folder ?? t('pluginFolderNone')}</p>
      <div className="row">
        <button type="button" disabled={scan === 'scanning' || scan === 'unavailable'} onClick={() => void choosePluginFolder()}>{t('pluginFolderChoose')}</button>
        {folder && <button type="button" disabled={scan === 'scanning'} onClick={() => void clearPluginFolder()}>{t('pluginFolderClear')}</button>}
        <button type="button" disabled={scan === 'scanning' || scan === 'unavailable'} onClick={() => void rescanPlugins()}>{t('pluginRescan')}</button>
      </div>
      <p className="hint" role="status">{status}</p>
      {Object.entries(failures).map(([sound, failure]) => (
        <p key={sound} className="error">{t(failure).replace('{name}', soundName(sound, plugins, t('pluginUnknown')))}</p>
      ))}
    </>
  )
}

function Device() {
  const t = useT()
  const status = useStore((s) => s.midiStatus)
  const inputs = useStore((s) => s.inputs)
  const busy = useStore((s) => s.portBusy)
  return (
    <section>
      <h2>{t('device')}</h2>
      <div className="row">
        <span className={`dot${inputs.length ? ' on' : ''}`} />
        <strong className="grow">{inputs.length ? t('connected') : t('noDevice')}</strong>
        {status === 'ready'
          ? <button type="button" title={t('disconnectHint')} onClick={() => void disconnectMidi()}>{t('disconnect')}</button>
          : <button type="button" onClick={() => void connectMidi()}>{t('connect')}</button>}
      </div>
      {status === 'unsupported' && <p className="error">{t('unsupported')}</p>}
      {status === 'denied' && <p className="error">{t('denied')}</p>}
      {busy && <p className="error" role="alert">{t('busy')}</p>}
      {status === 'ready' && inputs.length === 0 && <p className="hint">{t('noDeviceHint')}</p>}
      {status === 'released' && <p className="hint">{t('disconnectedHint')}</p>}
      {inputs.length > 0 && (
        <>
          <h3>{t('ports')}</h3>
          <ul className="ports">
            {inputs.map((port) => <li key={port.id}><span className="grow">{port.name}</span><span className="tag">{t(port.role)}</span></li>)}
          </ul>
          <p className="hint">{t('portsHint')}</p>
        </>
      )}
    </section>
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
    <section>
      <h2>{t('mapping')}</h2>
      <p className="hint">{t('mappingHint')}</p>
      <div className="row">
        <button type="button" onClick={() => set({ learn: { type: 'pad', index: 0 } })}>{t('learnPads')}</button>
        <button type="button" onClick={() => set({ learn: { type: 'knob', index: 0 } })}>{t('learnKnobs')}</button>
        <button type="button" onClick={() => set({ learn: { type: 'action', id: ACTIONS[0] } })}>{t('learnButtons')}</button>
        {learn && <button type="button" onClick={() => set({ learn: null })}>{t('cancel')}</button>}
        <button type="button" aria-expanded={confirmReset} onClick={() => setConfirmReset(true)} disabled={confirmReset}>{t('reset')}</button>
      </div>
      {confirmReset && (
        <div className="row" role="alert">
          <span className="grow">{t('resetMappingConfirm')}</span>
          <button type="button" className="primary" onClick={() => { set({ mapping: DEFAULT_MAPPING, learn: null }); setConfirmReset(false) }}>{t('resetMappingYes')}</button>
          <button type="button" autoFocus onClick={() => setConfirmReset(false)}>{t('cancel')}</button>
        </div>
      )}
      <h3>{t('padsChannel')} {mapping.padChannel}</h3>
      <div className="map-grid">
        {mapping.padNotes.map((note, i) => cell({ type: 'pad', index: i }, `${i < 8 ? 'A' : 'B'}${(i % 8) + 1}`, `#${note}`))}
      </div>
      <h3>{t('knobsHeading')}</h3>
      <div className="map-grid">
        {mapping.knobCCs.map((cc, i) => cell({ type: 'knob', index: i }, `K${i + 1}`, `CC ${cc}`))}
      </div>
      <label className="row">
        <span className="grow">{t('knobMode')}</span>
        <select value={mapping.knobMode} onChange={(e) => set({ mapping: { ...mapping, knobMode: e.target.value as 'Abs' | 'Rel' } })}>
          <option>Abs</option><option>Rel</option>
        </select>
      </label>
      <h3>{t('transportHeading')}</h3>
      <div className="map-grid wide">
        {ACTIONS.map((id) => {
          const binding = mapping.actions[id]
          return cell({ type: 'action', id }, ACTION_LABELS[id], binding ? `${binding.kind} ${binding.number} · ch ${binding.channel}` : '—')
        })}
      </div>
    </section>
  )
}

function Options() {
  const t = useT()
  const processMidi = useStore((s) => s.processMidi)
  const clockOut = useStore((s) => s.clockOut)
  const lang = useStore((s) => s.lang)
  const deviceDisplay = useStore((s) => s.deviceDisplay)
  const keyMarks = useStore((s) => s.keyMarks)
  const padLights = useStore((s) => s.padLights)
  const showGroove = useStore((s) => s.showGroove)
  const showLessons = useStore((s) => s.showLessons)
  return (
    <section>
      <h2>{t('options')}</h2>
      <p className="hint">{t('savedSettings')}</p>
      <h3>{t('tabs')}</h3>
      <label className="check"><input type="checkbox" checked={showGroove} onChange={(e) => setTabShown('groove', e.target.checked)} />{t('showGroove')}</label>
      <p className="hint">{t('showGrooveHint')}</p>
      <label className="check"><input type="checkbox" checked={showLessons} onChange={(e) => setTabShown('learn', e.target.checked)} />{t('showLessons')}</label>
      <p className="hint">{t('showLessonsHint')}</p>
      <Plugins />
      <h3>MPK</h3>
      <label className="check"><input type="checkbox" checked={deviceDisplay} onChange={(e) => set({ deviceDisplay: e.target.checked })} />{t('deviceDisplay')}</label>
      <p className="hint">{t('deviceDisplayHint')}</p>
      <label className="check"><input type="checkbox" checked={padLights} onChange={(e) => set({ padLights: e.target.checked })} />{t('padLights')}</label>
      <p className="hint">{t('padLightsHint')}</p>
      <label className="check"><input type="checkbox" checked={keyMarks} onChange={(e) => set({ keyMarks: e.target.checked })} />{t('keyMarks')}</label>
      <p className="hint">{t('keyMarksHint')}</p>
      <label className="check"><input type="checkbox" checked={clockOut} onChange={(e) => set({ clockOut: e.target.checked })} />{t('clockOut')}</label>
      <p className="hint">{t('clockOutHint')}</p>
      <label className="check"><input type="checkbox" checked={processMidi} onChange={(e) => set({ processMidi: e.target.checked })} />{t('processMidi')}</label>
      <p className="hint">{t('processMidiHint')}</p>
      <label className="row">
        <span className="grow">{t('language')}</span>
        <select value={lang} onChange={(e) => set({ lang: e.target.value as Lang })}>
          <option value="es">Español</option>
          <option value="en">English</option>
        </select>
      </label>
    </section>
  )
}

function Updates() {
  const t = useT()
  const version = useStore((s) => s.appVersion)
  const enabled = useStore((s) => s.checkUpdates)
  const update = useStore((s) => s.update)
  if (!version) return null
  return (
    <section>
      <h2>{t('updates')}</h2>
      <label className="check"><input type="checkbox" checked={enabled} onChange={(e) => set({ checkUpdates: e.target.checked })} />{t('checkUpdates')}</label>
      <p className="hint">{t('checkUpdatesHint')}</p>
      <div className="row">
        <span className="grow">{t('version')} <span className="mono">{version}</span></span>
        <button type="button" disabled={['checking', 'downloading', 'downloaded'].includes(update.status)} onClick={() => void checkForUpdates()}>{t('checkNow')}</button>
      </div>
      {update.status === 'checking' && <p className="hint">{t('checking')}</p>}
      {update.status === 'current' && <p className="hint">{t('upToDate')}</p>}
      {update.status === 'error' && <p className="error">{t('updateError')} ({update.error})</p>}
      {update.status === 'available' && (
        <p className="row">
          <span className="grow">{t('updateAvailable').replace('{version}', update.version)}</span>
          <a className="button primary" href={update.downloadUrl} target="_blank" rel="noreferrer">{t('download')}</a>
          <a className="button" href={update.pageUrl} target="_blank" rel="noreferrer">{t('whatsNew')}</a>
        </p>
      )}
      {update.status === 'downloading' && (
        <p className="hint">{t('updateDownloading').replace('{version}', update.version).replace('{percent}', String(update.percent))}</p>
      )}
      {update.status === 'downloaded' && (
        <p className="row">
          <span className="grow">{t(update.error ? 'updateInstallFailed' : 'updateReady').replace('{version}', update.version)}</span>
          <button type="button" className="primary" onClick={installUpdate}>{t('restartToUpdate')}</button>
          <a className="button" href={update.pageUrl} target="_blank" rel="noreferrer">{t('whatsNew')}</a>
        </p>
      )}
      {update.status === 'downloaded' && update.error && <p className="error">{update.error}</p>}
    </section>
  )
}

function Monitor() {
  const t = useT()
  const lines = useStore((s) => s.monitor)
  return (
    <section>
      <h2>{t('monitor')}</h2>
      <pre className="monitor">{lines.length ? lines.join('\n') : t('monitorEmpty')}</pre>
    </section>
  )
}

function Cheats() {
  const t = useT()
  const lang = useStore((s) => s.lang)
  return (
    <section className="cheats">
      <h2>{t('cheats')}</h2>
      <dl>
        {CHEATS[lang].map(([combo, what]) => (
          <div key={combo}><dt>{combo}</dt><dd>{what}</dd></div>
        ))}
      </dl>
    </section>
  )
}

export function Setup() {
  return (
    <div className="setup">
      <div className="column">
        <Device />
        <Options />
        <Updates />
        <Monitor />
      </div>
      <div className="column">
        <Mapping />
      </div>
      <div className="column">
        <Cheats />
      </div>
    </div>
  )
}
