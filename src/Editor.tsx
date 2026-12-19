import { useState, useRef, useEffect, type CSSProperties } from 'react'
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
} from 'lucide-react'
import { clamp, plan, codecs, devices, pickDevice, splitCount } from '../desktop/plan.mjs'
import {
  full,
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
} from './model'
import { Modal, Targets, Toast, type Notice } from './common'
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
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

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
}: Props) {
  const [source, setSource] = useState(original)
  const { settings, setSettings, checkpoint, undo, redo, canUndo, canRedo } = useHistory(initial)
  // Until hardware detection finishes, leave the device out and let the engine choose.
  const device = status?.devices
    ? (pickDevice(prefs.encoder, prefs.codec, status.devices) as Device)
    : undefined
  const edit: Edit = { ...settings, ...prefs, device }
  const update = (change: Partial<Edit>) => setSettings((prev) => ({ ...prev, ...change }))
  const p = plan(source, edit)
  const isGif = prefs.codec === 'gif'
  const format = codecs[prefs.codec]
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
  const [refining, setRefining] = useState(false)
  const refinement = useRef<number>(0)
  const refine = (change: Partial<Edit>) => {
    update(change)
    setRefining(true)
    clearTimeout(refinement.current)
    refinement.current = window.setTimeout(() => setRefining(false), 2200)
  }
  useEffect(() => () => clearTimeout(refinement.current), [])
  const [failed, setFailed] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const aspect = (source.width * source.sar) / source.height
  const { duration } = source
  const tracks = source.audioTracks || []
  const edited = !same({ ...settings, ...prefs, target: 0 }, { ...initial, target: 0 })
  const unsaved = !!output && (!saved || saved.startsWith('Error'))
  useEffect(() => {
    report({ dirty: unsaved ? 'export' : edited ? 'edits' : '', target: edit.target })
  })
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
  }, [p.tracks.join(), source.url, edit.trackVolumes])
  useEffect(() => {
    if (video.current) video.current.playbackRate = edit.speed || 1
  }, [edit.speed, source.url])
  // Fetch audio waveform peaks in the background for the timeline.
  const waveTrack = p.tracks[0] ?? 0
  useEffect(() => {
    setSuggestions(undefined)
    setFoundHighlights(undefined)
    setPeaks([])
  }, [waveTrack])
  useEffect(() => {
    if (!source.audio) {
      setPeaks([])
      return
    }
    let alive = true
    void api
      .waveform(waveTrack, 480)
      .then((data) => {
        if (alive) setPeaks(data || [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [source.url, source.audio, waveTrack])
  function seek(t: number) {
    video.current!.pause()
    video.current!.currentTime = t
    setAt(t)
  }
  function toggle() {
    const v = video.current!
    if (!v.paused) return v.pause()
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
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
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
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        seek(clamp(at + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 / source.fps : 1), 0, duration))
      }
      if (!mod && !e.altKey) {
        const lower = e.key.toLowerCase()
        const min = Math.min(0.25, duration)
        if (lower === 'i') {
          e.preventDefault()
          const next = clamp(at, 0, edit.end - min)
          update({ start: next })
          setNotice({ id: performance.now(), message: `Start set to ${time(next, true)}` })
        } else if (lower === 'o') {
          e.preventDefault()
          const next = clamp(at, edit.start + min, duration)
          update({ end: next })
          setNotice({ id: performance.now(), message: `End set to ${time(next, true)}` })
        } else if (e.key === ',') {
          e.preventDefault()
          seek(clamp(at - 1 / source.fps, 0, duration))
        } else if (e.key === '.') {
          e.preventDefault()
          seek(clamp(at + 1 / source.fps, 0, duration))
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (!playing) return
    let frame: number
    function tick() {
      const v = video.current!,
        t = v.currentTime
      const next = p.spans.find(([, b]) => b > t + 0.001)
      if (!next) {
        v.pause()
        return
      }
      if (t < next[0]) v.currentTime = next[0]
      setAt(v.currentTime)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, settings])
  const calKey = JSON.stringify(edit)
  const calibratedEstimate =
    calibration && calibration.key === calKey
      ? clamp(p.estimate * calibration.factor, 0.01, Math.max(edit.target * 2, p.estimate * 2))
      : undefined
  const currentCaptionKey = JSON.stringify([
    p.spans.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(','),
    p.speed,
    p.tracks.join(','),
    +!!edit.denoise,
    edit.captionSettings?.language || 'auto',
    captionModel.active,
  ])
  const captionsStale =
    !!edit.captionCues && !!captionCacheMeta && captionCacheMeta.key !== currentCaptionKey
  // Only pass edited/cached cues to encode when they match the current timeline settings.
  const activeEdit: Edit =
    edit.captions && edit.captionCues && (!captionCacheMeta || !captionsStale)
      ? edit
      : { ...edit, captionCues: undefined }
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
    update({ captionCues: res.cues })
    setCaptionEditor(true)
  }
  async function retranscribe(nextSettings: CaptionSettings): Promise<CaptionCue[] | undefined> {
    const nextEdit = { ...edit, captionSettings: nextSettings, captionCues: undefined }
    const res = await work('Transcribing speech', () => api.transcribe(nextEdit, true))
    if (!res) return undefined
    const nextKey = JSON.stringify([
      p.spans.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(','),
      p.speed,
      p.tracks.join(','),
      +!!edit.denoise,
      nextSettings.language || 'auto',
      captionModel.active,
    ])
    setCaptionCacheMeta({ key: nextKey, cached: res.cached })
    return res.cues
  }
  async function exportSrt(cues: CaptionCue[]) {
    try {
      const dest = await api.saveSrt(cues)
      if (dest) setNotice({ id: performance.now(), message: 'Saved subtitles as .SRT' })
    } catch (e) {
      setNotice({
        id: performance.now(),
        message: 'Could not save SRT: ' + String(e).split('Error: ').pop(),
      })
    }
  }
  async function render(sample: boolean) {
    video.current?.pause()
    const result = await work(sample ? 'Making your preview' : 'Getting ready', () =>
      api.encode(activeEdit, sample ? at : null)
    )
    if (!result) return
    if (result.captionCues && !edit.captionCues) {
      update({ captionCues: result.captionCues })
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
        const plannedGifBps = (p.estimate * 1e6) / Math.max(0.1, p.duration)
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
      setOutput(result)
      setShowOutput(true)
    }
  }
  async function renderSplit(parts: number) {
    video.current?.pause()
    const results = await work(`Splitting into ${parts} parts`, () => api.encodeSplit(activeEdit, parts))
    if (!results?.length) return
    if (results[0].captionCues && !edit.captionCues) {
      update({ captionCues: results[0].captionCues })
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
      setSaved('Error — ' + String(e).split('Error: ').pop())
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
      setSaved('Error — ' + String(e).split('Error: ').pop())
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
        setTimeout(() => setCopiedId((prev) => (prev === (id || 'main') ? '' : prev)), 2500)
      }
    } catch (e) {
      setNotice({
        id: performance.now(),
        message: 'Could not copy file: ' + String(e).split('Error: ').pop(),
      })
    }
  }
  function cropRatio(r: number) {
    const w = Math.min(1, r / aspect),
      h = Math.min(1, aspect / r)
    update({ crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h }, height: 0 })
  }
  function addCut(a: number, b: number) {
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
      const result = await work('Looking for downtime', () => api.scan(p.tracks[0] ?? 0))
      if (!result) return
      setSuggestions(result)
    }
    setReview(true)
  }
  async function scanHighlights() {
    video.current?.pause()
    if (!foundHighlights) {
      const result = await work('Looking for loud moments', () => api.highlights(p.tracks[0] ?? 0))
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
  const candidates = (suggestions || [])
    .filter((s) => s.start > edit.start + 0.1 || s.end < edit.end - 0.1)
    .map((s) => ({ ...s, start: Math.max(edit.start, s.start) + 0.2, end: Math.min(edit.end, s.end) - 0.2 }))
    .filter((s) => s.end - s.start >= 1 && !edit.cuts.some(([a, b]) => a <= s.start && b >= s.end))
  const customCrop = edit.crop.w !== 1 || edit.crop.h !== 1
  const custom = !!(edit.rate || edit.height || edit.fps || edit.audio || edit.speed !== 1)
  const parts = splitCount(source, edit)
  const displayEstimate = calibratedEstimate ?? p.estimate
  const vstyle: CSSProperties = cropping
    ? {}
    : {
        width: (100 * source.width) / p.w + '%',
        height: (100 * source.height) / p.h + '%',
        top: (-p.y * 100) / p.h + '%',
        left: (-p.x * 100) / p.w + '%',
      }
  const tight = !isGif && p.bitrate < (p.outputH * p.outputW * p.frameRate * 0.034 * p.efficiency) / 1000
  const warning =
    edit.target < 0.1 || edit.target > 100000
      ? 'Enter a target from 0.1 to 100,000 MB.'
      : !p.duration
        ? 'Keep a section of the video to continue.'
        : isGif && p.duration > 15
          ? 'GIFs work best for short loops under 15 seconds.'
          : !p.valid
            ? edit.rate && p.limit >= 32
              ? 'Lower the bitrate or reset to Auto.'
              : 'Shorten the clip or raise the size limit.'
            : tight
              ? 'This may look blocky. Try trimming, speeding up or lowering the resolution.'
              : ''
  const savedOk = !!saved && !saved.startsWith('Error')
  const outFormat = output ? codecs[output.codec] : format
  return (
    <main className="editor">
      <div className="fileRow">
        <button className="icon" title="Close video" onClick={() => leave(edit.target)}>
          <ArrowLeft />
        </button>
        <h2>{source.name}</h2>
        <small>
          {mb(source.bytes)} · {source.width} × {source.height} · {+source.fps.toFixed(2)} fps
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
                src={source.url}
                muted={isGif || edit.muted || !p.tracks.length}
                style={vstyle}
                onClick={toggle}
                onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onError={() => setFailed(true)}
              />
              {cropping && <CropBox crop={edit.crop} update={(crop) => update({ crop, height: 0 })} />}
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
                onClick={() => update({ muted: !edit.muted })}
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
            {...{ source, edit, seek, at, peaks, update, mark, snip }}
            reset={() => resetWith({ start: 0, end: duration, cuts: [] }, 'Trim and cuts reset')}
          />
          <div className="editActions">
            <button
              className="secondary"
              disabled={edit.cuts.length >= 15}
              onClick={() => {
                if (mark == null) {
                  setMark(at)
                  video.current?.pause()
                } else if (Math.abs(mark - at) > 0.05) {
                  addCut(Math.min(mark, at), Math.max(mark, at))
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
                  onClick={() => update({ cuts: edit.cuts.filter((_, j) => j !== i) })}
                >
                  <Undo2 />
                  {time(a, true)} – {time(b, true)}
                </button>
              ))}
            </div>
          )}
        </section>
        <aside className="card">
          <Targets mini value={edit.target} change={(target) => refine({ target, rate: 0 })} />
          <div className="recipe">
            <div className="row">
              <h3>{custom ? 'Custom settings' : 'Suggested settings'}</h3>
              {custom ? (
                <button
                  className="auto"
                  onClick={() => refine({ height: 0, rate: 0, fps: 0, audio: 0, speed: 1 })}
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
                {p.outputW} × {p.outputH}
                <small>Resolution</small>
              </div>
              <div>
                {isGif ? `${+p.frameRate.toFixed(0)} fps` : `${p.bitrate.toLocaleString()} kbps`}
                <small>{isGif ? 'Frame rate' : 'Video bitrate'}</small>
              </div>
            </div>
            <small>
              <Film />
              {isGif ? 'GIF' : format.ext.toUpperCase() + ' · ' + format.label} ·{' '}
              {device ? devices[device] : 'Checking hardware…'}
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
                      </div>
                    )}
                  </div>
                )
              })}
              <div className="audioPolish">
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
              <small>
                {p.tracks.length > 1 && !edit.muted
                  ? `Mixing ${p.tracks.length} tracks. The editor plays track ${p.tracks[0] + 1}; previews and exports include them all.`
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
              <label>
                Format
                <select
                  aria-label="Format"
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
              <small className="formatNote">{format.note}</small>
              <label>
                Speed
                <select
                  aria-label="Speed"
                  value={edit.speed}
                  onChange={(e) => refine({ speed: +e.target.value as 1 | 1.5 | 2 })}
                >
                  <option value="1">1× (Normal)</option>
                  <option value="1.5">1.5× (Faster)</option>
                  <option value="2">2× (Double)</option>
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
              {!isGif && (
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
            job={cropping || mark != null ? 'snip' : refining ? 'shine' : playing ? 'scan' : 'press'}
          />
          <div className="estimate">
            <div className="row">
              Estimated size <strong>{mb(displayEstimate * 1e6)}</strong>
            </div>
            <small>
              {time(p.duration, true)} kept ·{' '}
              {displayEstimate * 1e6 < source.bytes
                ? Math.round(100 - (displayEstimate * 1e8) / source.bytes) + '% smaller'
                : 'May exceed original size'}
              {calibratedEstimate != null ? ' · Updated from preview' : ''}
            </small>
          </div>
          {warning && <small className="warning">{warning}</small>}
          {parts >= 2 && (
            <div className="splitPrompt">
              <span>
                <Layers />
                Too long for {edit.target} MB. Split into {parts} parts?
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
                  {splitOutputs ? `${splitOutputs.length} parts` : mb(output.bytes)} ·{' '}
                  {codecs[output.codec].label}
                </small>
              </span>
              <span className="open">Open</span>
            </button>
          )}
          <button disabled={!p.valid} className="secondary block" onClick={() => render(true)}>
            <Eye />
            Preview {+Math.min(p.duration, prefs.sampleLength).toFixed(1)}s
          </button>
          <button disabled={!p.valid} className="primary block" onClick={() => render(false)}>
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
          duration={p.duration}
          at={at}
          model={captionModel}
          stale={captionsStale}
          cached={!!captionCacheMeta?.cached}
          onRetranscribe={retranscribe}
          onExportSrt={exportSrt}
          onSave={(cues, settings) => {
            refine({ captionCues: cues, captionSettings: settings, captions: true })
            setCaptionEditor(false)
            setNotice({ id: performance.now(), message: `Applied ${cues.length} caption lines` })
          }}
          close={() => setCaptionEditor(false)}
        />
      )}
      {reviewHighlights && (
        <Modal title="Review highlights" close={() => setReviewHighlights(false)}>
          <p className="note">
            Loudest moments based on your audio track. Jump in to preview or trim directly around a clip.
          </p>
          {!foundHighlights?.length && <p>No standout loud moments were found in this clip.</p>}
          {(foundHighlights || []).map((h, i) => (
            <div key={i} className="candidate">
              <button
                onClick={() => {
                  seek(h.start)
                  setReviewHighlights(false)
                  toggle()
                }}
              >
                <Play />
                {time(h.start, true)} – {time(h.end, true)}
                <small className="loudTag">+{Math.max(1, h.db)} dB</small>
              </button>
              <button
                className="secondary"
                onClick={() => {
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
          <button className="primary block" onClick={() => setReviewHighlights(false)}>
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
                disabled={edit.cuts.length >= 15}
                onClick={() => addCut(start, end)}
              >
                Cut
              </button>
            </div>
          ))}
          <button className="primary block" onClick={() => setReview(false)}>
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
              <Success />
            )}
            <h2>
              <CheckCircle2 />{' '}
              {splitOutputs
                ? `${splitOutputs.length} × ≤ ${output.target} MB`
                : `${mb(output.bytes)} / ${output.target} MB`}
            </h2>
            <p>
              {splitOutputs
                ? `${splitOutputs.length} parts · ${time(
                    splitOutputs.reduce((sum, r) => sum + r.duration, 0),
                    true
                  )} total`
                : `${output.width} × ${output.height} · ${time(output.duration, true)}`}{' '}
              · {outFormat.label} {output.codec !== 'gif' && output.ext.toUpperCase()} ·{' '}
              {devices[output.device]}
            </p>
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
                        {mb(part.bytes)} · {time(part.duration, true)}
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
