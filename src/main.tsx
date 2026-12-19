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
} from 'lucide-react'
import '@fontsource-variable/dm-sans'
import './style.css'
import icon from '../assets/icon.svg'
import { codecs, devices, pickDevice } from '../desktop/plan.mjs'
import { Shore } from './Gulls'
import { HomeCrew, Processing, Worker } from './Crew'
import { Confirm, Modal, Targets } from './common'
import { Editor, type EditorState } from './Editor'
import './theme.css'
import {
  ago,
  init,
  defaultPrefs,
  type Source,
  type Work,
  type Prefs,
  type Status,
  type Codec,
  type Device,
  type InboxClip,
  type ModelStatus,
  type CaptionModelId,
} from './model'

const api = window.gull
document.documentElement.dataset.platform = api.platform
function readPrefs(): Prefs {
  try {
    const prefs = { ...defaultPrefs, ...JSON.parse(localStorage.getItem('prefs') || '{}') }
    if (!Object.hasOwn(codecs, prefs.codec)) prefs.codec = defaultPrefs.codec
    if (!Object.hasOwn(devices, prefs.encoder)) prefs.encoder = 'auto'
    if (![3, 5, 10, 15].includes(prefs.sampleLength)) prefs.sampleLength = defaultPrefs.sampleLength
    return prefs
  } catch {
    return defaultPrefs
  }
}
function readSize(fallback?: number): number {
  try {
    const saved = Number(localStorage.getItem('lastTarget') ?? fallback)
    return Number.isFinite(saved) && saved >= 0.1 && saved <= 100000 ? saved : 10
  } catch {
    return 10
  }
}
type Pending = { kind: 'close'; target: number } | { kind: 'replace'; file: string }
function App({ initialDark, target }: { initialDark: boolean; target?: number }) {
  const [dark, setDark] = useState(initialDark)
  function toggleTheme() {
    document.documentElement.dataset.theme = dark ? 'light' : 'dark'
    setDark(!dark)
    void api.setConfig({ dark: !dark }).catch(() => setError('Could not save your theme.'))
  }
  const [prefs, setPrefs] = useState<Prefs>(readPrefs)
  const [status, setStatus] = useState<Status>()
  const [source, setSource] = useState<Source>()
  const [size, setSizeState] = useState(() => readSize(target))
  const [inbox, setInbox] = useState<InboxClip[]>([])
  const [dismissedClip, setDismissedClip] = useState(0)
  const [contextMenu, setContextMenuState] = useState<{ supported: boolean; enabled: boolean }>({
    supported: false,
    enabled: false,
  })
  const [captionModel, setCaptionModel] = useState<ModelStatus>({
    ready: false,
    active: 'tiny',
    bytes: 0,
    size: 77691713,
    models: {
      tiny: { id: 'tiny', ready: false, bytes: 0, size: 77691713 },
      base: { id: 'base', ready: false, bytes: 0, size: 147951465 },
    },
  })
  const [dialog, setDialog] = useState('')
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const [pending, setPending] = useState<Pending>()
  const [busy, setBusy] = useState<{ label: string; value: number; detail?: string }>()
  const editor = useRef<EditorState>({ dirty: '', target: size })
  const setSize = useCallback((next: number) => {
    setSizeState(next)
    if (Number.isFinite(next) && next >= 0.1 && next <= 100000) {
      localStorage.setItem('lastTarget', String(next))
      void api.setConfig({ lastTarget: next })
    }
  }, [])
  const work: Work = useCallback(async <T,>(label: string, fn: () => Promise<T>) => {
    setBusy({ label, value: 0 })
    try {
      return await fn()
    } catch (e) {
      const message = String(e).split('Error: ').pop() || 'Please try again.'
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
      const devices = await api.devices()
      setStatus((prev) => prev && { ...prev, devices })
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
      setError(String(e).split('Error: ').pop() || 'Could not update Explorer menu.')
    }
  }
  async function downloadSpeechModel(modelId: CaptionModelId = 'tiny') {
    const label = modelId === 'base' ? 'Downloading Whisper Base' : 'Downloading Whisper Tiny'
    const result = await work(label, () => api.downloadCaptions(modelId))
    if (result) setCaptionModel(result)
    return result
  }
  const latestClip = inbox.find((c) => c.mtime > dismissedClip)
  async function load(file?: string) {
    const result = await work('Checking your video', () => api.load(file))
    if (result) setSource(result)
  }
  // Opening a new file replaces the editor, so confirm first when there's work to lose.
  function open(file: string) {
    if (source && editor.current.dirty) return setPending({ kind: 'replace', file })
    if (source) setSize(editor.current.target)
    void load(file)
  }
  async function browse() {
    const file = await api.choose()
    if (file) open(file)
  }
  function close(target: number) {
    setSource(undefined)
    setSize(target || 10)
    void api.reset()
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'o' && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        void browse()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const ready = status?.ready !== false
  const accepting = () => ready && !busy && !dialog && !error && !document.querySelector('dialog[open]')
  const device = pickDevice(prefs.encoder, prefs.codec, status?.devices) as Device
  const order = Object.keys(devices)
  const found = (Object.entries(status?.devices || {}) as [Device, Codec[]][])
    .filter(([d]) => d !== 'cpu')
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
  const installCommand = status?.platform === 'darwin' ? 'brew install ffmpeg' : 'winget install Gyan.FFmpeg'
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
        if (!drag || !accepting()) return
        const files = e.dataTransfer.files
        if (files.length !== 1) {
          setError('Drop one video at a time.')
          return
        }
        const file = api.filePath(files[0])
        if (file) open(file)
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
          <button className="icon settings" title="Settings" onClick={() => setDialog('settings')}>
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
              <button className="secondary" onClick={() => navigator.clipboard.writeText(installCommand)}>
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
            key={source.url}
            source={source}
            prefs={prefs}
            setPrefs={setPrefs}
            status={status}
            captionModel={captionModel}
            downloadCaptionModel={downloadSpeechModel}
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
                  <button
                    className="icon inboxDismiss"
                    title="Dismiss"
                    onClick={() => setDismissedClip(latestClip.mtime)}
                  >
                    <X />
                  </button>
                </div>
              )}
              <h1>{drag ? 'Drop to open' : 'Drop a video here'}</h1>
              <p>MP4, MOV, MKV, WebM, AVI &amp; more</p>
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
          <Targets value={size} change={setSize} />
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
              · {status?.devices ? devices[device] : 'Checking hardware…'}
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
                'Open one file or drop it onto the window. Everything happens on this device.',
              ],
              [
                Target,
                'Set your upload limit',
                'Choose a Discord preset or enter a custom size in decimal MB. Auto adjusts the bitrate and resolution as you edit.',
              ],
              [
                Scissors,
                'Keep the good bits',
                'Drag the yellow trim handles, crop the frame or review quiet and frozen sections. Press Space to play, use the arrow keys to seek and Ctrl+Z to undo.',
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
          <button className="primary block" onClick={() => setDialog('')}>
            Got it <ChevronRight />
          </button>
        </Modal>
      )}
      {dialog === 'settings' && (
        <Modal title="Settings" close={() => setDialog('')}>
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
          <p className="note">Higher quality takes longer and can preserve more detail at a low bitrate.</p>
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
            <span>Notify when an export finishes</span>
            <input
              type="checkbox"
              checked={prefs.notify}
              onChange={(e) => setPrefs({ ...prefs, notify: e.target.checked })}
            />
          </label>
          <p className="note">Shows a notification if Gullp! is in the background when encoding completes.</p>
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
              <p className="note">Adds Gullp! to the context menu for video files on this Windows account.</p>
            </>
          )}
          <div className="captionModelsBox">
            <div className="captionModelsTitle">Auto captions models</div>
            {(['tiny', 'base'] as CaptionModelId[]).map((id) => {
              const info = captionModel.models[id]
              const active = info.ready && captionModel.active === id
              return (
                <div className="row checkRow modelRow" key={id}>
                  <label className="modelLabel">
                    <input
                      type="radio"
                      name="captionModel"
                      checked={active}
                      disabled={!info.ready}
                      onChange={() => void api.setCaptionModel(id).then(setCaptionModel)}
                    />
                    <span>
                      {id === 'tiny' ? 'Whisper Tiny' : 'Whisper Base'}
                      <small className="inlineStatus">
                        {id === 'tiny' ? 'Fast · ~75 MB' : 'More accurate on noisy comms · ~142 MB'}
                        {info.ready ? ' · Ready' : ''}
                      </small>
                    </span>
                  </label>
                  {info.ready ? (
                    <button
                      className="secondary smallBtn"
                      onClick={() => void api.removeCaptions(id).then(setCaptionModel)}
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      className="secondary smallBtn"
                      onClick={() => void downloadSpeechModel(id)}
                    >
                      Download
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <p className="note">Runs locally to burn captions into videos. Base is more accurate for game voice chat.</p>
          <button className="secondary block" onClick={() => setPrefs(defaultPrefs)}>
            Restore defaults
          </button>
          {status?.ready && (
            <small className="about">
              FFmpeg {status.version} ·{' '}
              {status.source === 'bundled' ? 'included with Gullp!' : 'from this PC'}
            </small>
          )}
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
      {busy && (
        <Modal title={busy.label}>
          <Processing {...busy} cancel={() => api.cancel()} />
        </Modal>
      )}
      {error && (
        <Modal title="We hit a snag" close={() => setError('')}>
          <p className="error">{error}</p>
          <button className="secondary block" onClick={() => setError('')}>
            Go back
          </button>
        </Modal>
      )}
    </div>
  )
}
async function start() {
  const config = await api.getConfig().catch(() => undefined)
  const dark = !!config?.dark
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  createRoot(document.getElementById('root')!).render(<App initialDark={dark} target={config?.lastTarget} />)
}
void start()
