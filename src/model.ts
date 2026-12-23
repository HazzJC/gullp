export type Span = [number, number]
export type Track = { title: string; language: string; channels: number; codec: string }
export type Source = {
  name: string
  bytes: number
  duration: number
  width: number
  height: number
  sar: number
  codec: string
  fps: number
  audio: boolean
  audioTracks: Track[]
  proxy: boolean
  proxyExt?: 'mp4' | 'webm'
  hdr: boolean
  url: string
  // Identifies this load. The playback copy is made in the background while `preparing` is true.
  id?: string
  preparing?: boolean
}
export type Crop = { x: number; y: number; w: number; h: number }
export type Codec = 'h264' | 'hevc' | 'av1' | 'vp9' | 'gif'
export type Device = 'nvidia' | 'amd' | 'intel' | 'apple' | 'windows' | 'cpu'
export type Speed = 0.5 | 1 | 1.25 | 1.5 | 2 | 4
export type EncodeMode = 'size' | 'quality'
export type Prefs = {
  slow: boolean
  sampleLength: number
  codec: Codec
  encoder: 'auto' | Device
  notify: boolean
  useMiB: boolean
  whisperGpu: boolean
  keepOriginal: boolean
  batchMixTracks: boolean
  headStart: boolean
  animations: boolean
}
export type CaptionModelId = 'parakeet' | 'base' | 'tiny'
export type CaptionSize = 'small' | 'medium' | 'large'
export type CaptionPosition = 'bottom' | 'center' | 'top'
export type CaptionPreset = 'classic' | 'bold' | 'box'
// Times are in the source video, so they stay right when the clip is trimmed, cut or sped up.
export type CaptionCue = { id: number; start: number; end: number; text: string; speaker?: number }
export type CaptionSpeaker = { id: number; name: string; color: string }
export type CaptionTrack = {
  cues: CaptionCue[]
  speakers: CaptionSpeaker[]
  // The parts of the source that have been listened to, and the settings used to do it.
  ranges: Span[]
  key: string
  // Edited lines are kept whatever else changes, until the user asks to start again.
  edited: boolean
}
export type CaptionSettings = {
  language: string
  size: CaptionSize
  position: CaptionPosition
  preset: CaptionPreset
  speakerColors: boolean
  speakerNames: boolean
}
// `size` is what's left to download, or what's on disk once it's ready.
export type CaptionModelInfo = { supported: boolean; ready: boolean; size: number }
export type Edit = Prefs & {
  start: number
  end: number
  cuts: Span[]
  crop: Crop
  target: number
  mode: EncodeMode
  crf: number
  rate: number
  height: number
  fps: number
  audio: number
  muted: boolean
  tracks: number[]
  trackVolumes: Record<number, number>
  denoise: boolean
  denoiseTracks: number[]
  normalize: boolean
  fadeIn: number
  fadeOut: number
  speed: Speed
  captions: boolean
  captionSettings: CaptionSettings
  captionTrack?: CaptionTrack
  device?: Device
}
export type Status = {
  ready: boolean
  source?: 'bundled' | 'system'
  version?: string
  platform: string
  devices?: Partial<Record<Device, Codec[]>>
}
export type Suggestion = { start: number; end: number; kind: 'freeze' | 'silence' }
export type Highlight = { start: number; end: number; peak: number; db: number }
export type InboxClip = { path: string; name: string; bytes: number; mtime: number; folder: string }
export type ModelStatus = {
  ready: boolean
  active: CaptionModelId
  models: Record<CaptionModelId, CaptionModelInfo>
  speakers: CaptionModelInfo
}
export type QualityScore = { score: number; metric: 'VMAF' | 'SSIM' }
export type Result = {
  width: number
  height: number
  target: number
  id?: string
  url: string
  beforeUrl?: string
  beforeWidth?: number
  beforeHeight?: number
  frameRate?: number
  speed?: Speed
  crop?: { x: number; y: number; w: number; h: number }
  bytes: number
  duration: number
  rate: number
  spans: Span[]
  codec: Codec
  device: Device
  fallback: boolean
  copied?: boolean
  // Milliseconds spent making the export, including any head start.
  elapsed?: number
  name: string
  ext: string
  thumb?: string
  quality?: QualityScore
  captionsEmpty?: boolean
  captionTrack?: CaptionTrack
  part?: { index: number; total: number }
}
export type BatchResult = {
  id?: string
  url?: string
  name: string
  sourceName: string
  sourceBytes?: number
  ext: string
  bytes?: number
  duration?: number
  width?: number
  height?: number
  codec?: Codec
  device?: Device
  copied?: boolean
  thumb?: string
  error?: string
}
export type Playback = { id: string; progress: number; url?: string; error?: string }
export type Work = <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>
export const full = { x: 0, y: 0, w: 1, h: 1 }
export const defaultPrefs: Prefs = {
  slow: false,
  sampleLength: 5,
  codec: 'h264',
  encoder: 'auto',
  notify: true,
  useMiB: false,
  whisperGpu: false,
  keepOriginal: true,
  batchMixTracks: false,
  headStart: true,
  animations: true,
}
export const init = (duration: number, target: number, prefs: Prefs): Edit => ({
  start: 0,
  end: duration,
  crop: full,
  cuts: [],
  target,
  mode: 'size',
  crf: 23,
  rate: 0,
  height: 0,
  fps: 0,
  audio: 0,
  muted: false,
  tracks: [0],
  trackVolumes: {},
  denoise: false,
  denoiseTracks: [],
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  speed: 1,
  captions: false,
  captionSettings: {
    language: 'auto',
    size: 'medium',
    position: 'bottom',
    preset: 'classic',
    speakerColors: true,
    speakerNames: false,
  },
  ...prefs,
})
export const formatError = (e: unknown, fallback = 'Please try again.'): string => {
  const raw = e instanceof Error ? e.message : String(e ?? '')
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim()
  return cleaned || fallback
}
export const mb = (n: number, useMiB = false) => {
  const unit = useMiB ? 1048576 : 1e6
  const small = useMiB ? 1024 : 1000
  const label = useMiB ? 'MiB' : 'MB'
  const smallLabel = useMiB ? 'KiB' : 'KB'
  return n < unit ? Math.round(n / small) + ' ' + smallLabel : +(n / unit).toFixed(2) + ' ' + label
}
// Whole megabytes, with a space that keeps the number and unit on one line.
export const roughMb = (n: number) => Math.round(n / 1e6) + '\u00a0MB'
export const time = (n: number, precise = false) => {
  const ticks = Math.round(n * (precise ? 10 : 1))
  const s = precise ? Math.floor(ticks / 10) : ticks
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + (precise ? '.' + (ticks % 10) : '')
}
export const ago = (mtime: number) => {
  const sec = Math.max(0, Math.floor((Date.now() - mtime) / 1000))
  if (sec < 60) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`
  const day = Math.floor(hr / 24)
  return `${day} day${day === 1 ? '' : 's'} ago`
}
export const trackName = (t: Track, i: number) =>
  [
    t.title || 'Track ' + (i + 1),
    t.language.toUpperCase(),
    t.channels === 1 ? 'Mono' : t.channels === 2 ? 'Stereo' : t.channels ? t.channels + ' ch' : '',
  ]
    .filter(Boolean)
    .join(' · ')
export type ConfigData = {
  dark?: boolean
  lastTarget?: number
  lastSaveDir?: string
  captionModel?: CaptionModelId
  inboxDirs?: string[]
  dismissedClip?: number
}
declare global {
  interface Window {
    gull: {
      platform: string
      filePath: (f: File) => string
      status: (refresh?: boolean) => Promise<Status>
      devices: () => Promise<Partial<Record<Device, Codec[]>>>
      choose: () => Promise<string | undefined>
      load: (path?: string) => Promise<Source>
      progress: (fn: (label: string, value: number, detail?: string) => void) => () => void
      onInbox: (fn: (clips: InboxClip[]) => void) => () => void
      onPlayback: (
        fn: (id: string, state: 'progress' | 'ready' | 'error', value: number | string) => void
      ) => () => void
      onDevices: (fn: (found: Partial<Record<Device, Codec[]>>) => void) => () => void
      onHeadStart: (fn: (token: string, value?: number) => void) => () => void
      headStart: (edit: Edit | null, token?: string) => Promise<unknown>
      onOpenFile: (fn: (file: string) => void) => () => void
      reset: () => Promise<void>
      cancel: () => Promise<void>
      proxy: () => Promise<string>
      playable: (url: string) => Promise<string>
      scan: (trackOrTracks: number | number[]) => Promise<Suggestion[]>
      highlights: (trackOrTracks: number | number[]) => Promise<Highlight[]>
      waveform: (trackOrTracks: number | number[], bins?: number) => Promise<number[]>
      encode: (edit: Edit, at: number | null) => Promise<Result>
      encodeSplit: (edit: Edit, parts: number) => Promise<Result[]>
      batchEncode: (files: string[], options: Partial<Edit>) => Promise<BatchResult[]>
      save: (id?: string) => Promise<string | undefined>
      saveAll: () => Promise<string | undefined>
      copy: (id?: string) => Promise<boolean>
      reveal: (file?: string) => void
      drag: (id?: string) => void
      discard: (url: string) => void
      inbox: () => Promise<InboxClip[]>
      pickInboxDir: () => Promise<string[]>
      removeInboxDir: (dir: string) => Promise<string[]>
      contextMenu: () => Promise<{ supported: boolean; enabled: boolean }>
      setContextMenu: (enabled: boolean) => Promise<{ supported: boolean; enabled: boolean }>
      captionStatus: () => Promise<ModelStatus>
      downloadCaptions: (id: CaptionModelId | 'speakers') => Promise<ModelStatus>
      removeCaptions: (id: CaptionModelId | 'speakers') => Promise<ModelStatus>
      setCaptionModel: (modelId: CaptionModelId) => Promise<ModelStatus>
      transcribe: (edit: Edit, force?: boolean) => Promise<{ track: CaptionTrack; cached: boolean }>
      saveSrt: (edit: Edit) => Promise<string | undefined>
      getConfig: () => Promise<ConfigData>
      setConfig: (patch: ConfigData) => Promise<void>
    }
  }
}
// Shortcut labels. The key handlers accept both.
export const modKey = globalThis.window?.gull?.platform === 'darwin' ? '⌘' : 'Ctrl+'
