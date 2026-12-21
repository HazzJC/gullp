export const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const even = (n) => Math.max(2, Math.floor(n / 2) * 2)
export const lengthOf = (spans) => spans.reduce((sum, [a, b]) => sum + b - a, 0)
// Close sections share one decoder, so many cuts no longer means many simultaneous inputs.
export const maxCuts = 50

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
export const autoDevices = ['nvidia', 'amd', 'intel', 'apple']
export function pickDevice(choice, codec, available) {
  if (codec === 'gif') return 'cpu'
  const has = (device) => !!available?.[device]?.includes(codec)
  if (choice && choice !== 'auto') return has(choice) ? choice : 'cpu'
  return autoDevices.find(has) || 'cpu'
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

export const speeds = [0.5, 1, 1.25, 1.5, 2, 4]
const sourceEfficiency = {
  h264: 1,
  hevc: 0.72,
  h265: 0.72,
  av1: 0.62,
  vp9: 0.78,
  vp8: 1.2,
  mpeg4: 1.35,
  mpeg2video: 1.5,
  wmv3: 1.25,
  msmpeg4v3: 1.35,
  prores: 6,
  dnxhd: 6,
  mjpeg: 4,
}
export const defaultCrf = {
  h264: 23,
  hevc: 26,
  av1: 30,
  vp9: 32,
}
export const unitBytes = (useMiB) => (useMiB ? 1048576 : 1000000)

function normalizeCrop(crop) {
  const x = Number.isFinite(crop?.x) ? clamp(crop.x, 0, 0.98) : 0
  const y = Number.isFinite(crop?.y) ? clamp(crop.y, 0, 0.98) : 0
  const w = Number.isFinite(crop?.w) ? clamp(crop.w, 0.02, 1 - x) : 1 - x
  const h = Number.isFinite(crop?.h) ? clamp(crop.h, 0.02, 1 - y) : 1 - y
  return { x, y, w, h }
}

// Audio each container can carry untouched, limited to what Discord's players handle.
const copyAudio = { mp4: ['aac', 'mp3'], webm: ['opus', 'vorbis'] }
const unity = (pct) => pct == null || Math.abs(Number(pct) - 100) < 0.5

// A clip that already fits can keep its original streams when nothing changes the picture or
// sound. Cuts need re-encoding, but one trimmed range can be copied from the nearest keyframe.
function keepsOriginal(source, edit, crop, spans, tracks, sound, speed, bytesPerUnit) {
  const info = codecs[edit.codec]
  if (!edit.keepOriginal || !info || edit.codec === 'gif' || edit.mode === 'quality') return false
  if (!source.videoCopy || source.codec !== edit.codec || spans.length !== 1 || speed !== 1) return false
  if (crop.x || crop.y || crop.w < 1 || crop.h < 1) return false
  if (edit.rate || edit.height || edit.fps || edit.audio || edit.captions) return false
  if (edit.fadeIn > 0 || edit.fadeOut > 0) return false
  const [a, b] = spans[0]
  const trimmed = a > 0.05 || b < source.duration - 0.05
  // WebM has no edit lists, so a copied trim would start on the keyframe instead of the chosen frame.
  if (trimmed && info.ext !== 'mp4') return false
  if (sound) {
    const track = tracks[0]
    if (tracks.length !== 1 || edit.denoise || edit.normalize || edit.denoiseTracks?.length) return false
    if (!unity(edit.trackVolumes?.[track])) return false
    if (!copyAudio[info.ext].includes(source.audioTracks?.[track]?.codec)) return false
  }
  // Bitrate varies through a clip and a copied trim starts on an earlier keyframe, so keep a margin.
  const share = (source.bytes * (b - a)) / source.duration
  return share <= edit.target * bytesPerUnit * (trimmed ? 0.85 : 0.97)
}

export function plan(source, edit, spans = kept(edit.start, edit.end, edit.cuts)) {
  const { target, muted, rate, height, fps, audio } = edit
  const crop = normalizeCrop(edit.crop)
  const isGif = edit.codec === 'gif'
  const qualityMode = !isGif && edit.mode === 'quality'
  const crf = Number.isFinite(edit.crf) ? clamp(Math.round(edit.crf), 14, 48) : defaultCrf[edit.codec] || 23
  const speed = speeds.includes(edit.speed) ? edit.speed : 1
  const available = source.audioTracks?.length ?? +!!source.audio
  const tracks = [...new Set(edit.tracks || [0])].filter(
    (t) => Number.isInteger(t) && t >= 0 && t < available
  )
  const maxChannels = tracks.length
    ? Math.max(1, ...tracks.map((t) => source.audioTracks?.[t]?.channels || 2))
    : 0
  const hardware = !isGif && !!edit.device && edit.device !== 'cpu'
  // Single-pass hardware encoders are less efficient and less exact, so keep a wider margin.
  const codecEff = codecs[edit.codec]?.efficiency || 1
  const efficiency = codecEff * (hardware ? 1.12 : 1)
  const srcEff = sourceEfficiency[source.codec] || 1
  const rawDuration = lengthOf(spans)
  const duration = rawDuration / speed
  const x = Math.floor((source.width * crop.x) / 2) * 2
  const y = Math.floor((source.height * crop.y) / 2) * 2
  const w = even(Math.min(source.width - x, source.width * crop.w))
  const h = even(Math.min(source.height - y, source.height * crop.h))
  const aspect = (w * (source.sar || 1)) / h
  const opus = codecs[edit.codec]?.audio === 'libopus'
  // Decimal MB (1,000,000 B) by default, or binary MiB (1,048,576 B) if opted in.
  const bytesPerUnit = unitBytes(!!edit.useMiB)
  const kbitsPerUnit = bytesPerUnit * 0.008
  const margin = isGif ? 0.92 : hardware ? 0.93 : 0.958
  const budget = Math.floor(
    (target * kbitsPerUnit * margin - (isGif ? 20 : 80)) / Math.max(0.01, duration) - (isGif ? 0 : 3)
  )
  // Opus sounds as good as AAC at a lower bitrate, which leaves more of the budget for the picture.
  const autoSound = opus
    ? qualityMode ? 96 : budget < 250 ? 32 : budget < 650 ? 48 : budget < 1500 ? 64 : 96
    : qualityMode ? 128 : budget < 250 ? 48 : budget < 650 ? 64 : budget < 1500 ? 96 : 128
  const sound = isGif || !source.audio || muted || !tracks.length ? 0 : audio || autoSound
  const limit = budget - sound
  const ceiling = even(Math.min(h, isGif ? 720 : 4096, (isGif ? 720 : 4096) / aspect))
  const floor = Math.min(ceiling, even(Math.max(90, 64 / aspect)))
  const totalSourceRate = Math.floor((source.bytes * 0.008) / Math.max(0.01, source.duration))
  const estSourceAudio = source.audio
    ? Math.min(192 * Math.max(1, available), Math.floor(totalSourceRate * 0.25))
    : 0
  const sourceVideoRate = Math.max(32, Math.floor(totalSourceRate * 0.92) - estSourceAudio)
  const sourceRate = Math.max(
    32,
    Math.floor(sourceVideoRate * (efficiency / srcEff) * (speed > 1 ? 1.25 : 1) * (source.codec && source.codec !== edit.codec ? 1.25 : 1))
  )
  const crfFactor = Math.pow(2, (23 - crf) / 6)
  const steps = isGif
    ? [floor, 144, 180, 240, 270, 320, 360, 420, 480, 540, 720, ceiling]
    : [floor, 144, 180, 240, 270, 360, 480, 540, 720, 900, 1080, 1440, 2160, 2880, 3840, ceiling]
  // Bitrate and resolution for one frame rate. Auto compares 30 and 60 fps with this.
  const picture = (frameRate) => {
    const crfRate = Math.max(64, Math.ceil((w * h * frameRate * 0.095 * efficiency * crfFactor) / 1000))
    const rateCap = Math.max(
      32,
      Math.min(limit, sourceRate, Math.ceil((w * h * frameRate * 0.21 * efficiency) / 1000))
    )
    const bitrate = isGif ? Math.max(32, limit) : qualityMode ? crfRate : rate || rateCap
    const ideal = isGif
      ? Math.sqrt((Math.max(64, limit) * 1000) / (frameRate * aspect * 0.85))
      : qualityMode
        ? h
        : Math.sqrt((bitrate * 1000) / (frameRate * aspect * 0.075 * efficiency))
    const suggested = qualityMode
      ? ceiling
      : Math.max(floor, ...steps.filter((v) => v <= ceiling && v <= ideal * (isGif ? 1.0 : 1.08)))
    return { frameRate, rateCap, bitrate, suggested }
  }
  let shape = picture(isGif ? Math.min(source.fps, fps || 12) : Math.min(source.fps, fps || 30))
  // Auto caps at 30 fps, but smooth 60 fps gameplay is worth it whenever the budget keeps the
  // same resolution. Quality mode has no budget, so it keeps the source's motion up to 60 fps.
  if (!isGif && !fps && source.fps > 30.5) {
    const smooth = picture(Math.min(source.fps, 60))
    if (qualityMode || (smooth.suggested >= shape.suggested && smooth.suggested >= Math.min(ceiling, 360)))
      shape = smooth
  }
  const { frameRate, rateCap, bitrate, suggested } = shape
  const outputH = even(clamp(height || suggested, floor, ceiling))
  const outputW = Math.max(2, Math.round((outputH * aspect) / 2) * 2)
  const copy = keepsOriginal(source, edit, crop, spans, tracks, sound, speed, bytesPerUnit)
  const estimate = copy
    ? (source.bytes * rawDuration) / source.duration / bytesPerUnit
    : isGif
      ? (outputW * outputH * frameRate * duration * 0.85) / (bytesPerUnit * 8) + 0.02
      : ((bitrate + sound + 3) * duration + 80) / kbitsPerUnit
  const gifFeasible =
    !isGif ||
    (limit >= 32 &&
      (outputW * outputH * Math.min(frameRate, 6) * duration * 0.35) / bytesPerUnit <= target * 1.6)
  return {
    spans,
    rawDuration,
    duration,
    speed,
    tracks,
    maxChannels,
    efficiency,
    mode: qualityMode ? 'quality' : 'size',
    crf,
    useMiB: !!edit.useMiB,
    x,
    y,
    w,
    h,
    frameRate,
    sound,
    bitrate,
    rateCap,
    limit,
    floor,
    ceiling,
    aspect,
    fullSize: ceiling === h,
    outputW: copy ? source.width : outputW,
    outputH: copy ? source.height : outputH,
    estimate,
    copy,
    valid:
      duration >= Math.min(0.25, source.duration / speed) &&
      (qualityMode
        ? true
        : target >= 0.1 && target <= 100000 && (copy || (isGif ? gifFeasible : bitrate <= limit))),
  }
}

// The usual video sizes that fit this clip, in its own shape. Sizes are named by the shorter side, so
// a 1080 × 1920 phone clip is 1080p too. The largest allowed size always gets a notch.
export function resolutionStops({ floor, ceiling, aspect, fullSize = true }) {
  const stop = (height, original = false) => {
    const width = Math.max(2, Math.round((height * aspect) / 2) * 2)
    const short = Math.min(width, height)
    return { height, width, original, label: short === 2160 ? '4K' : String(short) }
  }
  const usual = [240, 360, 480, 720, 1080, 1440, 2160]
    .map((short) => aspect < 1 ? Math.round(short / aspect / 2) * 2 : short)
    .filter((height) => height >= floor && height < ceiling * 0.93)
  return [...usual.map((height) => stop(height)), stop(ceiling, fullSize)]
}

// Kept spans that sit close together share one input and decoder. A long gap starts a new input
// that seeks past the removed section. Inputs decode one after another, so each can use many threads.
export function groupSpans(spans, gap = 10, maxInputs = 6) {
  const groups = []
  for (const [a, b] of spans) {
    const last = groups.at(-1)
    if (last && a - last.end <= gap) {
      last.spans.push([a, b])
      last.end = b
    } else groups.push({ start: a, end: b, spans: [[a, b]] })
  }
  while (groups.length > maxInputs) {
    let best = 1
    for (let i = 2; i < groups.length; i++)
      if (groups[i].start - groups[i - 1].end < groups[best].start - groups[best - 1].end) best = i
    const [next] = groups.splice(best, 1)
    groups[best - 1].spans.push(...next.spans)
    groups[best - 1].end = next.end
  }
  return groups
}

export function splitCount(source, edit) {
  if (edit.codec === 'gif' || edit.mode === 'quality' || edit.target < 0.1 || edit.target > 100000) return 0
  const p = plan(source, edit)
  if (p.copy) return 0
  const isTight = (pl) => pl.bitrate < (pl.outputH * pl.outputW * pl.frameRate * 0.034 * pl.efficiency) / 1000
  const crushed = !edit.height && p.ceiling >= 360 && p.outputH < 360 && p.duration >= 15
  if (p.duration < 10 || (p.valid && !crushed && !(p.duration >= 15 && isTight(p)))) return 0
  let feasible = 0
  for (let parts = 2; parts <= 24; parts++) {
    const part = plan(source, edit, [[0, p.rawDuration / parts]])
    if (part.duration < 0.5) break
    if (!part.valid) continue
    if (!p.valid && !feasible) feasible = parts
    if (!isTight(part) && (!crushed || part.outputH >= 360)) return parts
  }
  return feasible
}
