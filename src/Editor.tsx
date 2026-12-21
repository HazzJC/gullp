import { useState, useRef, useEffect, useEffectEvent, useMemo, type CSSProperties } from 'react'
import {
  ArrowLeft,
  Play,
  Pause,
  Volume2,
  VolumeX,
  ScanSearch,
  Crop as CropIcon,
  Check,
  ChevronDown,
  SlidersHorizontal,
  Eye,
  Download,
  Scissors,
  FolderOpen,
  CheckCircle2,
  Undo2,
  Redo2,
  Film,
  RotateCcw,
  GripVertical,
  FileVideo,
  AudioLines,
  Flame,
  Copy,
  Layers,
  Subtitles,
  Zap,
} from 'lucide-react'
import {
  clamp,
  plan,
  codecs,
  devices,
  pickDevice,
  splitCount,
  speeds,
  defaultCrf,
  unitBytes,
  maxCuts,
} from '../desktop/plan.mjs'
import {
  full,
  formatError,
  mb,
  time,
  trackName,
  type Source,
  type Work,
  type Edit,
  type Result,
  type Suggestion,
  type Highlight,
  type Span,
  type Prefs,
  type Status,
  type Codec,
  type Device,
  type ModelStatus,
  type CaptionCue,
  type CaptionModelId,
  type CaptionSettings,
  type Speed,
  type Playback,
} from './model'
import { Modal, Targets, Toast, type Notice } from './common'
import { Count, Shrink, morph } from './motion'
import { Compare } from './Compare'
import { CaptionsModal } from './CaptionsModal'
import { CropBox, Timeline } from './Timeline'
import { Workshop, Success } from './Crew'

const api = window.gull
export type EditorState = { dirty: '' | 'edits' | 'export'; target: number }
type Props = {
  source: Source
  initial: Edit
  prefs: Prefs
  setPrefs: (p: Prefs) => void
  status?: Status
  captionModel: ModelStatus
  downloadCaptionModel: (modelId?: CaptionModelId) => Promise<ModelStatus | undefined>
  work: Work
  leave: (target: number) => void
  report: (state: EditorState) => void
  playback?: Playback
  busy: boolean
  // The graphics card that has already answered while the other encoders are still being tested.
  likely?: Device
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const encodePresets: {
  id: string
  label: string
  apply: (source: Source) => { edit: Partial<Edit>; codec?: Codec }
}[] = [
  {
    id: 'balanced',
    label: 'Balanced',
    apply: () => ({
      edit: {
        mode: 'size',
        height: 0,
        rate: 0,
        fps: 0,
        speed: 1,
        audio: 0,
        muted: false,
        denoise: false,
        denoiseTracks: [],
        normalize: false,
      },
      codec: 'h264',
    }),
  },
  {
    id: 'gameplay',
    label: 'Gameplay 60fps',
    apply: (source) => ({
      edit: {
        mode: 'size',
        height: Math.min(720, source.height),
        fps: source.fps >= 60 ? 60 : source.fps,
        rate: 0,
        speed: 1,
        audio: 0,
        muted: false,
        denoise: false,
        denoiseTracks: [],
        normalize: false,
      },
      codec: 'h264',
    }),
  },
  {
    id: 'gif',
    label: 'Meme GIF',
    apply: () => ({
      edit: {
        mode: 'size',
        height: 360,
        fps: 12,
        rate: 0,
        audio: 0,
        muted: true,
        speed: 1,
        denoise: false,
        denoiseTracks: [],
        normalize: false,
      },
      codec: 'gif',
    }),
  },
  {
    id: 'voice',
    label: 'Voice clip',
    apply: () => ({
      edit: {
        mode: 'size',
        height: 360,
        fps: 15,
        audio: 96,
        muted: false,
        speed: 1,
        normalize: true,
        denoise: true,
        denoiseTracks: [],
        rate: 0,
      },
      codec: 'h264',
    }),
  },
]

// Edits settle for a moment before they become an undo step, so a drag is one step.
function useHistory(initial: Edit) {
  const [settings, setSettings] = useState(initial)
  const latest = useRef(settings)
  latest.current = settings
  const log = useRef({ past: [] as Edit[], future: [] as Edit[], saved: initial })
  const [, rerender] = useState(0)
  function checkpoint() {
    const h = log.current
    if (same(h.saved, latest.current)) return
    h.past = [...h.past.slice(-99), h.saved]
    h.future = []
    h.saved = latest.current
    rerender((n) => n + 1)
  }
  useEffect(() => {
    const timer = setTimeout(checkpoint, 450)
    return () => clearTimeout(timer)
  }, [settings])
  function step(back: boolean) {
    checkpoint()
    const h = log.current
    const next = (back ? h.past : h.future).pop()
    if (!next) return false
    ;(back ? h.future : h.past).push(h.saved)
    h.saved = next
    setSettings(next)
    rerender((n) => n + 1)
    return true
  }
  const h = log.current
  return {
    settings,
    setSettings,
    checkpoint,
    undo: () => step(true),
    redo: () => step(false),
    canUndo: h.past.length > 0 || !same(h.saved, settings),
    canRedo: h.future.length > 0 && same(h.saved, settings),
  }
}

export function Editor({
  source: original,
  initial,
  prefs,
  setPrefs,
  status,
  captionModel,
  downloadCaptionModel,
  work,
  leave,
  report,
  playback,
  busy,
  likely,
}: Props) {
  const [source, setSource] = useState(original)
  const { settings, setSettings, checkpoint, undo, redo, canUndo, canRedo } = useHistory(initial)
  // Until hardware detection finishes, leave the device out and let the engine choose.
  const device = status?.devices
    ? (pickDevice(prefs.encoder, prefs.codec, status.devices) as Device)
    : undefined
  const edit: Edit = useMemo(() => ({ ...settings, ...prefs, device }), [settings, prefs, device])
  const update = (change: Partial<Edit>) => setSettings((prev) => ({ ...prev, ...change }))
  const p = useMemo(() => plan(source, edit), [source, edit])
  const isGif = prefs.codec === 'gif'
  const qualityMode = !isGif && edit.mode === 'quality'
  const format = codecs[prefs.codec]
  const unit = prefs.useMiB ? 'MiB' : 'MB'
  const [at, setAt] = useState(0),
    [playing, setPlaying] = useState(false)
  const [cropping, setCropping] = useState(false),
    [advanced, setAdvanced] = useState(false)
  const [preview, setPreview] = useState<Result>(),
    [output, setOutput] = useState<Result>(),
    [splitOutputs, setSplitOutputs] = useState<Result[]>(),
    [showOutput, setShowOutput] = useState(false)
  const [saved, setSaved] = useState(''),
    [saving, setSaving] = useState(false),
    [copiedId, setCopiedId] = useState('')
  const [watching, setWatching] = useState(false),
    [watchUrl, setWatchUrl] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>(),
    [review, setReview] = useState(false)
  const [foundHighlights, setFoundHighlights] = useState<Highlight[]>(),
    [reviewHighlights, setReviewHighlights] = useState(false)
  const [peaks, setPeaks] = useState<number[]>([])
  const [captionPrompt, setCaptionPrompt] = useState(false)
  const [captionEditor, setCaptionEditor] = useState(false)
  const [captionCacheMeta, setCaptionCacheMeta] = useState<{ key: string; cached: boolean }>()
  const [calibration, setCalibration] = useState<{ key: string; factor: number }>()
  const [mark, setMark] = useState<number>()
  const [snip, setSnip] = useState<{ id: number; from: number; to: number }>()
  const [notice, setNotice] = useState<Notice>()
  const [refining, setRefining] = useState<'listen' | 'shine'>()
  const refinement = useRef<number>(0)
  const copyTimer = useRef<number>(0)
  const freePlayEnd = useRef<number | null>(null)
  const refine = (change: Partial<Edit>) => {
    update(change)
    const audio = [
      'tracks',
      'muted',
      'audio',
      'trackVolumes',
      'denoiseTracks',
      'denoise',
      'normalize',
      'captions',
    ]
    setRefining(Object.keys(change).every((key) => audio.includes(key)) ? 'listen' : 'shine')
    clearTimeout(refinement.current)
    refinement.current = window.setTimeout(() => setRefining(undefined), 2200)
  }
  useEffect(
    () => () => {
      clearTimeout(refinement.current)
      clearTimeout(copyTimer.current)
    },
    []
  )
  const [failed, setFailed] = useState(false)
  // Swap in the background playback copy when it's ready, or offer the H.264 fallback if it failed.
  useEffect(() => {
    if (!source.preparing || !playback) return
    if (playback.url) setSource((s) => ({ ...s, url: playback.url!, preparing: false }))
    else if (playback.error) {
      setSource((s) => ({ ...s, preparing: false }))
      setFailed(true)
    }
  }, [playback?.url, playback?.error, source.preparing])
  const video = useRef<HTMLVideoElement>(null)
  const playhead = useRef<HTMLElement>(null)
  // Dragging asks for frames faster than a video can seek. Let each seek finish, then jump straight
  // to the newest position, so the picture keeps up with the pointer.
  const wanted = useRef<number | undefined>(undefined)
  const position = () => wanted.current ?? video.current?.currentTime ?? at
  function jump(t: number) {
    const v = video.current!
    if (v.seeking) wanted.current = t
    else v.currentTime = t
  }
  function settled() {
    const next = wanted.current
    wanted.current = undefined
    if (next != null && video.current) video.current.currentTime = next
  }
  const aspect = (source.width * source.sar) / source.height
  const { duration } = source
  const tracks = source.audioTracks || []
  const tracksKey = p.tracks.join(',')
  const edited = useMemo(
    () => !same({ ...settings, ...prefs, target: 0 }, { ...initial, target: 0 }),
    [settings, prefs, initial]
  )
  const unsaved = !!output && (!saved || saved.startsWith('Error'))
  useEffect(() => {
    report({ dirty: unsaved ? 'export' : edited ? 'edits' : '', target: edit.target })
  }, [unsaved, edited, edit.target, report])
  // The editor's player can only play one track. Previews and exports mix every selected track.
  useEffect(() => {
    const v = video.current
    if (!v) return
    const list = (v as any)?.audioTracks
    const first = p.tracks[0] ?? 0
    if (list && list.length >= 2) {
      for (let i = 0; i < list.length; i++) list[i].enabled = i === first
    }
    const vol = edit.trackVolumes?.[first] ?? 100
    v.volume = clamp(vol / 100, 0, 1)
  }, [tracksKey, source.url, edit.trackVolumes])
  useEffect(() => {
    if (video.current) video.current.playbackRate = edit.speed || 1
  }, [edit.speed, source.url])
  // Fetch audio waveform peaks in the background for all selected tracks.
  useEffect(() => {
    setSuggestions(undefined)
    setFoundHighlights(undefined)
    setPeaks([])
  }, [tracksKey])
  useEffect(() => {
    if (!source.audio || !p.tracks.length) {
      setPeaks([])
      return
    }
    let alive = true
    void api
      .waveform(p.tracks, 480)
      .then((data) => {
        if (alive) setPeaks(data || [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [source.url, source.audio, tracksKey])
  function seek(t: number) {
    freePlayEnd.current = null
    video.current!.pause()
    jump(t)
    setAt(t)
  }
  function toggle() {
    const v = video.current!
    if (!v.paused) {
      freePlayEnd.current = null
      return v.pause()
    }
    freePlayEnd.current = null
    if (!p.spans.length) return
    if (v.currentTime >= edit.end - 0.01 || v.currentTime < edit.start) v.currentTime = p.spans[0][0]
    void v.play().catch(() => {})
  }
  function history(back: boolean) {
    setMark(undefined)
    setCropping(false)
    if (!(back ? undo() : redo())) return
    setNotice({ id: performance.now(), message: back ? 'Undone' : 'Redone' })
  }
  function resetWith(change: Partial<Edit>, message: string) {
    checkpoint()
    update(change)
    setMark(undefined)
    setNotice({ id: performance.now(), message, undo: () => history(true) })
  }
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]') || (e.target as Element)?.matches('input,select,textarea'))
      return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      history(!e.shiftKey)
      return
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      history(false)
      return
    }
    if (e.code === 'Space') {
      if ((e.target as Element)?.closest('button')?.matches(':focus-visible')) return
      e.preventDefault()
      toggle()
    }
    const cur = position()
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      seek(clamp(cur + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 / source.fps : 1), 0, duration))
    }
    if (!mod && !e.altKey) {
      const lower = e.key.toLowerCase()
      const min = Math.min(0.25, duration)
      if (lower === 'i') {
        e.preventDefault()
        checkpoint()
        const next = clamp(cur, 0, edit.end - min)
        update({ start: next })
        setNotice({ id: performance.now(), message: `Start set to ${time(next, true)}` })
      } else if (lower === 'o') {
        e.preventDefault()
        checkpoint()
        const next = clamp(cur, edit.start + min, duration)
        update({ end: next })
        setNotice({ id: performance.now(), message: `End set to ${time(next, true)}` })
      } else if (e.key === ',') {
        e.preventDefault()
        seek(clamp(cur - 1 / source.fps, 0, duration))
      } else if (e.key === '.') {
        e.preventDefault()
        seek(clamp(cur + 1 / source.fps, 0, duration))
      }
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  useEffect(() => {
    if (!playing) return
    let frame: number
    let lastPaint = 0
    function tick() {
      const v = video.current!,
        t = v.currentTime
      if (freePlayEnd.current != null) {
        if (t >= freePlayEnd.current - 0.01) {
          freePlayEnd.current = null
          v.pause()
          return
        }
      } else {
        const next = p.spans.find(([, b]) => b > t + 0.001)
        if (!next) {
          v.pause()
          return
        }
        if (t < next[0]) v.currentTime = next[0]
      }
      // Move the playhead with every frame, but only re-render as often as the clock can change.
      if (playhead.current) playhead.current.style.left = (100 * v.currentTime) / duration + '%'
      const now = performance.now()
      if (now - lastPaint >= 90) {
        lastPaint = now
        setAt(v.currentTime)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, p.spans])
  // Only include encoding-relevant fields so toggling notify or editing caption text keeps calibration.
  const calKey = useMemo(
    () =>
      JSON.stringify([
        p.spans,
        edit.crop,
        edit.target,
        edit.useMiB,
        edit.mode,
        edit.crf,
        edit.rate,
        edit.height,
        edit.fps,
        edit.audio,
        edit.muted,
        p.tracks,
        edit.trackVolumes,
        edit.denoise,
        edit.denoiseTracks,
        edit.normalize,
        edit.fadeIn,
        edit.fadeOut,
        edit.speed,
        edit.codec,
        edit.device,
        edit.slow,
        edit.captions,
      ]),
    [p.spans, edit, p.tracks]
  )
  const calibratedEstimate =
    calibration && calibration.key === calKey
      ? clamp(p.estimate * calibration.factor, 0.01, Math.max(edit.target * 2, p.estimate * 2))
      : undefined
  const currentCaptionKey = useMemo(() => {
    const vols = p.tracks.map((t) => `${t}:${edit.trackVolumes?.[t] ?? 100}`).join(',')
    const dnTracks = Array.isArray(edit.denoiseTracks) ? edit.denoiseTracks.slice().sort().join(',') : ''
    // Speed is excluded because Whisper transcribes at 1x speed and cues are scaled on burn-in.
    return JSON.stringify([
      p.spans.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(','),
      tracksKey,
      vols,
      `${+!!edit.denoise}:${dnTracks}`,
      edit.captionSettings?.language || 'auto',
      captionModel.active,
    ])
  }, [
    p.spans,
    tracksKey,
    edit.trackVolumes,
    edit.denoise,
    edit.denoiseTracks,
    edit.captionSettings?.language,
    captionModel.active,
  ])
  const captionsStale = !!edit.captionCues && !!captionCacheMeta && captionCacheMeta.key !== currentCaptionKey
  // Only pass edited/cached cues to encode when they match the current timeline settings.
  const activeEdit: Edit =
    edit.captions && edit.captionCues && (!captionCacheMeta || !captionsStale)
      ? { ...edit, cuesAtBaseSpeed: true }
      : { ...edit, captionCues: undefined, cuesAtBaseSpeed: true }
  // Everything that changes the exported file, and nothing else.
  const exportKey = JSON.stringify({
    ...activeEdit,
    ...{ device: 0, notify: 0, sampleLength: 0, whisperGpu: 0, batchMixTracks: 0, headStart: 0 },
  })
  const exportedKey = useRef('')
  const [lead, setLead] = useState<{ key: string; value: number }>()
  const leadValue = lead?.key === exportKey ? lead.value : undefined
  useEffect(() => api.onHeadStart((key, value) => setLead(value == null ? undefined : { key, value })), [])
  const resting =
    prefs.headStart && p.valid && !busy && !playing && !source.preparing && !cropping && mark == null
  useEffect(() => {
    if (!resting || exportedKey.current === exportKey) return
    const timer = setTimeout(() => void api.headStart(activeEdit, exportKey).catch(() => {}), 700)
    return () => clearTimeout(timer)
  }, [exportKey, resting])
  // Stop as soon as the settings change, so scrubbing and previews have the hardware to themselves.
  const started = useRef(exportKey)
  useEffect(() => {
    if (started.current === exportKey) return
    started.current = exportKey
    setLead(undefined)
    void api.headStart(null).catch(() => {})
  }, [exportKey])
  // Decoding and encoding together drops frames, so playback comes first. A finished head start is kept.
  useEffect(() => {
    if (!playing) return
    setLead((now) => (now?.value === 1 ? now : undefined))
    void api.headStart(null).catch(() => {})
  }, [playing])
  const [waited, setWaited] = useState(0)
  async function openCaptionEditor() {
    video.current?.pause()
    if (!captionModel.ready) {
      setCaptionPrompt(true)
      return
    }
    if (edit.captionCues && !captionsStale) {
      setCaptionEditor(true)
      return
    }
    const res = await work('Transcribing speech', () => api.transcribe(edit, false))
    if (!res) return
    setCaptionCacheMeta({ key: currentCaptionKey, cached: res.cached })
    update({ captionCues: res.cues, cuesAtBaseSpeed: true })
    setCaptionEditor(true)
  }
  async function retranscribe(nextSettings: CaptionSettings) {
    const nextEdit = { ...edit, captionSettings: nextSettings, captionCues: undefined }
    const res = await work('Transcribing speech', () => api.transcribe(nextEdit, true))
    if (!res) return undefined
    const vols = p.tracks.map((t) => `${t}:${edit.trackVolumes?.[t] ?? 100}`).join(',')
    const dnTracks = Array.isArray(edit.denoiseTracks) ? edit.denoiseTracks.slice().sort().join(',') : ''
    const nextKey = JSON.stringify([
      p.spans.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(','),
      tracksKey,
      vols,
      `${+!!edit.denoise}:${dnTracks}`,
      nextSettings.language || 'auto',
      captionModel.active,
    ])
    return { cues: res.cues, meta: { key: nextKey, cached: res.cached } }
  }
  async function exportSrt(cues: CaptionCue[]) {
    try {
      const dest = await api.saveSrt(cues)
      if (dest) setNotice({ id: performance.now(), message: 'Saved subtitles as .SRT' })
    } catch (e) {
      setNotice({
        id: performance.now(),
        message: 'Could not save SRT: ' + formatError(e),
      })
    }
  }
  async function render(sample: boolean) {
    video.current?.pause()
    // Nothing has changed since the last export, so show it again.
    if (!sample && output && !splitOutputs && exportedKey.current === exportKey) return setShowOutput(true)
    const asked = performance.now()
    const currentPos = position()
    const hadFreshCues = !activeEdit.captionCues
    const result = await work(sample ? 'Making your preview' : 'Getting ready', () =>
      api.encode(activeEdit, sample ? currentPos : null)
    )
    if (!result) return
    if (result.captionCues && hadFreshCues) {
      update({ captionCues: result.captionCues, cuesAtBaseSpeed: true })
      setCaptionCacheMeta({ key: currentCaptionKey, cached: true })
    }
    if (result.fallback)
      setNotice({
        id: performance.now(),
        message: "The graphics card couldn't encode this video, so Gullp! used the CPU.",
      })
    if (sample) {
      const plannedBps = ((p.bitrate + p.sound + (isGif ? 0 : 3)) * 1000) / 8
      const actualBps = result.bytes / Math.max(0.1, result.duration)
      if (plannedBps > 0 && actualBps > 0 && !isGif) {
        const factor = clamp(actualBps / plannedBps, 0.4, 2.0)
        setCalibration({ key: calKey, factor })
      } else if (isGif && p.estimate > 0) {
        const plannedGifBps = (p.estimate * unitBytes(prefs.useMiB)) / Math.max(0.1, p.duration)
        if (plannedGifBps > 0)
          setCalibration({ key: calKey, factor: clamp(actualBps / plannedGifBps, 0.3, 2.5) })
      }
      setPreview(result)
    } else {
      if (output && !splitOutputs) api.discard(output.url)
      if (splitOutputs) splitOutputs.forEach((r) => api.discard(r.url))
      if (watchUrl && watchUrl !== output?.url) api.discard(watchUrl)
      setWatching(false)
      setWatchUrl('')
      setSaved('')
      setCopiedId('')
      setSplitOutputs(undefined)
      exportedKey.current = exportKey
      setLead(undefined)
      setWaited(performance.now() - asked)
      setOutput(result)
      setShowOutput(true)
    }
  }
  async function renderSplit(partsCount: number) {
    video.current?.pause()
    const hadFreshCues = !activeEdit.captionCues
    const results = await work(`Splitting into ${partsCount} parts`, () =>
      api.encodeSplit(activeEdit, partsCount)
    )
    if (!results?.length) return
    if (results[0].captionCues && hadFreshCues) {
      update({ captionCues: results[0].captionCues, cuesAtBaseSpeed: true })
      setCaptionCacheMeta({ key: currentCaptionKey, cached: true })
    }
    if (output && !splitOutputs) api.discard(output.url)
    if (watchUrl) api.discard(watchUrl)
    if (splitOutputs) splitOutputs.forEach((r) => api.discard(r.url))
    setWatching(false)
    setWatchUrl('')
    setSaved('')
    setCopiedId('')
    setSplitOutputs(results)
    exportedKey.current = ''
    setOutput(results[0])
    setShowOutput(true)
  }
  async function save(id?: string) {
    setSaving(true)
    try {
      const dest = await api.save(id)
      if (dest && !id) setSaved(dest)
      else if (dest) setNotice({ id: performance.now(), message: 'Saved part' })
    } catch (e) {
      setSaved('Error — ' + formatError(e))
    } finally {
      setSaving(false)
    }
  }
  async function saveAll() {
    setSaving(true)
    try {
      const dir = await api.saveAll()
      if (dir) setSaved(dir)
    } catch (e) {
      setSaved('Error — ' + formatError(e))
    } finally {
      setSaving(false)
    }
  }
  async function copyFile(id?: string) {
    try {
      const ok = await api.copy(id)
      if (ok) {
        setCopiedId(id || 'main')
        setNotice({ id: performance.now(), message: 'Copied! Paste into Discord with Ctrl+V' })
        clearTimeout(copyTimer.current)
        copyTimer.current = window.setTimeout(
          () => setCopiedId((prev) => (prev === (id || 'main') ? '' : prev)),
          2500
        )
      } else {
        setNotice({
          id: performance.now(),
          message: 'Clipboard file copy is not supported on this platform. Use Drag or Save instead.',
        })
      }
    } catch (e) {
      setNotice({
        id: performance.now(),
        message: 'Could not copy file: ' + formatError(e),
      })
    }
  }
  function cropRatio(r: number) {
    const w = Math.min(1, r / aspect),
      h = Math.min(1, aspect / r)
    update({ crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h }, height: 0 })
  }
  function addCut(a: number, b: number) {
    checkpoint()
    setSnip({ id: performance.now(), from: a, to: b })
    const cuts: Span[] = []
    for (const [l, r] of [...edit.cuts, [a, b]].sort((x, y) => x[0] - y[0])) {
      const last = cuts.at(-1)
      if (last && l <= last[1]) last[1] = Math.max(r, last[1])
      else cuts.push([l, r])
    }
    update({ cuts })
  }
  async function scan() {
    video.current?.pause()
    if (!suggestions) {
      const result = await work('Looking for downtime', () => api.scan(p.tracks))
      if (!result) return
      setSuggestions(result)
    }
    setReview(true)
  }
  async function scanHighlights() {
    video.current?.pause()
    if (!foundHighlights) {
      const result = await work('Looking for loud moments', () => api.highlights(p.tracks))
      if (!result) return
      setFoundHighlights(result)
    }
    setReviewHighlights(true)
  }
  function toggleCaptions(checked: boolean) {
    if (checked && !captionModel.ready) {
      setCaptionPrompt(true)
      return
    }
    refine({ captions: checked })
  }
  function toggleTrack(i: number) {
    const next = edit.tracks.includes(i)
      ? edit.tracks.filter((t) => t !== i)
      : [...edit.tracks, i].sort((a, b) => a - b)
    refine({ tracks: next.length ? next : edit.tracks, muted: !next.length })
  }
  function setTrackVol(i: number, value: number) {
    refine({ trackVolumes: { ...edit.trackVolumes, [i]: value } })
  }
  function toggleTrackDenoise(i: number) {
    const currentList = Array.isArray(edit.denoiseTracks) ? edit.denoiseTracks : []
    const next = currentList.includes(i)
      ? currentList.filter((t) => t !== i)
      : [...currentList, i].sort((a, b) => a - b)
    refine({ denoiseTracks: next, denoise: next.length > 0 })
  }
  function applyPreset(presetId: string) {
    const preset = encodePresets.find((x) => x.id === presetId)
    if (!preset) return
    checkpoint()
    const applied = preset.apply(source)
    if (applied.codec) setPrefs({ ...prefs, codec: applied.codec })
    const editPatch =
      presetId === 'voice' && tracks.length > 1
        ? { ...applied.edit, denoiseTracks: [...p.tracks] }
        : applied.edit
    refine(editPatch)
    setNotice({ id: performance.now(), message: `Applied ${preset.label} preset` })
  }
  const candidates = (suggestions || [])
    .filter((s) => s.start > edit.start + 0.1 || s.end < edit.end - 0.1)
    .map((s) => ({ ...s, start: Math.max(edit.start, s.start) + 0.2, end: Math.min(edit.end, s.end) - 0.2 }))
    .filter((s) => s.end - s.start >= 1 && !edit.cuts.some(([a, b]) => a <= s.start && b >= s.end))
  const customCrop = edit.crop.w !== 1 || edit.crop.h !== 1
  const custom = !!(
    edit.rate ||
    edit.height ||
    edit.fps ||
    edit.audio ||
    edit.speed !== 1 ||
    edit.fadeIn > 0 ||
    edit.fadeOut > 0 ||
    qualityMode
  )
  const parts = useMemo(() => splitCount(source, edit), [source, edit])
  const displayEstimate = calibratedEstimate ?? p.estimate
  const vstyle: CSSProperties = cropping
    ? {}
    : {
        width: (100 * source.width) / p.w + '%',
        height: (100 * source.height) / p.h + '%',
        top: (-p.y * 100) / p.h + '%',
        left: (-p.x * 100) / p.w + '%',
      }
  const tight =
    !isGif && !qualityMode && p.bitrate < (p.outputH * p.outputW * p.frameRate * 0.034 * p.efficiency) / 1000
  const warning =
    !qualityMode && (edit.target < 0.1 || edit.target > 100000)
      ? `Enter a target from 0.1 to 100,000 ${unit}.`
      : !p.duration
        ? 'Keep a section of the video to continue.'
        : isGif && p.duration > 15
          ? 'GIFs work best for short loops under 15 seconds.'
          : isGif && p.estimate > edit.target
            ? `Estimated GIF (~${mb(p.estimate * unitBytes(prefs.useMiB), prefs.useMiB)}) exceeds target; Gullp! will shrink it automatically.`
            : !p.valid
              ? edit.rate && p.limit >= 32
                ? 'Lower the bitrate or reset to Auto.'
                : 'Shorten the clip or raise the size limit.'
              : tight
                ? 'This may look blocky. Try trimming, speeding up or lowering the resolution.'
                : ''
  const savedOk = !!saved && !saved.startsWith('Error')
  const outFormat = output ? codecs[output.codec] : format
  const unitFactor = unitBytes(prefs.useMiB)
  return (
    <main className="editor">
      <div className="fileRow">
        <button className="icon" title="Close video" onClick={() => leave(edit.target)}>
          <ArrowLeft />
        </button>
        <h2>{source.name}</h2>
        <small>
          {mb(source.bytes, prefs.useMiB)} · {source.width} × {source.height} · {+source.fps.toFixed(2)} fps
          {source.proxy ? ' · Playback copy' : ''}
        </small>
        <div className="history">
          <button className="icon" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => history(true)}>
            <Undo2 />
          </button>
          <button
            className="icon"
            title="Redo (Ctrl+Shift+Z)"
            disabled={!canRedo}
            onClick={() => history(false)}
          >
            <Redo2 />
          </button>
          <button
            className="link"
            disabled={!edited}
            onClick={() => {
              resetWith({ ...initial, target: edit.target }, 'All edits reset')
              seek(0)
              setCropping(false)
            }}
          >
            <RotateCcw />
            Reset edits
          </button>
        </div>
      </div>
      <div className="workspace">
        <section className="editing card">
          <div className="stage">
            <div
              className="frame"
              style={
                {
                  aspectRatio: cropping ? aspect : p.outputW / p.outputH,
                  '--ratio': cropping ? aspect : p.outputW / p.outputH,
                } as CSSProperties
              }
            >
              <video
                ref={video}
                src={source.url || undefined}
                muted={isGif || edit.muted || !p.tracks.length}
                style={vstyle}
                onClick={toggle}
                onTimeUpdate={() => setAt(position())}
                onSeeked={settled}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onError={() => setFailed(true)}
              />
              {cropping && <CropBox crop={edit.crop} update={(crop) => update({ crop, height: 0 })} />}
              {source.preparing && (
                <div className="preparing" role="status">
                  <strong>Preparing playback · {Math.round((playback?.progress ?? 0) * 100)}%</strong>
                  <small>You can already trim, crop and compress.</small>
                </div>
              )}
            </div>
            {failed && (
              <button
                className="secondary fallback"
                onClick={async () => {
                  const url = await work('Preparing playback', api.proxy)
                  if (url) {
                    setFailed(false)
                    setSource({ ...source, url, proxy: true })
                  }
                }}
              >
                Make compatible playback copy
              </button>
            )}
          </div>
          <div className="playbar">
            <button title={playing ? 'Pause' : 'Play'} onClick={toggle}>
              {playing ? <Pause /> : <Play />}
            </button>
            {time(at, true)} <span>/ {time(duration, true)}</span>
            <div className="spacer" />
            {source.audio && !isGif && (
              <button
                title={edit.muted ? 'Restore audio' : 'Mute and remove audio'}
                onClick={() => refine({ muted: !edit.muted })}
              >
                {edit.muted ? <VolumeX /> : <Volume2 />}
              </button>
            )}
            <button className={customCrop || cropping ? 'active' : ''} onClick={() => setCropping(!cropping)}>
              {cropping ? <Check /> : <CropIcon />}
              {cropping ? 'Done' : 'Crop'}
            </button>
          </div>
          {cropping && (
            <div className="cropOptions">
              Drag corners
              {[
                [16, 9],
                [1, 1],
                [9, 16],
                [4, 3],
              ].map(([a, b]) => (
                <button key={a} onClick={() => cropRatio(a / b)}>
                  {a}:{b}
                </button>
              ))}
              <button onClick={() => update({ crop: full, height: 0 })}>Reset</button>
            </div>
          )}
          <Timeline
            {...{ source, edit, seek, at, peaks, update, mark, snip, playhead }}
            restoreCut={(i) => {
              checkpoint()
              update({ cuts: edit.cuts.filter((_, j) => j !== i) })
              setNotice({ id: performance.now(), message: 'Section restored', undo: () => history(true) })
            }}
            reset={() => resetWith({ start: 0, end: duration, cuts: [] }, 'Trim and cuts reset')}
          />
          <div className="editActions">
            <button
              className="secondary"
              disabled={edit.cuts.length >= maxCuts}
              title={edit.cuts.length >= maxCuts ? `Up to ${maxCuts} cuts` : undefined}
              onClick={() => {
                const cur = position()
                if (mark == null) {
                  setMark(cur)
                  video.current?.pause()
                } else if (Math.abs(mark - cur) > 0.05) {
                  addCut(Math.min(mark, cur), Math.max(mark, cur))
                  setMark(undefined)
                }
              }}
            >
              <Scissors />
              {mark == null ? 'Start cut' : 'End cut from ' + time(mark, true)}
            </button>
            {mark != null ? (
              <>
                <button onClick={() => setMark(undefined)}>Cancel</button>
                <small className="cutHint">Move the playhead to the end of the cut.</small>
              </>
            ) : (
              <>
                <button className="secondary" onClick={scan}>
                  <ScanSearch />
                  Find downtime
                </button>
                {source.audio && (
                  <button className="secondary" onClick={scanHighlights}>
                    <Flame />
                    Find highlights
                  </button>
                )}
              </>
            )}
          </div>
          {!!edit.cuts.length && (
            <div className="cuts">
              {edit.cuts.map(([a, b], i) => (
                <button
                  key={a}
                  title="Restore section"
                  onClick={() => {
                    checkpoint()
                    update({ cuts: edit.cuts.filter((_, j) => j !== i) })
                  }}
                >
                  <Undo2 />
                  {time(a, true)} – {time(b, true)}
                </button>
              ))}
            </div>
          )}
        </section>
        <aside className="card">
          {!qualityMode && (
            <Targets
              mini
              useMiB={prefs.useMiB}
              value={edit.target}
              change={(target) => refine({ target, rate: 0 })}
            />
          )}
          <div className="recipe">
            <div className="row">
              <h3>{p.copy ? 'Already fits' : custom ? 'Custom settings' : 'Suggested settings'}</h3>
              {p.copy ? (
                <span
                  className="badge"
                  title="The clip is under your target, so Gullp! copies the original without re-encoding. Crop, cut or change a setting to compress it instead."
                >
                  Original
                </span>
              ) : custom ? (
                <button
                  className="auto"
                  onClick={() =>
                    refine({
                      mode: 'size',
                      height: 0,
                      rate: 0,
                      fps: 0,
                      audio: 0,
                      speed: 1,
                      fadeIn: 0,
                      fadeOut: 0,
                    })
                  }
                >
                  <RotateCcw />
                  Reset to auto
                </button>
              ) : (
                <span className="badge" title="Gullp! picks the resolution and bitrate for your target">
                  Auto
                </span>
              )}
            </div>
            <div className="numbers">
              <div>
                <Count value={p.outputW} format={(n) => String(Math.round(n))} /> ×{' '}
                <Count value={p.outputH} format={(n) => String(Math.round(n))} />
                <small>Resolution</small>
              </div>
              <div>
                {p.copy ? (
                  'Untouched'
                ) : isGif ? (
                  `${+p.frameRate.toFixed(0)} fps`
                ) : qualityMode ? (
                  `CRF ${p.crf}`
                ) : (
                  <Count value={p.bitrate} format={(n) => Math.round(n).toLocaleString() + ' kbps'} />
                )}
                <small>
                  {p.copy
                    ? 'Original quality'
                    : isGif
                      ? 'Frame rate'
                      : qualityMode
                        ? 'Quality target'
                        : 'Video bitrate'}
                </small>
              </div>
            </div>
            <small>
              <Film />
              {isGif ? 'GIF' : format.ext.toUpperCase() + ' · ' + format.label} ·{' '}
              {p.copy
                ? 'No re-encoding'
                : (device ?? likely)
                  ? devices[(device ?? likely)!]
                  : 'Checking hardware…'}
              {!isGif && ` · ${+p.frameRate.toFixed(2)} fps`}
              {edit.speed !== 1 ? ` · ${edit.speed}×` : ''} ·{' '}
              {p.sound ? (format.audio === 'aac' ? 'AAC ' : 'Opus ') + p.sound + 'k' : 'No audio'}
            </small>
          </div>
          {!isGif && tracks.length > 1 && (
            <fieldset className="tracks">
              <legend>
                <AudioLines />
                Audio tracks
              </legend>
              {tracks.map((t, i) => {
                const checked = edit.tracks.includes(i) && !edit.muted
                const vol = edit.trackVolumes?.[i] ?? 100
                const dnChecked = Array.isArray(edit.denoiseTracks) && edit.denoiseTracks.includes(i)
                return (
                  <div className="trackItem" key={i}>
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => (edit.muted ? refine({ muted: false, tracks: [i] }) : toggleTrack(i))}
                      />
                      {trackName(t, i)}
                    </label>
                    {checked && (
                      <div className="trackVol">
                        <input
                          type="range"
                          aria-label={`Volume for ${trackName(t, i)}`}
                          min={0}
                          max={200}
                          step={5}
                          value={vol}
                          onChange={(e) => setTrackVol(i, +e.target.value)}
                        />
                        <span>{vol}%</span>
                        <label className="trackDenoise" title="Apply noise reduction only to this track">
                          <input type="checkbox" checked={dnChecked} onChange={() => toggleTrackDenoise(i)} />
                          Denoise
                        </label>
                      </div>
                    )}
                  </div>
                )
              })}
              <div className="audioPolish">
                <label>
                  <input
                    type="checkbox"
                    checked={edit.normalize}
                    onChange={(e) => refine({ normalize: e.target.checked })}
                  />
                  Even out loudness (2-pass)
                </label>
              </div>
              <small>
                {p.tracks.length > 1 && !edit.muted
                  ? `Mixing ${p.tracks.length} tracks. Analysis and exports include all selected tracks.`
                  : !p.tracks.length || edit.muted
                    ? 'No audio will be exported.'
                    : 'Tick more than one track to mix them, for example game audio and a microphone.'}
              </small>
            </fieldset>
          )}
          <button className="advanced" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
            <SlidersHorizontal />
            Advanced controls
            <ChevronDown />
          </button>
          {advanced && (
            <div className="sliders">
              <div className="quickPresets" role="group" aria-label="Quick presets">
                {encodePresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="presetChip"
                    onClick={() => applyPreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label>
                Format
                <select
                  aria-label="Format"
                  value={prefs.codec}
                  onChange={(e) => {
                    const nextCodec = e.target.value as Codec
                    const patch: Partial<Edit> = {}
                    if ((nextCodec === 'gif') !== isGif && edit.fps) patch.fps = 0
                    if (edit.mode === 'quality' && nextCodec !== 'gif') {
                      patch.crf = defaultCrf[nextCodec] || 23
                    }
                    setPrefs({ ...prefs, codec: nextCodec })
                    if (Object.keys(patch).length) refine(patch)
                  }}
                >
                  {Object.entries(codecs).map(([key, c]) => (
                    <option key={key} value={key}>
                      {c.label} ({c.ext.toUpperCase()})
                    </option>
                  ))}
                </select>
              </label>
              <small className="formatNote">{format.note}</small>
              {!isGif && (
                <label>
                  Mode
                  <select
                    aria-label="Rate mode"
                    value={edit.mode}
                    onChange={(e) => {
                      const nextMode = e.target.value as 'size' | 'quality'
                      refine({
                        mode: nextMode,
                        rate: 0,
                        crf: defaultCrf[prefs.codec as keyof typeof defaultCrf] || 23,
                      })
                    }}
                  >
                    <option value="size">Fit target size</option>
                    <option value="quality">Target quality (CRF)</option>
                  </select>
                </label>
              )}
              {qualityMode && (
                <label>
                  Quality (CRF) <strong>{p.crf}</strong>
                  <input
                    aria-label="CRF quality"
                    type="range"
                    min={16}
                    max={42}
                    step={1}
                    value={p.crf}
                    onChange={(e) => refine({ crf: +e.target.value })}
                  />
                </label>
              )}
              <label>
                Speed
                <select
                  aria-label="Speed"
                  value={edit.speed}
                  onChange={(e) => refine({ speed: +e.target.value as Speed })}
                >
                  {speeds.map((s) => (
                    <option key={s} value={String(s)}>
                      {s}× (
                      {s === 1
                        ? 'Normal'
                        : s < 1
                          ? 'Slow-mo'
                          : s === 2
                            ? 'Double'
                            : s === 4
                              ? 'Timelapse'
                              : 'Faster'}
                      )
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Resolution <strong>{p.outputH}p</strong>
                <input
                  aria-label="Resolution"
                  type="range"
                  min={p.floor}
                  max={p.ceiling}
                  step={2}
                  value={p.outputH}
                  onChange={(e) => refine({ height: +e.target.value })}
                />
              </label>
              {!isGif && !qualityMode && (
                <label>
                  Video bitrate <strong>{p.bitrate} kbps</strong>
                  <input
                    aria-label="Video bitrate"
                    type="range"
                    min={32}
                    max={Math.max(
                      32,
                      Math.min(
                        p.limit,
                        Math.max(4000, Math.ceil((p.outputW * p.outputH * p.frameRate * 0.4) / 1000))
                      ),
                      p.bitrate
                    )}
                    value={p.bitrate}
                    onChange={(e) => refine({ rate: +e.target.value })}
                  />
                </label>
              )}
              <label>
                Frame rate
                <select value={edit.fps} onChange={(e) => refine({ fps: +e.target.value })}>
                  <option value="0">Auto</option>
                  {(isGif ? [8, 10, 12, 15, 20, 24] : [15, 24, 30, 48, 60])
                    .concat(edit.fps)
                    .filter((n, i, items) => n > 0 && items.indexOf(n) === i)
                    .sort((a, b) => a - b)
                    .filter((n) => n < source.fps)
                    .map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  <option value={source.fps}>Source</option>
                </select>
              </label>
              <div className="fadeRow">
                <label>
                  Fade in
                  <select
                    aria-label="Fade in"
                    value={edit.fadeIn}
                    onChange={(e) => refine({ fadeIn: +e.target.value })}
                  >
                    {[0, 0.3, 0.5, 1, 2].map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'Off' : `${n}s`}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Fade out
                  <select
                    aria-label="Fade out"
                    value={edit.fadeOut}
                    onChange={(e) => refine({ fadeOut: +e.target.value })}
                  >
                    {[0, 0.3, 0.5, 1, 2].map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'Off' : `${n}s`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {source.audio && !isGif && (
                <>
                  <label>
                    Audio
                    <select
                      value={edit.muted ? -1 : edit.audio}
                      onChange={(e) =>
                        refine({ muted: +e.target.value < 0, audio: Math.max(0, +e.target.value) })
                      }
                    >
                      <option value="0">Auto</option>
                      <option value="-1">Mute</option>
                      {[48, 64, 96, 128, 192].map((n) => (
                        <option key={n} value={n}>
                          {n} kbps
                        </option>
                      ))}
                    </select>
                  </label>
                  {tracks.length <= 1 && (
                    <div className="audioPolish compactPolish">
                      <label>
                        <input
                          type="checkbox"
                          checked={edit.denoise}
                          onChange={(e) => refine({ denoise: e.target.checked })}
                        />
                        Mic noise reduction
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={edit.normalize}
                          onChange={(e) => refine({ normalize: e.target.checked })}
                        />
                        Even out loudness
                      </label>
                    </div>
                  )}
                </>
              )}
              {source.audio && (
                <>
                  <label className="checkToggle">
                    <span>
                      <Subtitles /> Auto captions
                    </span>
                    <input
                      type="checkbox"
                      checked={edit.captions}
                      onChange={(e) => toggleCaptions(e.target.checked)}
                    />
                  </label>
                  {edit.captions && (
                    <button
                      type="button"
                      className="secondary editCaptionsBtn"
                      onClick={() => void openCaptionEditor()}
                    >
                      <Subtitles />
                      {edit.captionCues
                        ? `Edit captions (${edit.captionCues.length})`
                        : 'Edit & style captions'}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          <Workshop
            compact
            job={cropping || mark != null ? 'snip' : (refining ?? (playing ? 'scan' : 'press'))}
          />
          <div className="estimate">
            <div className="row">
              Estimated size{' '}
              <strong>
                <Count value={displayEstimate * unitFactor} format={(n) => mb(n, prefs.useMiB)} />
              </strong>
            </div>
            <small>
              {time(p.duration, true)} kept ·{' '}
              {p.copy
                ? 'Copied without re-encoding'
                : displayEstimate * unitFactor < source.bytes
                  ? Math.round(100 - (displayEstimate * unitFactor * 100) / source.bytes) + '% smaller'
                  : 'May exceed original size'}
              {calibratedEstimate != null ? ' · Updated from preview' : ''}
              {leadValue != null && (
                <span className="headStart" key={leadValue === 1 ? 'ready' : 'working'}>
                  <Zap />
                  {leadValue === 1 ? 'Ready to go' : `Head start ${Math.round(leadValue * 100)}%`}
                </span>
              )}
            </small>
          </div>
          {warning && <small className="warning">{warning}</small>}
          {parts >= 2 && (
            <div className="splitPrompt">
              <span>
                <Layers />
                Too long for {edit.target} {unit}. Split into {parts} parts?
              </span>
              <button className="secondary" onClick={() => renderSplit(parts)}>
                Split into {parts} parts
              </button>
            </div>
          )}
          {output && !showOutput && (
            <button className="lastExport" onClick={() => setShowOutput(true)}>
              <FileVideo />
              <span>
                {savedOk ? 'Saved export' : 'Unsaved export'}
                <small>
                  {splitOutputs ? `${splitOutputs.length} parts` : mb(output.bytes, prefs.useMiB)} ·{' '}
                  {codecs[output.codec].label}
                </small>
              </span>
              <span className="open">Open</span>
            </button>
          )}
          <button
            disabled={!p.valid || p.copy || !source.url}
            title={
              p.copy
                ? 'The original is kept as it is, so there is nothing to compare'
                : !source.url
                  ? 'Available once playback is ready'
                  : undefined
            }
            className="secondary block"
            onClick={() => render(true)}
          >
            <Eye />
            Preview {+Math.min(p.duration, prefs.sampleLength).toFixed(1)}s
          </button>
          <button
            disabled={!p.valid}
            className={'primary block compress ' + (leadValue === 1 ? 'ready' : '')}
            style={{ '--p': leadValue ?? 0 } as CSSProperties}
            onClick={() => render(false)}
          >
            <i aria-hidden />
            <Download />
            {isGif ? 'Export GIF' : 'Compress video'}
          </button>
        </aside>
      </div>
      {preview && (
        <Compare
          source={source}
          result={preview}
          p={p}
          close={() => {
            api.discard(preview.url)
            setPreview(undefined)
          }}
        />
      )}
      {captionPrompt && (
        <Modal title="Download speech model?" close={() => setCaptionPrompt(false)}>
          <p className="note">
            Auto captions run completely locally with Whisper. Choose a one-time download to get started:
          </p>
          <div className="captionModelChoices">
            <button
              type="button"
              className="primary block"
              onClick={async () => {
                setCaptionPrompt(false)
                const res = await downloadCaptionModel('tiny')
                if (res?.ready) refine({ captions: true })
              }}
            >
              Download Whisper Tiny (~75 MB · Fast)
            </button>
            <button
              type="button"
              className="secondary block"
              onClick={async () => {
                setCaptionPrompt(false)
                const res = await downloadCaptionModel('base')
                if (res?.ready) refine({ captions: true })
              }}
            >
              Download Whisper Base (~142 MB · Better accuracy)
            </button>
            <button type="button" className="secondary block" onClick={() => setCaptionPrompt(false)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {captionEditor && (
        <CaptionsModal
          cues={edit.captionCues || []}
          settings={edit.captionSettings}
          duration={p.rawDuration}
          at={at}
          model={captionModel}
          stale={captionsStale}
          cached={!!captionCacheMeta?.cached}
          onRetranscribe={retranscribe}
          onExportSrt={exportSrt}
          onSave={(cues, settings, pendingMeta) => {
            // Compute the matching key for the saved language so explicit Apply keeps manual edits active.
            const vols = p.tracks.map((t) => `${t}:${edit.trackVolumes?.[t] ?? 100}`).join(',')
            const dnTracks = Array.isArray(edit.denoiseTracks)
              ? edit.denoiseTracks.slice().sort().join(',')
              : ''
            const savedKey = JSON.stringify([
              p.spans.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(','),
              tracksKey,
              vols,
              `${+!!edit.denoise}:${dnTracks}`,
              settings.language || 'auto',
              captionModel.active,
            ])
            setCaptionCacheMeta(pendingMeta || { key: savedKey, cached: !!captionCacheMeta?.cached })
            refine({ captionCues: cues, captionSettings: settings, captions: true, cuesAtBaseSpeed: true })
            setCaptionEditor(false)
            setNotice({ id: performance.now(), message: `Applied ${cues.length} caption lines` })
          }}
          close={() => setCaptionEditor(false)}
        />
      )}
      {reviewHighlights && (
        <Modal title="Review highlights" close={() => setReviewHighlights(false)}>
          <p className="note">
            Loudest moments based on your selected audio tracks. Jump in to preview or trim directly around a
            clip.
          </p>
          {!foundHighlights?.length && <p>No standout loud moments were found in this clip.</p>}
          {(foundHighlights || []).map((h, i) => (
            <div key={i} className="candidate">
              <button
                onClick={() => {
                  seek(h.start)
                  freePlayEnd.current = h.end
                  setReviewHighlights(false)
                  void video.current?.play().catch(() => {
                    freePlayEnd.current = null
                  })
                }}
              >
                <Play />
                {time(h.start, true)} – {time(h.end, true)}
                <small className="loudTag">+{Math.max(1, h.db)} dB</small>
              </button>
              <button
                className="secondary"
                onClick={() => {
                  checkpoint()
                  update({ start: h.start, end: h.end, cuts: [] })
                  seek(h.start)
                  setReviewHighlights(false)
                  setNotice({
                    id: performance.now(),
                    message: `Trimmed to ${time(h.start, true)} – ${time(h.end, true)}`,
                    undo: () => history(true),
                  })
                }}
              >
                Trim to this
              </button>
            </div>
          ))}
          <button className="primary block" onClick={() => morph('dialog', () => setReviewHighlights(false))}>
            Done
          </button>
        </Modal>
      )}
      {review && (
        <Modal title="Review downtime" close={() => setReview(false)}>
          <p className="note">
            Quiet audio and still frames can be intentional. Check each spot before cutting. Each cut leaves
            0.2s at each edge.
          </p>
          {!candidates.length && (
            <p>No more pauses found. Silence or a still frame across the entire selection is ignored.</p>
          )}
          {candidates.map(({ start, end, kind }, i) => (
            <div key={i} className="candidate">
              <button
                onClick={() => {
                  seek(start)
                  setReview(false)
                  toggle()
                }}
              >
                <Play />
                {time(start, true)} – {time(end, true)} · {kind === 'freeze' ? 'Still' : 'Silent'}
              </button>
              <button
                className="secondary"
                disabled={edit.cuts.length >= maxCuts}
                onClick={() => addCut(start, end)}
              >
                Cut
              </button>
            </div>
          ))}
          <button className="primary block" onClick={() => morph('dialog', () => setReview(false))}>
            Done
          </button>
        </Modal>
      )}
      {output && showOutput && (
        // Closing only hides the export. It stays available until it's replaced or the video closes.
        <Modal
          title={
            splitOutputs
              ? savedOk
                ? `Saved ${splitOutputs.length} parts`
                : `${splitOutputs.length} parts ready!`
              : savedOk
                ? 'Video saved'
                : 'Ready to share!'
          }
          close={saving ? undefined : () => setShowOutput(false)}
        >
          <div className="finished">
            {watching && !splitOutputs ? (
              output.codec === 'gif' ? (
                <img src={output.url} alt="Exported GIF" className="finishedGif" />
              ) : (
                <video
                  src={watchUrl || output.url}
                  controls
                  autoPlay
                  onError={async () => {
                    if (watchUrl) return
                    const url = await work('Preparing playback', () => api.playable(output.url))
                    if (url) setWatchUrl(url)
                    else setWatching(false)
                  }}
                />
              )
            ) : (
              <Success saved={savedOk} />
            )}
            <h2>
              <CheckCircle2 />{' '}
              {splitOutputs
                ? `${splitOutputs.length} × ≤ ${output.target} ${unit}`
                : qualityMode
                  ? mb(output.bytes, prefs.useMiB)
                  : `${mb(output.bytes, prefs.useMiB)} / ${output.target} ${unit}`}
            </h2>
            <p>
              {splitOutputs
                ? `${splitOutputs.length} parts · ${time(
                    splitOutputs.reduce((sum, r) => sum + r.duration, 0),
                    true
                  )} total`
                : `${output.width} × ${output.height} · ${time(output.duration, true)}`}{' '}
              · {outFormat.label} {output.codec !== 'gif' && output.ext.toUpperCase()} ·{' '}
              {output.copied ? 'Original kept, no re-encoding' : devices[output.device]}
            </p>
            {!splitOutputs && !output.copied && output.bytes < source.bytes * 0.98 && (
              <Shrink from={source.bytes} to={output.bytes} format={(n) => mb(n, prefs.useMiB)} />
            )}
            {!splitOutputs && !!output.elapsed && !output.copied && (
              <small className="pace">
                <Zap />
                {waited < 600 && output.elapsed > waited * 1.5
                  ? 'Finished before you asked'
                  : `Compressed in ${(output.elapsed / 1000).toFixed(1)}s`}
                {output.duration / (output.elapsed / 1000) >= 1.5 &&
                  ` · ${Math.round((output.duration * 1000) / output.elapsed)}× real time`}
              </small>
            )}
            {output.captionsEmpty && <small>No speech detected for captions.</small>}
          </div>
          {splitOutputs ? (
            <div className="splitResults">
              {splitOutputs.map((part) => (
                <div className="partRow" key={part.id || part.name}>
                  <div
                    className="fileCard"
                    draggable
                    role="button"
                    tabIndex={-1}
                    title="Drag this file into Discord, a chat or a folder"
                    onDragStart={(e) => {
                      e.preventDefault()
                      api.drag(part.id)
                    }}
                  >
                    {part.thumb ? <img src={part.thumb} alt="" draggable={false} /> : <FileVideo />}
                    <span>
                      <strong>{part.name}</strong>
                      <small>
                        {mb(part.bytes, prefs.useMiB)} · {time(part.duration, true)}
                      </small>
                    </span>
                    <GripVertical />
                  </div>
                  <button
                    className="secondary icon"
                    title="Copy to clipboard for Discord (Ctrl+V)"
                    onClick={() => void copyFile(part.id)}
                  >
                    {copiedId === part.id ? <Check /> : <Copy />}
                  </button>
                </div>
              ))}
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
                  api.drag()
                }}
              >
                {output.thumb ? <img src={output.thumb} alt="" draggable={false} /> : <FileVideo />}
                <span>
                  <strong>{output.name}</strong>
                  <small>Drag into Discord to share</small>
                </span>
                <GripVertical />
              </div>
              <button className="secondary block" onClick={() => void copyFile()}>
                {copiedId === 'main' ? <Check /> : <Copy />}
                {copiedId === 'main' ? 'Copied! Paste into Discord' : 'Copy to clipboard'}
              </button>
            </>
          )}
          {!watching && !splitOutputs && (
            <button className="secondary block" onClick={() => setWatching(true)}>
              <Play />
              {output.codec === 'gif' ? 'Preview GIF' : 'Watch full export'}
            </button>
          )}
          {saved && <p className="note error">{saved}</p>}
          {savedOk ? (
            <button className="primary block" onClick={() => api.reveal(saved)}>
              <FolderOpen />
              Show in folder
            </button>
          ) : splitOutputs ? (
            <button className="primary block" disabled={saving} onClick={saveAll}>
              <Download />
              {saving ? 'Saving…' : `Save all ${splitOutputs.length} parts`}
            </button>
          ) : (
            <button className="primary block" disabled={saving} onClick={() => save()}>
              <Download />
              {saving ? 'Saving…' : 'Save ' + output.ext.toUpperCase()}
            </button>
          )}
        </Modal>
      )}
      {notice && <Toast notice={notice} done={() => setNotice(undefined)} />}
    </main>
  )
}
