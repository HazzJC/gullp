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
  hdr: boolean
  url: string
}
export type Crop = { x: number; y: number; w: number; h: number }
export type Codec = 'h264' | 'hevc' | 'av1' | 'vp9' | 'gif'
export type Device = 'nvidia' | 'amd' | 'intel' | 'apple' | 'windows' | 'cpu'
export type Prefs = {
  slow: boolean
  sampleLength: number
  codec: Codec
  encoder: 'auto' | Device
  notify: boolean
}
export type CaptionModelId = 'tiny' | 'base'
export type CaptionSize = 'small' | 'medium' | 'large'
export type CaptionPosition = 'bottom' | 'center' | 'top'
export type CaptionPreset = 'classic' | 'bold' | 'box'
export type CaptionCue = { id: number; start: number; end: number; text: string }
export type CaptionSettings = {
  language: string
  size: CaptionSize
  position: CaptionPosition
  preset: CaptionPreset
}
export type CaptionModelInfo = { id: CaptionModelId; ready: boolean; bytes: number; size: number }
export type Edit = Prefs & {
  start: number
  end: number
  cuts: Span[]
  crop: Crop
  target: number
  rate: number
  height: number
  fps: number
  audio: number
  muted: boolean
  tracks: number[]
  trackVolumes: Record<number, number>
  denoise: boolean
  normalize: boolean
  speed: 1 | 1.5 | 2
  captions: boolean
  captionSettings: CaptionSettings
  captionCues?: CaptionCue[]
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
  bytes: number
  size: number
  models: Record<CaptionModelId, CaptionModelInfo>
}
export type QualityScore = { score: number; metric: 'VMAF' | 'SSIM' }
export type Result = {
  width: number
  height: number
  target: number
  id?: string
  url: string
  bytes: number
  duration: number
  rate: number
  spans: Span[]
  codec: Codec
  device: Device
  fallback: boolean
  name: string
  ext: string
  thumb?: string
  quality?: QualityScore
  captionsEmpty?: boolean
  captionCues?: CaptionCue[]
  captionKey?: string
  part?: { index: number; total: number }
}
export type Work = <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>
export const full = { x: 0, y: 0, w: 1, h: 1 }
export const defaultPrefs: Prefs = {
  slow: false,
  sampleLength: 5,
  codec: 'h264',
  encoder: 'auto',
  notify: true,
}
export const init = (duration: number, target: number, prefs: Prefs): Edit => ({
  start: 0,
  end: duration,
  crop: full,
  cuts: [],
  target,
  rate: 0,
  height: 0,
  fps: 0,
  audio: 0,
  muted: false,
  tracks: [0],
  trackVolumes: {},
  denoise: false,
  normalize: false,
  speed: 1,
  captions: false,
  captionSettings: {
    language: 'auto',
    size: 'medium',
    position: 'bottom',
    preset: 'classic',
  },
  ...prefs,
})
export const mb = (n: number) => (n < 1e6 ? Math.round(n / 1000) + ' KB' : +(n / 1e6).toFixed(2) + ' MB')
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
      onOpenFile: (fn: (file: string) => void) => () => void
      reset: () => Promise<void>
      cancel: () => Promise<void>
      proxy: () => Promise<string>
      playable: (url: string) => Promise<string>
      scan: (track: number) => Promise<Suggestion[]>
      highlights: (track: number) => Promise<Highlight[]>
      waveform: (track: number, bins?: number) => Promise<number[]>
      encode: (edit: Edit, at: number | null) => Promise<Result>
      encodeSplit: (edit: Edit, parts: number) => Promise<Result[]>
      save: (id?: string) => Promise<string | undefined>
      saveAll: () => Promise<string | undefined>
      copy: (id?: string) => Promise<boolean>
      reveal: (file?: string) => void
      drag: (id?: string) => void
      discard: (url: string) => void
      inbox: () => Promise<InboxClip[]>
      contextMenu: () => Promise<{ supported: boolean; enabled: boolean }>
      setContextMenu: (enabled: boolean) => Promise<{ supported: boolean; enabled: boolean }>
      captionStatus: () => Promise<ModelStatus>
      downloadCaptions: (modelId?: CaptionModelId) => Promise<ModelStatus>
      removeCaptions: (modelId?: CaptionModelId) => Promise<ModelStatus>
      setCaptionModel: (modelId: CaptionModelId) => Promise<ModelStatus>
      transcribe: (
        edit: Edit,
        force?: boolean
      ) => Promise<{ cues: CaptionCue[]; cached: boolean; key: string; model: CaptionModelId }>
      saveSrt: (cues: CaptionCue[]) => Promise<string | undefined>
      getConfig: () => Promise<{
        dark?: boolean
        lastTarget?: number
        lastSaveDir?: string
        captionModel?: CaptionModelId
      }>
      setConfig: (patch: {
        dark?: boolean
        lastTarget?: number
        lastSaveDir?: string
        captionModel?: CaptionModelId
      }) => Promise<void>
    }
  }
}
