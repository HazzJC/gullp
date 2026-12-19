export const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const even = (n) => Math.max(2, Math.floor(n / 2) * 2)
export const lengthOf = (spans) => spans.reduce((sum, [a, b]) => sum + b - a, 0)

// Encoders by device. Efficiency scales the bits each codec needs for similar quality.
export const codecs = {
  h264: {
    label: 'H.264',
    ext: 'mp4',
    audio: 'aac',
    efficiency: 1,
    note: 'Plays everywhere Discord does, including older phones.',
    cpu: 'libx264',
    nvidia: 'h264_nvenc',
    amd: 'h264_amf',
    intel: 'h264_qsv',
    apple: 'h264_videotoolbox',
    windows: 'h264_mf',
  },
  hevc: {
    label: 'HEVC',
    ext: 'mp4',
    audio: 'aac',
    efficiency: 0.72,
    note: 'Smaller files. Browsers and PCs without HEVC support may show a download instead of a player.',
    cpu: 'libx265',
    nvidia: 'hevc_nvenc',
    amd: 'hevc_amf',
    intel: 'hevc_qsv',
    apple: 'hevc_videotoolbox',
    windows: 'hevc_mf',
  },
  av1: {
    label: 'AV1',
    ext: 'mp4',
    audio: 'aac',
    efficiency: 0.62,
    note: 'Smallest files. Older phones and PCs may not play it.',
    cpu: 'libsvtav1',
    nvidia: 'av1_nvenc',
    amd: 'av1_amf',
    intel: 'av1_qsv',
  },
  vp9: {
    label: 'VP9',
    ext: 'webm',
    audio: 'libopus',
    efficiency: 0.78,
    note: 'Smaller WebM files for browsers and desktop apps. Older Apple devices may not play it.',
    cpu: 'libvpx-vp9',
    intel: 'vp9_qsv',
  },
  gif: {
    label: 'GIF',
    ext: 'gif',
    audio: null,
    efficiency: 1,
    note: 'Looping animated image with no sound. Best for short clips under 15 seconds.',
    cpu: 'gif',
  },
}
export const devices = {
  nvidia: 'NVIDIA GPU',
  amd: 'AMD GPU',
  intel: 'Intel graphics',
  apple: 'Apple media engine',
  windows: 'Windows video encoder',
  cpu: 'CPU',
}
// Auto prefers a dedicated GPU, then integrated graphics. The generic Windows encoder is opt-in.
export function pickDevice(choice, codec, available) {
  if (codec === 'gif') return 'cpu'
  const has = (device) => !!available?.[device]?.includes(codec)
  if (choice && choice !== 'auto') return has(choice) ? choice : 'cpu'
  return ['nvidia', 'amd', 'intel', 'apple'].find(has) || 'cpu'
}

// Work in original source time so trimming never moves an accepted cut.
export function kept(start, end, cuts) {
  const spans = []
  let cursor = start
  for (const [a, b] of [...cuts].sort((x, y) => x[0] - y[0])) {
    if (a - cursor >= 0.05 && cursor < end) spans.push([cursor, Math.min(a, end)])
    cursor = Math.max(cursor, b)
  }
  if (end - cursor >= 0.05) spans.push([cursor, end])
  return spans
}

export function excerpt(spans, position, seconds) {
  let skip = spans.reduce((sum, [a, b]) => sum + clamp(position - a, 0, b - a), 0)
  skip = Math.min(skip, Math.max(0, lengthOf(spans) - seconds))
  const out = []
  for (let [a, b] of spans) {
    if (skip >= b - a) {
      skip -= b - a
      continue
    }
    a += skip
    skip = 0
    const take = Math.min(seconds, b - a)
    if (take > 0.001) out.push([a, a + take])
    seconds -= take
    if (seconds <= 0.001) break
  }
  return out
}

// Slice kept source spans into `total` roughly equal-duration parts.
export function sliceSpans(spans, index, total) {
  const totalLen = lengthOf(spans)
  if (total <= 1 || totalLen <= 0) return spans
  const partLen = totalLen / total
  const from = partLen * index
  const to = index === total - 1 ? totalLen : partLen * (index + 1)
  const out = []
  let cursor = 0
  for (const [a, b] of spans) {
    const len = b - a
    const segStart = Math.max(cursor, from)
    const segEnd = Math.min(cursor + len, to)
    if (segEnd - segStart >= 0.05) out.push([a + (segStart - cursor), a + (segEnd - cursor)])
    cursor += len
  }
  return out
}

export function plan(source, edit, spans = kept(edit.start, edit.end, edit.cuts)) {
  const { crop, target, muted, rate, height, fps, audio } = edit
  const isGif = edit.codec === 'gif'
  const speed = edit.speed === 1.5 || edit.speed === 2 ? edit.speed : 1
  const available = source.audioTracks?.length ?? +!!source.audio
  const tracks = [...new Set(edit.tracks || [0])].filter(
    (t) => Number.isInteger(t) && t >= 0 && t < available
  )
  const hardware = !isGif && !!edit.device && edit.device !== 'cpu'
  // Single-pass hardware encoders are less efficient and less exact, so keep a wider margin.
  const efficiency = (codecs[edit.codec]?.efficiency || 1) * (hardware ? 1.12 : 1)
  const rawDuration = lengthOf(spans)
  const duration = rawDuration / speed
  const x = Math.floor((source.width * crop.x) / 2) * 2
  const y = Math.floor((source.height * crop.y) / 2) * 2
  const w = even(Math.min(source.width - x, source.width * crop.w))
  const h = even(Math.min(source.height - y, source.height * crop.h))
  const aspect = (w * source.sar) / h
  const frameRate = isGif ? Math.min(source.fps, fps || 12) : Math.min(source.fps, fps || 30)
  // Decimal MB. Leave space for MP4 tables, rate control and AAC padding.
  const margin = isGif ? 0.92 : hardware ? 0.93 : 0.958
  const budget = Math.floor(
    (target * 8000 * margin - (isGif ? 20 : 80)) / Math.max(0.01, duration) - (isGif ? 0 : 3)
  )
  const sound =
    isGif || !source.audio || muted || !tracks.length
      ? 0
      : audio || (budget < 250 ? 48 : budget < 650 ? 64 : budget < 1500 ? 96 : 128)
  const limit = budget - sound
  const ceiling = even(Math.min(h, isGif ? 720 : 4096, (isGif ? 720 : 4096) / aspect))
  const floor = Math.min(ceiling, even(Math.max(90, 64 / aspect)))
  const sourceRate = Math.floor(((source.bytes * 0.008) / source.duration) * 0.92) - sound
  const bitrate = isGif
    ? Math.max(32, limit)
    : rate ||
      Math.max(32, Math.min(limit, sourceRate, Math.ceil((w * h * frameRate * 0.21 * efficiency) / 1000)))
  const ideal = isGif
    ? Math.sqrt((Math.max(64, limit) * 1000) / (frameRate * aspect * 0.85))
    : Math.sqrt((bitrate * 1000) / (frameRate * aspect * 0.075 * efficiency))
  const steps = isGif
    ? [floor, 144, 180, 240, 270, 320, 360, 420, 480, 540, 720, ceiling]
    : [floor, 144, 180, 240, 270, 360, 480, 540, 720, 900, 1080, 1440, 2160, 2880, 3840, ceiling]
  const suggested = Math.max(floor, ...steps.filter((v) => v <= ceiling && v <= ideal * (isGif ? 1.0 : 1.08)))
  const outputH = even(clamp(height || suggested, floor, ceiling))
  const outputW = even(outputH * aspect + 1)
  const estimate = isGif
    ? Math.min(target * 0.92, (outputW * outputH * frameRate * duration * 0.85) / 8000000 + 0.02)
    : ((bitrate + sound + 3) * duration + 80) / 8000
  return {
    spans,
    rawDuration,
    duration,
    speed,
    tracks,
    efficiency,
    x,
    y,
    w,
    h,
    frameRate,
    sound,
    bitrate,
    limit,
    floor,
    ceiling,
    outputW,
    outputH,
    estimate,
    valid:
      duration >= Math.min(0.25, source.duration / speed) &&
      target >= 0.1 &&
      target <= 100000 &&
      (isGif ? limit >= 32 : bitrate <= limit),
  }
}

export function splitCount(source, edit) {
  if (edit.codec === 'gif' || edit.target < 0.1 || edit.target > 100000) return 0
  const p = plan(source, edit)
  const isTight = (pl) => pl.bitrate < (pl.outputH * pl.outputW * pl.frameRate * 0.034 * pl.efficiency) / 1000
  const crushed = !edit.height && p.ceiling >= 360 && p.outputH < 360 && p.duration >= 15
  if (p.duration < 10 || (p.valid && !crushed && !(p.duration >= 15 && isTight(p)))) return 0
  let feasible = 0
  for (let parts = 2; parts <= 12; parts++) {
    const part = plan(source, edit, [[0, p.rawDuration / parts]])
    if (part.duration < 0.5) break
    if (!part.valid) continue
    if (!p.valid && !feasible) feasible = parts
    if (!isTight(part) && (!crushed || part.outputH >= 360)) return parts
  }
  return feasible
}
