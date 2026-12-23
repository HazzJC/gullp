import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CircleHelp,
  Moon,
  Sun,
  Settings,
  CirclePlay,
  ShieldCheck,
  Film,
  ChevronRight,
  CloudUpload,
  Scissors,
  Download,
  Target,
  Wrench,
  Copy,
  RefreshCw,
  Sparkles,
  X,
  FolderPlus,
  Trash2,
  FileVideo,
  Check,
  GripVertical,
} from 'lucide-react'
import '@fontsource-variable/dm-sans'
import './style.css'
import icon from '../assets/icon.svg'
import { codecs, devices, pickDevice } from '../desktop/plan.mjs'
import { captionModels, speakerModel } from '../desktop/srt.mjs'
import { Shore } from './Gulls'
import { HomeCrew, Processing, Worker } from './Crew'
import { Confirm, Modal, Targets, Toast, type Notice } from './common'
import { Editor, type EditorState } from './Editor'
import './theme.css'
import { morph, Splash, useAmbient, useCalm, type SplashPoint } from './motion'
import {
  ago,
  formatError,
  init,
  mb,
  roughMb,
  time,
  defaultPrefs,
  modKey,
  type Source,
  type Work,
  type Prefs,
  type Status,
  type Codec,
  type Device,
  type InboxClip,
  type ModelStatus,
  type Playback,
  type CaptionModelId,
  type BatchResult,
} from './model'

const api = window.gull
document.documentElement.dataset.platform = api.platform
function readPrefs(): Prefs {
  try {
    const prefs = { ...defaultPrefs, ...JSON.parse(localStorage.getItem('prefs') || '{}') }
    if (!Object.hasOwn(codecs, prefs.codec)) prefs.codec = defaultPrefs.codec
    if (!Object.hasOwn(devices, prefs.encoder)) prefs.encoder = 'auto'
    if (![3, 5, 10, 15].includes(prefs.sampleLength)) prefs.sampleLength = defaultPrefs.sampleLength
    prefs.useMiB = !!prefs.useMiB
    prefs.whisperGpu = !!prefs.whisperGpu
    prefs.keepOriginal = prefs.keepOriginal !== false
    prefs.batchMixTracks = !!prefs.batchMixTracks
    prefs.headStart = prefs.headStart !== false
    prefs.animations = prefs.animations !== false
    return prefs
  } catch {
    return defaultPrefs
  }
}
const defaultSize = 20
function readSize(fallback?: number): number {
  try {
    const raw = localStorage.getItem('lastTarget')
    const saved = raw && raw.trim() ? Number(raw) : Number(fallback)
    return Number.isFinite(saved) && saved >= 0.1 && saved <= 100000 ? saved : defaultSize
  } catch {
    return defaultSize
  }
}
// Discord Free allowed 10 MB until August 2026. Move anyone who was on that preset to the new limit
// once. Choosing 10 again after that sticks.
function upgradeSize(saved?: number) {
  try {
    if (localStorage.getItem('discordLimits') === '2026') return saved
    localStorage.setItem('discordLimits', '2026')
    if (Number(localStorage.getItem('lastTarget') ?? saved) !== 10) return saved
    localStorage.setItem('lastTarget', String(defaultSize))
    return defaultSize
  } catch {
    return saved
  }
}
// Quick jobs finish before a dialog would be readable, so only show one when there's a real wait.
function Busy(busy: { label: string; value: number; detail?: string }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 240)
    return () => clearTimeout(timer)
  }, [])
  if (!shown) return null
  return (
    <Modal title={busy.label}>
      <Processing {...busy} cancel={() => api.cancel()} />
    </Modal>
  )
}
const missingModel = { supported: true, ready: false, size: 0 }
const noModels: ModelStatus = {
  ready: false,
  active: 'parakeet',
  models: { parakeet: missingModel, base: missingModel, tiny: missingModel },
  speakers: missingModel,
}
function ModelButton({
  label,
  ready,
  download,
  remove,
}: {
  label: string
  ready: boolean
  download: () => void
  remove: () => void
}) {
  return (
    <button
      className="secondary smallBtn"
      aria-label={`${ready ? 'Remove' : 'Download'} ${label}`}
      onClick={ready ? remove : download}
    >
      {ready ? 'Remove' : 'Download'}
    </button>
  )
}
type Pending = { kind: 'close'; target: number } | { kind: 'replace'; file: string }
function App({
  initialDark,
  target,
  initialInboxDirs,
  initialDismissedClip,
}: {
  initialDark: boolean
  target?: number
  initialInboxDirs: string[]
  initialDismissedClip: number
}) {
  const [dark, setDark] = useState(initialDark)
  function toggleTheme() {
    document.documentElement.dataset.theme = dark ? 'light' : 'dark'
    setDark(!dark)
    void api.setConfig({ dark: !dark }).catch(() => setError('Could not save your theme.'))
  }
  const [prefs, setPrefs] = useState<Prefs>(readPrefs)
  const [status, setStatus] = useState<Status>()
  const [splash, setSplash] = useState<SplashPoint>()
  // The first launch tests every encoder. Show the graphics card as soon as it answers.
  const [early, setEarly] = useState<Status['devices']>()
  useEffect(() => api.onDevices(setEarly), [])
  const [source, setSource] = useState<Source>()
  const [size, setSizeState] = useState(() => readSize(target))
  const [inbox, setInbox] = useState<InboxClip[]>([])
  // Playback copies finish in the background. Listening here, from launch, means a fast remux can
  // never report before the editor exists.
  const [playback, setPlayback] = useState<Playback>()
  useEffect(
    () =>
      api.onPlayback((id, state, value) =>
        setPlayback((prev) => {
          const base = prev?.id === id ? prev : { id, progress: 0 }
          if (state === 'progress') return { ...base, progress: Number(value) || 0 }
          if (state === 'ready') return { ...base, progress: 1, url: String(value) }
          return { ...base, error: String(value) }
        })
      ),
    []
  )
  const [inboxDirs, setInboxDirs] = useState<string[]>(initialInboxDirs)
  const [dismissedClip, setDismissedClip] = useState(initialDismissedClip)
  const [contextMenu, setContextMenuState] = useState<{ supported: boolean; enabled: boolean }>({
    supported: false,
    enabled: false,
  })
  const [captionModel, setCaptionModel] = useState<ModelStatus>(noModels)
  const [dialog, setDialog] = useState('')
  const [tab, setTab] = useState<'simple' | 'advanced'>('simple')
  useCalm(prefs.animations)
  useAmbient()
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const [pending, setPending] = useState<Pending>()
  const [busy, setBusy] = useState<{ label: string; value: number; detail?: string }>()
  const [batchResults, setBatchResults] = useState<BatchResult[]>()
  const [batchSaved, setBatchSaved] = useState('')
  const [batchCopiedId, setBatchCopiedId] = useState('')
  const [notice, setNotice] = useState<Notice>()
  const editor = useRef<EditorState>({ dirty: '', target: size })
  const setSize = useCallback((next: number) => {
    setSizeState(next)
    if (Number.isFinite(next) && next >= 0.1 && next <= 100000) {
      localStorage.setItem('lastTarget', String(next))
      void api.setConfig({ lastTarget: next }).catch(() => {})
    }
  }, [])
  const work: Work = useCallback(async <T,>(label: string, fn: () => Promise<T>) => {
    setBusy({ label, value: 0 })
    try {
      return await fn()
    } catch (e) {
      const message = formatError(e)
      if (!message.includes('Cancelled')) setError(message)
    } finally {
      setBusy(undefined)
    }
  }, [])
  useEffect(
    () => api.progress((label, value, detail) => setBusy((prev) => (prev ? { label, value, detail } : prev))),
    []
  )
  async function check(refresh = false) {
    const found = await api.status(refresh)
    setStatus(found)
    if (found.ready) {
      const foundDevices = await api.devices()
      setStatus((prev) => prev && { ...prev, devices: foundDevices })
    }
  }
  useEffect(() => {
    void check()
    void api
      .inbox()
      .then(setInbox)
      .catch(() => {})
    void api
      .contextMenu()
      .then(setContextMenuState)
      .catch(() => {})
    void api
      .captionStatus()
      .then(setCaptionModel)
      .catch(() => {})
    const offInbox = api.onInbox((clips) => setInbox(clips))
    return () => {
      offInbox()
    }
  }, [])
  const openFromDesktop = useEffectEvent((file: string) => open(file))
  useEffect(() => api.onOpenFile(openFromDesktop), [])
  useEffect(() => {
    localStorage.setItem('prefs', JSON.stringify(prefs))
  }, [prefs])
  async function toggleContextMenu(enabled: boolean) {
    try {
      const next = await api.setContextMenu(enabled)
      setContextMenuState(next)
    } catch (e) {
      setError(formatError(e, 'Could not update Explorer menu.'))
    }
  }
  async function downloadSpeechModel(id: CaptionModelId | 'speakers') {
    const { label } = id === 'speakers' ? speakerModel : captionModels[id]
    const result = await work(`Downloading ${label}`, () => api.downloadCaptions(id))
    if (result) setCaptionModel(result)
    return result
  }
  function removeSpeechModel(id: CaptionModelId | 'speakers') {
    void api
      .removeCaptions(id)
      .then(setCaptionModel)
      .catch((e) => setError(formatError(e, 'Could not remove model.')))
  }
  function dismissInboxClip(mtime: number) {
    setDismissedClip(mtime)
    void api.setConfig({ dismissedClip: mtime }).catch(() => {})
  }
  const latestClip = inbox.find((c) => c.mtime > dismissedClip)
  const newClips = inbox.filter((c) => c.mtime > dismissedClip)
  async function load(file?: string) {
    const result = await work('Checking your video', () => api.load(file))
    if (result) morph('scene', () => setSource(result))
  }
  // Opening a new file replaces the editor, so confirm first when there's work to lose.
  function open(file: string) {
    if (busy) {
      setNotice({
        id: performance.now(),
        message: 'Finish or cancel the current job before opening another video.',
      })
      return
    }
    if (source && editor.current.dirty) return setPending({ kind: 'replace', file })
    if (source) setSize(editor.current.target)
    void load(file)
  }
  async function runBatch(files: string[]) {
    if (busy) return
    const results = await work(`Compressing ${files.length} videos`, () =>
      api.batchEncode(files, {
        target: size,
        useMiB: prefs.useMiB,
        codec: prefs.codec,
        encoder: prefs.encoder,
        slow: prefs.slow,
        notify: prefs.notify,
        keepOriginal: prefs.keepOriginal,
        batchMixTracks: prefs.batchMixTracks,
      })
    )
    if (results) {
      setBatchSaved('')
      setBatchCopiedId('')
      setBatchResults(results)
    }
  }
  async function browse() {
    if (busy) return
    const file = await api.choose()
    if (file) open(file)
  }
  function close(target: number) {
    morph('scene', () => {
      setSource(undefined)
      setSize(target || defaultSize)
    })
    void api.reset()
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'o' && !busy && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        void browse()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const ready = status?.ready !== false
  const accepting = () => ready && !busy && !dialog && !error && !document.querySelector('dialog[open]')
  const device = pickDevice(prefs.encoder, prefs.codec, status?.devices ?? early) as Device
  const order = Object.keys(devices)
  const found = (Object.entries(status?.devices || {}) as [Device, Codec[]][])
    .filter(([d]) => d !== 'cpu')
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
  const installCommand = status?.platform === 'darwin' ? 'brew install ffmpeg' : 'winget install Gyan.FFmpeg'
  const okBatch = (batchResults || []).filter((r) => r.id)
  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault()
        if (accepting()) setDrag(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        if (!accepting()) return
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => api.filePath(f))
          .filter(Boolean)
        if (!paths.length) return
        setSplash({ id: performance.now(), x: e.clientX, y: e.clientY })
        if (paths.length === 1) {
          open(paths[0])
        } else if (!source) {
          void runBatch(paths)
        } else {
          setError('Close the current video to batch compress multiple clips.')
        }
      }}
    >
      <header>
        <div className="brand">
          <img src={icon} alt="" />
          Gullp<span>!</span>
        </div>
        <div className="actions">
          <button className="help" onClick={() => setDialog('help')}>
            <CircleHelp />
            How it works
          </button>
          <button
            className="icon themeSwitch"
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Dark mode"
            aria-pressed={dark}
            onClick={toggleTheme}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <button
            className="icon settings"
            title="Settings"
            onClick={() => {
              setTab('simple')
              setDialog('settings')
            }}
          >
            <Settings />
          </button>
        </div>
      </header>
      {!ready ? (
        <main className="setup">
          <section className="card">
            <Wrench />
            <h1>Gullp! needs FFmpeg</h1>
            <p>
              FFmpeg reads and compresses your videos. The copy that comes with Gullp! is missing or damaged.
              Reinstall Gullp! to restore it, or install FFmpeg yourself:
            </p>
            <code>{installCommand}</code>
            <div className="choose">
              <button
                className="secondary"
                onClick={() =>
                  navigator.clipboard
                    .writeText(installCommand)
                    .then(() => setNotice({ id: performance.now(), message: 'Install command copied' }))
                    .catch(() => setError('Could not copy command to clipboard.'))
                }
              >
                <Copy />
                Copy command
              </button>
              <button className="primary" onClick={() => check(true)}>
                <RefreshCw />
                Check again
              </button>
            </div>
          </section>
        </main>
      ) : source ? (
        <>
          <Editor
            key={source.id || source.url}
            source={source}
            prefs={prefs}
            setPrefs={setPrefs}
            status={status}
            busy={!!busy}
            likely={device === 'cpu' ? undefined : device}
            captionModel={captionModel}
            downloadCaptionModel={downloadSpeechModel}
            playback={playback && playback.id === source.id ? playback : undefined}
            initial={init(source.duration, size, prefs)}
            work={work}
            report={(state) => {
              editor.current = state
            }}
            leave={(target) => {
              if (editor.current.dirty) setPending({ kind: 'close', target })
              else close(target)
            }}
          />
          {drag && (
            <div className="replaceDrop">
              <span>Drop to open this video instead</span>
            </div>
          )}
        </>
      ) : (
        <main className="landing">
          <section
            className={'drop ' + (drag ? 'drag' : '')}
            onClick={() => {
              if (!drag) void browse()
            }}
          >
            <Shore />
            <div className="flyby">
              <Worker job="fly" />
            </div>
            <div className="flyby returnTrip">
              <Worker job="deliver" flip />
            </div>
            <div className="lookout">
              <Worker job="wave" flip />
              <Worker job="sleep" flip />
              <span className="snores" aria-hidden="true">
                <i>z</i>
                <i>z</i>
                <i>z</i>
              </span>
            </div>
            <div className="invitation">
              <HomeCrew drag={drag} />
              {latestClip && !drag && (
                <div
                  className="inboxBanner"
                  onClick={(e) => e.stopPropagation()}
                  role="region"
                  aria-label="Recent recording"
                >
                  <Sparkles />
                  <span>
                    New clip from <strong>{ago(latestClip.mtime)}</strong>
                    <small>
                      {latestClip.folder} · {latestClip.name}
                    </small>
                  </span>
                  <button className="inboxAction" onClick={() => open(latestClip.path)}>
                    Compress
                  </button>
                  {newClips.length > 1 && (
                    <button
                      className="inboxAction"
                      title={`Compress all ${newClips.length} new clips to ${size} ${prefs.useMiB ? 'MiB' : 'MB'}`}
                      onClick={() => void runBatch(newClips.map((c) => c.path))}
                    >
                      All {newClips.length}
                    </button>
                  )}
                  <button
                    className="icon inboxDismiss"
                    title="Dismiss"
                    onClick={() => dismissInboxClip(latestClip.mtime)}
                  >
                    <X />
                  </button>
                </div>
              )}
              <h1>{drag ? 'Drop to open or batch' : 'Drop a video here'}</h1>
              <p>MP4, MOV, MKV, WebM, AVI &amp; more · Drop multiple clips to batch</p>
              <div className="choose">
                <button
                  className="primary"
                  onClick={(e) => {
                    e.stopPropagation()
                    void browse()
                  }}
                >
                  <svg
                    className="folder"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  >
                    <path fill="none" d="M3 19V5a2 2 0 0 1 2-2h4l3 3h6a2 2 0 0 1 2 2v10Z" />
                    <g className="filmCard" stroke="none">
                      <rect x="6" y="6" width="12" height="10" rx="1.4" fill="#036b87" />
                      <path d="M10 8v5l4-2.5Z" fill="#fff" />
                    </g>
                    <path className="flap" d="M3 19l3-9h16l-3 9a2 2 0 0 1-2 1H5Z" />
                  </svg>
                  Choose video
                </button>
                <button
                  className="sample"
                  onClick={(e) => {
                    e.stopPropagation()
                    void load()
                  }}
                >
                  <CirclePlay />
                  Try a sample
                </button>
              </div>
            </div>
          </section>
          <Targets value={size} change={setSize} useMiB={prefs.useMiB} />
          <footer>
            <span>
              <ShieldCheck />
              Videos stay on this device
            </span>
            <span>
              <Film />
              {prefs.codec === 'gif'
                ? 'GIF'
                : codecs[prefs.codec].ext.toUpperCase() + ' · ' + codecs[prefs.codec].label}{' '}
              · {status?.devices || device !== 'cpu' ? devices[device] : 'Checking hardware…'}
            </span>
          </footer>
        </main>
      )}
      {dialog === 'help' && (
        <Modal title="Using Gullp!" close={() => setDialog('')}>
          <div className="steps">
            {[
              [
                CloudUpload,
                'Choose a video',
                'Open one file, drop it onto the window, or drop several clips at once to batch compress. Everything stays on this device.',
              ],
              [
                Target,
                'Set your upload limit',
                'Choose a Discord preset or enter a custom size (or switch to Quality CRF mode inside Advanced controls).',
              ],
              [
                Scissors,
                'Keep the good bits',
                `Drag the yellow trim handles, crop the frame, adjust speed/fades, or review quiet and frozen sections. Press Space to play, use arrow keys to seek and ${modKey}Z to undo.`,
              ],
              [
                Download,
                'Preview and share',
                'Preview from the playhead, then zoom in and compare. Drag the finished video straight into Discord or save it.',
              ],
            ].map(([Icon, title, desc]: any) => (
              <div key={title}>
                <Icon />
                <div>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </div>
              </div>
            ))}
          </div>
          <button className="primary block" onClick={() => morph('dialog', () => setDialog(''))}>
            Got it <ChevronRight />
          </button>
        </Modal>
      )}
      {dialog === 'settings' && (
        <Modal title="Settings" close={() => setDialog('')}>
          <div className="settingsTabs" role="tablist">
            {(['simple', 'advanced'] as const).map((id) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                {id === 'simple' ? 'Simple' : 'Advanced'}
              </button>
            ))}
          </div>
          {tab === 'simple' ? (
            <div role="tabpanel">
              <label className="row checkRow">
                <span>Head start (compress early)</span>
                <input
                  type="checkbox"
                  checked={prefs.headStart}
                  onChange={(e) => setPrefs({ ...prefs, headStart: e.target.checked })}
                />
              </label>
              <p className="note">
                Starts exporting while you look over your settings. Turn it off on a slower PC, or if nothing
                should compress until you ask. It's always off on battery.
              </p>
              <label className="row checkRow">
                <span>Animations</span>
                <input
                  type="checkbox"
                  checked={prefs.animations}
                  onChange={(e) => setPrefs({ ...prefs, animations: e.target.checked })}
                />
              </label>
              <p className="note">
                The seagulls, waves and transitions. Turn off to save power and processor time.
              </p>
              <label className="row checkRow">
                <span>Notify when an export finishes</span>
                <input
                  type="checkbox"
                  checked={prefs.notify}
                  onChange={(e) => setPrefs({ ...prefs, notify: e.target.checked })}
                />
              </label>
              <p className="note">
                Shows a notification if Gullp! is in the background when encoding completes.
              </p>
              <label className="row checkRow">
                <span>Keep the original when it already fits</span>
                <input
                  type="checkbox"
                  checked={prefs.keepOriginal}
                  onChange={(e) => setPrefs({ ...prefs, keepOriginal: e.target.checked })}
                />
              </label>
              <p className="note">
                A clip under the target with no crop, cuts or effects is copied untouched: instant, full
                quality.
              </p>
              {contextMenu.supported && (
                <>
                  <label className="row checkRow">
                    <span>Right-click &ldquo;Compress with Gullp!&rdquo; in Explorer</span>
                    <input
                      type="checkbox"
                      checked={contextMenu.enabled}
                      onChange={(e) => void toggleContextMenu(e.target.checked)}
                    />
                  </label>
                  <p className="note">
                    Adds Gullp! to the context menu for video files on this Windows account.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div role="tabpanel">
              <label className="row">
                Encoder
                <select
                  value={prefs.encoder}
                  onChange={(e) => setPrefs({ ...prefs, encoder: e.target.value as Prefs['encoder'] })}
                >
                  <option value="auto">
                    Auto
                    {status?.devices
                      ? ' · ' + devices[pickDevice('auto', prefs.codec, status.devices) as Device]
                      : ''}
                  </option>
                  {found.map(([d]) => (
                    <option key={d} value={d}>
                      {devices[d]}
                    </option>
                  ))}
                  <option value="cpu">CPU</option>
                </select>
              </label>
              <p className="note">
                {!status?.devices
                  ? 'Checking your graphics hardware…'
                  : found.length
                    ? 'Found ' +
                      found
                        .map(([d, list]) => `${devices[d]} (${list.map((c) => codecs[c].label).join(', ')})`)
                        .join(', ') +
                      '. Graphics hardware is much faster. The CPU usually keeps more detail at small sizes.'
                    : 'No supported graphics encoder was found, so Gullp! uses the CPU.'}
              </p>
              <label className="row">
                Format
                <select
                  value={prefs.codec}
                  onChange={(e) => setPrefs({ ...prefs, codec: e.target.value as Codec })}
                >
                  {Object.entries(codecs).map(([key, c]) => (
                    <option key={key} value={key}>
                      {c.label} ({c.ext.toUpperCase()})
                    </option>
                  ))}
                </select>
              </label>
              <p className="note">{codecs[prefs.codec].note}</p>
              <label className="row">
                Encoding speed
                <select
                  value={prefs.slow ? 'medium' : 'fast'}
                  onChange={(e) => setPrefs({ ...prefs, slow: e.target.value === 'medium' })}
                >
                  <option value="fast">Fast</option>
                  <option value="medium">Higher quality</option>
                </select>
              </label>
              <p className="note">
                Higher quality takes longer and can preserve more detail at a low bitrate.
              </p>
              <label className="row">
                Preview length
                <select
                  value={prefs.sampleLength}
                  onChange={(e) => setPrefs({ ...prefs, sampleLength: +e.target.value })}
                >
                  {[3, 5, 10, 15].map((n) => (
                    <option key={n} value={n}>
                      {n} seconds
                    </option>
                  ))}
                </select>
              </label>
              <p className="note">
                Previews use your export settings. The exact quality can vary as the encoder distributes bits
                across the whole video.
              </p>
              <label className="row checkRow">
                <span>Use binary MiB (1,024 KB) instead of decimal MB</span>
                <input
                  type="checkbox"
                  checked={prefs.useMiB}
                  onChange={(e) => setPrefs({ ...prefs, useMiB: e.target.checked })}
                />
              </label>
              <p className="note">Decimal MB leaves extra headroom below binary MiB upload limits.</p>
              <label className="row checkRow">
                <span>Mix all audio tracks in batch mode</span>
                <input
                  type="checkbox"
                  checked={prefs.batchMixTracks}
                  onChange={(e) => setPrefs({ ...prefs, batchMixTracks: e.target.checked })}
                />
              </label>
              <p className="note">
                Off keeps track 1 only so OBS recordings with a combined track aren&apos;t doubled.
              </p>
              <div className="captionModelsBox">
                <div className="captionModelsTitle">Recordings inbox folders</div>
                <div className="inboxFoldersList">
                  {inboxDirs.length === 0 ? (
                    <small className="inlineStatus">
                      Watching default Videos / OBS / ShadowPlay / Medal folders.
                    </small>
                  ) : (
                    inboxDirs.map((dir) => (
                      <div className="row inboxFolderRow" key={dir}>
                        <span title={dir}>{dir}</span>
                        <button
                          type="button"
                          className="icon"
                          title="Stop watching folder"
                          onClick={() =>
                            void api
                              .removeInboxDir(dir)
                              .then((next) => {
                                setInboxDirs(next)
                                void api
                                  .inbox()
                                  .then(setInbox)
                                  .catch(() => {})
                              })
                              .catch((e) => setError(formatError(e, 'Could not remove folder.')))
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))
                  )}
                  <button
                    type="button"
                    className="secondary smallBtn"
                    onClick={() =>
                      void api
                        .pickInboxDir()
                        .then((next) => {
                          setInboxDirs(next)
                          void api
                            .inbox()
                            .then(setInbox)
                            .catch(() => {})
                        })
                        .catch((e) => setError(formatError(e, 'Could not add folder.')))
                    }
                  >
                    <FolderPlus size={15} />
                    Add recordings folder
                  </button>
                </div>
              </div>
              <div className="captionModelsBox">
                <div className="captionModelsTitle">Auto captions models</div>
                {(Object.keys(captionModels) as CaptionModelId[]).map((id) => {
                  const info = captionModel.models[id]
                  const { label, note } = captionModels[id]
                  if (!info.supported) return null
                  return (
                    <div className="row checkRow modelRow" key={id}>
                      <label className="modelLabel">
                        <input
                          type="radio"
                          name="captionModel"
                          checked={info.ready && captionModel.active === id}
                          disabled={!info.ready}
                          onChange={() =>
                            void api
                              .setCaptionModel(id)
                              .then(setCaptionModel)
                              .catch((e) => setError(formatError(e, 'Could not select model.')))
                          }
                        />
                        <span>
                          {label}
                          <small className="inlineStatus">
                            {note} {roughMb(info.size)}
                            {info.ready ? ' · Ready' : ''}
                          </small>
                        </span>
                      </label>
                      <ModelButton
                        label={label}
                        ready={info.ready}
                        download={() => void downloadSpeechModel(id)}
                        remove={() => removeSpeechModel(id)}
                      />
                    </div>
                  )
                })}
                {captionModel.speakers.supported && (
                  <div className="row checkRow modelRow">
                    <span className="modelLabel speakerLabel">
                      <span>
                        {speakerModel.label}
                        <small className="inlineStatus">
                          {speakerModel.note} {roughMb(captionModel.speakers.size)}
                          {captionModel.speakers.ready ? ' · Ready' : ''}
                        </small>
                      </span>
                    </span>
                    <ModelButton
                      label={speakerModel.label}
                      ready={captionModel.speakers.ready}
                      download={() => void downloadSpeechModel('speakers')}
                      remove={() => removeSpeechModel('speakers')}
                    />
                  </div>
                )}
                <label className="row checkRow whisperGpuRow">
                  <span>Use GPU for Whisper (auto-falls back to CPU)</span>
                  <input
                    type="checkbox"
                    checked={prefs.whisperGpu}
                    onChange={(e) => setPrefs({ ...prefs, whisperGpu: e.target.checked })}
                  />
                </label>
              </div>
              <p className="note">
                Captions are made on this computer and burned into the video. Parakeet and speaker detection
                are by NVIDIA, Whisper is by OpenAI.
              </p>
            </div>
          )}
          <button className="secondary block" onClick={() => setPrefs(defaultPrefs)}>
            Restore defaults
          </button>
          {status?.ready && (
            <small className="about">
              FFmpeg {status.version} ·{' '}
              {status.source === 'bundled' ? 'included with Gullp!' : 'from this computer'}
            </small>
          )}
        </Modal>
      )}
      {batchResults && (
        <Modal
          title={batchSaved ? 'Batch saved' : `${okBatch.length} of ${batchResults.length} videos ready`}
          wide
          close={() => setBatchResults(undefined)}
        >
          <div className="splitResults batchList">
            {batchResults.map((item, i) => (
              <div className="partRow" key={item.id || item.sourceName + i}>
                {item.error ? (
                  <div className="batchErrorRow">
                    <FileVideo />
                    <span>
                      <strong>{item.sourceName}</strong>
                      <small>{item.error}</small>
                    </span>
                  </div>
                ) : (
                  <>
                    <div
                      className="fileCard"
                      draggable
                      role="button"
                      tabIndex={-1}
                      title="Drag this file into Discord, a chat or a folder"
                      onDragStart={(e) => {
                        e.preventDefault()
                        api.drag(item.id)
                      }}
                    >
                      {item.thumb ? <img src={item.thumb} alt="" draggable={false} /> : <FileVideo />}
                      <span>
                        <strong>{item.name}</strong>
                        <small>
                          {item.sourceBytes && item.bytes && item.bytes < item.sourceBytes * 0.98
                            ? mb(item.sourceBytes, prefs.useMiB) + ' → '
                            : ''}
                          {item.bytes != null ? mb(item.bytes, prefs.useMiB) : ''}
                          {item.duration != null ? ` · ${time(item.duration, true)}` : ''}
                        </small>
                      </span>
                      <GripVertical />
                    </div>
                    <button
                      className="secondary icon"
                      title="Save this file"
                      onClick={() =>
                        void api
                          .save(item.id)
                          .then((dest) => {
                            if (dest) setNotice({ id: performance.now(), message: 'Saved ' + item.name })
                          })
                          .catch((e) => setError(formatError(e, 'Could not save file.')))
                      }
                    >
                      <Download />
                    </button>
                    <button
                      className="secondary icon"
                      title={`Copy to clipboard for Discord (${modKey}V)`}
                      onClick={() =>
                        void api
                          .copy(item.id)
                          .then((ok) => {
                            if (ok) {
                              setBatchCopiedId(item.id || '')
                              setNotice({
                                id: performance.now(),
                                message: `Copied! Paste into Discord with ${modKey}V`,
                              })
                            } else {
                              setNotice({
                                id: performance.now(),
                                message: 'Clipboard file copy is not supported on this platform.',
                              })
                            }
                          })
                          .catch((e) => setError(formatError(e, 'Could not copy file.')))
                      }
                    >
                      {batchCopiedId === item.id ? <Check /> : <Copy />}
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
          {batchSaved ? (
            <button className="primary block" onClick={() => api.reveal(batchSaved)}>
              Show in folder
            </button>
          ) : okBatch.length > 0 ? (
            <button
              className="primary block"
              onClick={() =>
                void api
                  .saveAll()
                  .then((dir) => {
                    if (dir) setBatchSaved(dir)
                  })
                  .catch((e) => setError(formatError(e, 'Could not save batch.')))
              }
            >
              <Download />
              Save all {okBatch.length} videos
            </button>
          ) : null}
        </Modal>
      )}
      {pending && (
        <Confirm
          title={pending.kind === 'close' ? 'Close this video?' : 'Open a different video?'}
          message={
            editor.current.dirty === 'export'
              ? "Your compressed video hasn't been saved. It will be discarded along with your edits."
              : 'Your trims, cuts and settings for this video will be discarded.'
          }
          action={pending.kind === 'close' ? 'Close video' : 'Open new video'}
          close={() => setPending(undefined)}
          confirm={() => {
            setPending(undefined)
            if (pending.kind === 'close') close(pending.target)
            else {
              setSize(editor.current.target)
              void load(pending.file)
            }
          }}
        />
      )}
      {busy && <Busy {...busy} />}
      {splash && <Splash key={splash.id} {...splash} done={() => setSplash(undefined)} />}
      {error && (
        <Modal title="We hit a snag" close={() => setError('')}>
          <p className="error">{error}</p>
          <button className="secondary block" onClick={() => setError('')}>
            Go back
          </button>
        </Modal>
      )}
      {notice && <Toast notice={notice} done={() => setNotice(undefined)} />}
    </div>
  )
}
async function start() {
  const config = await api.getConfig().catch(() => undefined)
  const dark = !!config?.dark
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  createRoot(document.getElementById('root')!).render(
    <App
      initialDark={dark}
      target={upgradeSize(config?.lastTarget)}
      initialInboxDirs={Array.isArray(config?.inboxDirs) ? config.inboxDirs : []}
      initialDismissedClip={typeof config?.dismissedClip === 'number' ? config.dismissedClip : 0}
    />
  )
}
void start()
