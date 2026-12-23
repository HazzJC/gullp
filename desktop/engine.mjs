import { spawn } from 'node:child_process'
import { stat, rm, mkdtemp, writeFile, rename } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { binaries, runProcess } from './run.mjs'
import {
  plan,
  excerpt,
  lengthOf,
  clamp,
  codecs,
  autoDevices,
  sliceSpans,
  unitBytes,
  groupSpans,
  maxCuts,
} from './plan.mjs'
import { captionLangSet } from './srt.mjs'
import {
  assignSpeakers,
  cuesForSpans,
  formatAss,
  matchSpeakers,
  mergeRanges,
  newSpeaker,
  withoutRepeats,
  wordsToCues,
} from './captions.mjs'
import { listen } from './speech.mjs'

const input = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,webm,avi,mpeg,mpegts,asf,flv,ogg,dv,h264,hevc,mxf,rm,3gp,3g2,mj2,mp4,m4a,m4v,nut',
]
const base = ['-hide_banner', '-nostdin', '-y', '-nostats', '-stats_period', '0.1', '-progress', 'pipe:1']
const energyCache = new Map()
let detection

// Point the engine at bundled binaries. Names alone fall back to the PATH.
export function configure(paths) {
  Object.assign(binaries, paths)
  detection = undefined
}

export function clearEnergyCache() {
  energyCache.clear()
}

const run = runProcess

// Work that starts before anyone asked for it runs below normal priority, so playback and editing
// stay smooth. hurry() lifts it, including a process that is already running.
export function pacer() {
  const running = new Set()
  let urgent = false
  const set = (pid, priority) => {
    try {
      os.setPriority(pid, priority)
    } catch {
      // The process has already finished, or the system refuses. Speed is the only thing at stake.
    }
  }
  return {
    add(child) {
      if (!child.pid || urgent) return
      running.add(child.pid)
      child.once('close', () => running.delete(child.pid))
      set(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
    },
    hurry() {
      urgent = true
      for (const pid of running) set(pid, os.constants.priority.PRIORITY_NORMAL)
    },
  }
}

export async function version() {
  const { stdout } = await run('ffmpeg', ['-hide_banner', '-version'], AbortSignal.timeout(15000))
  const match = stdout.match(/ffmpeg version n?(\d+(?:\.\d+)*)/) || stdout.match(/ffmpeg version (\S+)/)
  return match?.[1] || 'unknown'
}

export const extension = (codec) => (codecs[codec] || codecs.h264).ext

const hardwareFor = {
  win32: ['nvidia', 'amd', 'intel', 'windows'],
  darwin: ['apple'],
  linux: ['nvidia', 'amd', 'intel'],
}
const pixelFormat = (encoder) => {
  if (encoder === 'libsvtav1') return 'yuv420p10le'
  return encoder.startsWith('lib') ? 'yuv420p' : 'nv12'
}

function works(encoder) {
  const args = ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i']
  args.push('color=c=gray:s=640x360:r=30:d=0.3', '-pix_fmt', pixelFormat(encoder), '-c:v', encoder)
  args.push('-b:v', '500k', ...(encoder.endsWith('_mf') ? ['-hw_encoding', 1] : []), '-f', 'null', '-')
  return run('ffmpeg', args, AbortSignal.timeout(20000)).then(
    () => true,
    () => false
  )
}
// A listed encoder can still lack a driver or a capable GPU, so try a tiny encode with each.
// Devices are tested side by side, but each device's codecs run in turn: Intel's runtime
// can crash when many sessions start at once. A full check takes 10 seconds or more, so each answer
// is available on its own: an export only waits for the encoders it might use.
function startDetection() {
  const found = {}
  const answers = new Map()
  const listeners = new Set()
  const lanes = ['cpu', ...(hardwareFor[process.platform] || [])].map((device) => {
    let previous = Promise.resolve()
    for (const [codec, info] of Object.entries(codecs)) {
      const encoder = info[device]
      if (codec === 'gif' || !encoder) continue
      previous = previous.then(async () => {
        const ok = (await works(encoder)) || (device !== 'cpu' && (await works(encoder)))
        if (ok) {
          ;(found[device] ??= []).push(codec)
          for (const listener of listeners) listener(structuredClone(found))
        }
        return ok
      })
      answers.set(device + ' ' + codec, previous)
    }
    return previous
  })
  return { found, answers, listeners, done: Promise.all(lanes).then(() => found) }
}
export function detect(onFound) {
  detection ??= startDetection()
  if (onFound) detection.listeners.add(onFound)
  return detection.done
}
// Start from an earlier launch's results instead of testing every encoder again.
export function remember(found) {
  detection = { found, listeners: new Set(), done: Promise.resolve(found) }
}
async function supports(device, codec) {
  detection ??= startDetection()
  if (detection.answers) return (await detection.answers.get(device + ' ' + codec)) || false
  return !!detection.found[device]?.includes(codec)
}
// The same choice as pickDevice(), waiting only for the encoders that could win.
export async function chooseDevice(choice, codec) {
  if (codec === 'gif') return 'cpu'
  if (choice && choice !== 'auto') return (await supports(choice, codec)) ? choice : 'cpu'
  for (const device of autoDevices) if (await supports(device, codec)) return device
  return 'cpu'
}

function ratio(s, fallback) {
  const [a, b] = String(s).split(/[:/]/).map(Number)
  return a / b > 0 && Number.isFinite(a / b) ? a / b : fallback
}
const playableVideo = ['h264', 'hevc', 'vp8', 'vp9', 'av1']
const playable8BitPixFmts = ['yuv420p', 'yuvj420p', 'nv12']
const playable10BitPixFmts = ['yuv420p10le', 'p010le']
const playable10BitCodecs = ['hevc', 'vp9', 'av1']
const playableAudio = ['aac', 'opus', 'vorbis', 'mp3']
const mp4CopyAudio = ['aac', 'mp3', 'opus']
const webmCopyAudio = ['opus', 'vorbis']
const isPlayablePixFmt = (codec, pixFmt) =>
  playable8BitPixFmts.includes(pixFmt) ||
  (playable10BitCodecs.includes(codec) && playable10BitPixFmts.includes(pixFmt))

export async function probe(file, signal) {
  const { stdout } = await run(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', ...input, '-i', file],
    signal
  )
  const { streams, format } = JSON.parse(stdout)
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audios = streams.filter((s) => s.codec_type === 'audio')
  const duration = Number(v?.duration) || Number(format.duration)
  if (!v || !Number.isFinite(duration) || duration <= 0 || !v.width || !v.height)
    throw Error('Choose a video with a readable duration.')
  const rawRot = v.side_data_list?.find((d) => d.rotation != null)?.rotation || 0
  const rotate = Math.round(Math.abs(rawRot)) % 180 === 90
  const sar = ratio(v.sample_aspect_ratio, 1)
  const pixOk = isPlayablePixFmt(v.codec_name, v.pix_fmt)
  const webmRemux =
    ['vp9', 'av1'].includes(v.codec_name) &&
    pixOk &&
    audios.every((a) => webmCopyAudio.includes(a.codec_name))
  const mp4Remux = ['h264', 'hevc'].includes(v.codec_name) && pixOk
  const bytes =
    Number(format.size) ||
    (await stat(file).then(
      (s) => s.size,
      () => 0
    ))
  return {
    name: path.basename(file),
    bytes,
    // The original video stream can go into an export untouched when Discord's players handle it.
    videoCopy: ['h264', 'hevc', 'av1', 'vp9'].includes(v.codec_name) && pixOk,
    duration,
    codec: v.codec_name,
    width: rotate ? v.height : v.width,
    height: rotate ? v.width : v.height,
    sar: rotate ? 1 / sar : sar,
    fps: clamp(ratio(v.avg_frame_rate, ratio(v.r_frame_rate, 30)), 1, 240),
    audio: audios.length > 0,
    audioTracks: audios.map((s) => ({
      // MKV stores track names as title. MP4 uses name or a custom handler.
      title:
        s.tags?.title ||
        s.tags?.name ||
        (/^(SoundHandler|Core Media Audio|ISO Media file.*|)$/i.test(s.tags?.handler_name || '')
          ? ''
          : s.tags.handler_name),
      language: s.tags?.language && s.tags.language !== 'und' ? s.tags.language : '',
      channels: s.channels || 0,
      codec: s.codec_name,
    })),
    canRemux: mp4Remux || webmRemux,
    proxyExt: webmRemux ? 'webm' : 'mp4',
    canCopyAudio: webmRemux
      ? audios.every((a) => webmCopyAudio.includes(a.codec_name))
      : audios.every((a) => mp4CopyAudio.includes(a.codec_name)),
    proxy:
      !playableVideo.includes(v.codec_name) ||
      !/\.(mp4|mov|m4v|webm)$/i.test(file) ||
      audios.some((a) => !playableAudio.includes(a.codec_name)) ||
      !pixOk,
    hdr: ['smpte2084', 'arib-std-b67'].includes(v.color_transfer),
  }
}

// Tone mapping runs in 32-bit float, so it always comes after the downscale: about 3× faster for 4K HDR.
const toneMap =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,'
const bt709Tags = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']
// Keep every audio track so the editor can switch between them.
const copyAllAudio = ['-map', '0:a?', '-c:a', 'copy']
const encodeAllAudio = (webm) =>
  webm ? ['-map', '0:a?', '-c:a', 'libopus', '-ac', 2] : ['-map', '0:a?', '-c:a', 'aac', '-ac', 2]
function proxyVideoOptions(encoder) {
  if (encoder === 'h264_nvenc') return ['-c:v', encoder, '-preset', 'p1', '-rc', 'vbr', '-cq', 24, '-b:v', 0]
  if (encoder === 'h264_amf')
    return ['-c:v', encoder, '-quality', 'speed', '-rc', 'cqp', '-qp_i', 24, '-qp_p', 24]
  if (encoder === 'h264_qsv') return ['-c:v', encoder, '-preset', 'veryfast', '-global_quality', 24]
  if (encoder === 'h264_videotoolbox') return ['-c:v', encoder, '-b:v', '4000k']
  if (encoder === 'h264_mf') return ['-c:v', encoder, '-hw_encoding', 1, '-b:v', '4000k']
  return ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', 18]
}
export async function proxy(file, source, output, signal, report, forceEncode = false) {
  const webmRemux = source.proxyExt === 'webm' && !forceEncode
  const remuxOut = webmRemux && output.toLowerCase().endsWith('.mp4') ? output.slice(0, -4) + '.webm' : output
  const transcodeOut = output.toLowerCase().endsWith('.webm') ? output.slice(0, -5) + '.mp4' : output
  // Keep the source video bitstream for H.264/HEVC (and VP9/AV1 in WebM) in non-native containers.
  if (source.canRemux && !forceEncode) {
    const audioPlans = source.canCopyAudio
      ? [copyAllAudio, encodeAllAudio(webmRemux)]
      : [encodeAllAudio(webmRemux)]
    const videoTag = !webmRemux && source.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []
    const containerFlags = webmRemux ? ['-cues_to_front', 1] : ['-movflags', '+faststart']
    for (const audioArgs of audioPlans) {
      try {
        await run(
          'ffmpeg',
          [
            ...base,
            ...input,
            '-i',
            file,
            '-map',
            '0:V:0',
            '-c:v',
            'copy',
            ...videoTag,
            ...audioArgs,
            ...containerFlags,
            remuxOut,
          ],
          signal,
          (t) => report('Preparing playback', t / source.duration)
        )
        return remuxOut
      } catch (error) {
        if (signal?.aborted) throw error
      }
    }
    if (remuxOut !== transcodeOut) await rm(remuxOut, { force: true }).catch(() => {})
  }
  const scaleFilter =
    "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2" +
    (source.hdr ? ',' + toneMap.slice(0, -1) : '')
  const gpuDevice = await chooseDevice('auto', 'h264')
  const encoders = gpuDevice !== 'cpu' ? [codecs.h264[gpuDevice], 'libx264'] : ['libx264']
  const audioArgs = source.canCopyAudio && !forceEncode && !webmRemux ? copyAllAudio : encodeAllAudio(false)
  for (let i = 0; i < encoders.length; i++) {
    const encoder = encoders[i]
    const fmt = pixelFormat(encoder)
    try {
      await run(
        'ffmpeg',
        [
          ...base,
          ...input,
          '-i',
          file,
          '-map',
          '0:V:0',
          '-vf',
          `${scaleFilter},format=${fmt}`,
          ...proxyVideoOptions(encoder),
          ...(source.hdr ? bt709Tags : []),
          '-fpsmax',
          30,
          ...audioArgs,
          '-movflags',
          '+faststart',
          transcodeOut,
        ],
        signal,
        (t) => report('Preparing playback', t / source.duration)
      )
      return transcodeOut
    } catch (error) {
      if (signal?.aborted || i === encoders.length - 1) throw error
    }
  }
}

// A near-lossless H.264 copy for players that cannot decode the export's codec.
export async function playable(file, output, signal, report, knownDuration) {
  const duration = knownDuration ?? (await probe(file, signal)).duration
  await run(
    'ffmpeg',
    [...base, '-i', file, '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'ultrafast'].concat([
      '-crf',
      12,
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      output,
    ]),
    signal,
    (t) => report('Preparing playback', t / duration)
  )
}

export async function thumbnail(file, duration, output) {
  const at = Math.min(duration * 0.25, 2)
  await run(
    'ffmpeg',
    [...base, '-ss', at.toFixed(3), '-i', file, '-frames:v', 1, '-vf', 'scale=320:-2', output],
    AbortSignal.timeout(20000)
  )
}

// Escape a filesystem path for use inside a single-quoted FFmpeg filter argument.
export const filterPath = (file) => file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\\\''")

function trackVolume(edit, track) {
  const pct = edit?.trackVolumes?.[track]
  if (pct == null || !Number.isFinite(Number(pct))) return 1
  return clamp(Number(pct) / 100, 0, 4)
}

function fadeValues(edit, duration) {
  const maxFade = Math.max(0, Math.min(5, duration / 2))
  const fadeIn = Number.isFinite(edit?.fadeIn) ? clamp(Number(edit.fadeIn), 0, maxFade) : 0
  const fadeOut = Number.isFinite(edit?.fadeOut) ? clamp(Number(edit.fadeOut), 0, maxFade) : 0
  return { fadeIn, fadeOut }
}

const cores = Math.max(1, os.availableParallelism?.() ?? os.cpus().length)

// Software decoding holds back a GPU encoder, most of all for 1440p+ HEVC, AV1 or VP9 and any 4K
// video. Only CUDA is used: D3D11VA copied frames back more slowly than the CPU decoded them.
// Below that size the gain only pays for CUDA's start-up time once a clip runs for a few seconds, and
// several exports at once share one GPU decoder, so those keep decoding on the CPU.
function gpuDecoder(source, device, seconds = 0, shared = false) {
  if (device !== 'nvidia') return null
  const pixels = source.width * source.height
  const heavy = ['hevc', 'av1', 'vp9'].includes(source.codec) ? pixels >= 2560 * 1440 : pixels >= 3840 * 2000
  const worthIt =
    !shared && seconds >= 6 && pixels >= 1280 * 720 && ['h264', 'hevc', 'av1', 'vp9'].includes(source.codec)
  return heavy || worthIt ? 'cuda' : null
}

// One input per group of nearby spans. Each input seeks to its group, and the spans inside a group
// are split from that single decode, so removed gaps longer than a few seconds are never decoded.
// The concat filter reads inputs one after another, so every input can use plenty of threads.
function layoutSpans(file, spans, hwaccel = null) {
  const groups = groupSpans(spans)
  const threads = groups.length <= 2 ? 0 : Math.min(8, Math.max(2, Math.floor(cores / 2)))
  const inputs = groups.flatMap((g) => [
    ...input,
    ...(hwaccel ? ['-hwaccel', hwaccel] : []),
    '-ss',
    g.start.toFixed(6),
    '-t',
    (g.end - g.start).toFixed(6),
    '-threads',
    threads,
    '-i',
    file,
  ])
  const segments = []
  groups.forEach((g, gi) =>
    g.spans.forEach(([a, b], index) =>
      segments.push({
        input: gi,
        index,
        count: g.spans.length,
        start: a - g.start,
        end: b - g.start,
        length: b - a,
      })
    )
  )
  return { inputs, segments, count: groups.length }
}

// Labels for one stream of a segment, splitting its input once when the group holds several spans.
function segmentSource(parts, s, stream, prefix, filter) {
  const label = `[${s.input}:${stream}]`
  if (s.count === 1) return label
  if (s.index === 0)
    parts.push(
      `${label}${filter}=${s.count}` +
        Array.from({ length: s.count }, (_, j) => `[${prefix}${s.input}_${j}]`).join('')
    )
  return `[${prefix}${s.input}_${s.index}]`
}

function buildAudioSegments(layout, p, edit, targetCh) {
  const parts = []
  const streams = []
  const mixed = p.tracks.length > 1
  const channelLayout = targetCh === 1 ? 'mono' : 'stereo'
  const denoiseSet = Array.isArray(edit?.denoiseTracks) ? new Set(edit.denoiseTracks) : null
  const perTrackDenoise = !!(denoiseSet && denoiseSet.size > 0)
  layout.segments.forEach((s, i) => {
    p.tracks.forEach((track, j) => {
      const src = segmentSource(parts, s, `a:${track}`, `as${j}_`, 'asplit')
      const duration = s.length.toFixed(6)
      const trimOp =
        s.count > 1
          ? `atrim=start=${s.start.toFixed(6)}:end=${s.end.toFixed(6)},asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0,apad,atrim=duration=${duration}`
          : `aresample=async=1:first_pts=0,apad,atrim=duration=${duration},asetpts=PTS-STARTPTS`
      const vol = trackVolume(edit, track)
      const volOp = Math.abs(vol - 1) > 0.005 ? `,volume=${vol.toFixed(3)}` : ''
      const dnOp = perTrackDenoise && denoiseSet.has(track) ? ',afftdn=nf=-25' : ''
      const fmtOp = mixed ? `,aformat=channel_layouts=${channelLayout}` : ''
      parts.push(`${src}${trimOp}${volOp}${dnOp}${fmtOp}` + (mixed ? `[a${i}t${j}]` : `[a${i}]`))
    })
    if (mixed)
      parts.push(
        p.tracks.map((_, j) => `[a${i}t${j}]`).join('') +
          `amix=inputs=${p.tracks.length}:duration=first:normalize=0[a${i}]`
      )
    streams.push(`[a${i}]`)
  })
  return { parts, streams, mixed, perTrackDenoise }
}

function buildVideoSegments(layout) {
  const parts = []
  const streams = []
  layout.segments.forEach((s, i) => {
    const src = segmentSource(parts, s, 'V:0', 'vs', 'split')
    parts.push(
      s.count > 1
        ? `${src}trim=start=${s.start.toFixed(6)}:end=${s.end.toFixed(6)},setpts=PTS-STARTPTS[v${i}]`
        : `${src}setpts=PTS-STARTPTS,trim=duration=${s.length.toFixed(6)}[v${i}]`
    )
    streams.push(`[v${i}]`)
  })
  return { parts, streams }
}

// Change the speed, then pick frames for the output rate. Going from 60 to 30 fps puts every other frame
// exactly halfway between two output frames, where a tiny timestamp error decides which one is kept and
// motion judders. Moving everything a sixteenth of a frame later keeps the choice steady.
function retime(speed, fps) {
  return `settb=1/90000,setpts=PTS${speed && speed !== 1 ? '/' + speed : ''}+${90000 / fps / 16},fps=${fps}`
}

// Fades for the output timeline, shared by the export and its quality reference.
function fadeFilters(edit, duration) {
  const { fadeIn, fadeOut } = fadeValues(edit, duration)
  const ops = []
  if (fadeIn > 0.01) ops.push(`fade=t=in:st=0:d=${fadeIn.toFixed(3)}`)
  if (fadeOut > 0.01)
    ops.push(`fade=t=out:st=${Math.max(0, duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`)
  return ops.length ? ops.join(',') + ',' : ''
}

function audioFilterChain(edit, p, mixed, perTrackDenoise, loudnormStats, duration) {
  const ops = []
  if (mixed) ops.push('alimiter=limit=0.95:level=0')
  if (p.speed && p.speed !== 1) ops.push(`atempo=${p.speed}`)
  if (edit?.denoise && !perTrackDenoise) ops.push('afftdn=nf=-25')
  if (edit?.normalize) {
    if (loudnormStats) {
      ops.push(
        `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${loudnormStats.input_i}:measured_TP=${loudnormStats.input_tp}:` +
          `measured_LRA=${loudnormStats.input_lra}:measured_thresh=${loudnormStats.input_thresh}:` +
          `offset=${loudnormStats.target_offset}:linear=true,aresample=48000`
      )
    } else {
      ops.push('loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000')
    }
  }
  const { fadeIn, fadeOut } = fadeValues(edit, duration)
  if (fadeIn > 0.01) ops.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`)
  if (fadeOut > 0.01)
    ops.push(`afade=t=out:st=${Math.max(0, duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`)
  return ops
}

async function measureLoudness(layout, p, edit, targetCh, signal) {
  try {
    const spans = layout.segments
    const inputs = layout.inputs
    const { parts, streams, mixed, perTrackDenoise } = buildAudioSegments(layout, p, edit, targetCh)
    const ops = []
    if (mixed) ops.push('alimiter=limit=0.95:level=0')
    if (p.speed && p.speed !== 1) ops.push(`atempo=${p.speed}`)
    if (edit?.denoise && !perTrackDenoise) ops.push('afftdn=nf=-25')
    ops.push('loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json')
    parts.push(streams.join('') + `concat=n=${spans.length}:v=0:a=1[rawaudio]`)
    parts.push(`[rawaudio]${ops.join(',')}[audio]`)
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000)
    const { stderr } = await run(
      'ffmpeg',
      [
        ...base,
        ...inputs,
        '-vn',
        '-sn',
        '-dn',
        '-filter_complex',
        parts.join(';'),
        '-map',
        '[audio]',
        '-f',
        'null',
        '-',
      ],
      sig
    )
    const jsonMatch = stderr.match(/\{\s*"input_i"[\s\S]*?\}/)
    if (!jsonMatch) return null
    const data = JSON.parse(jsonMatch[0])
    if (
      !['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'].every((k) =>
        Number.isFinite(Number(data[k]))
      )
    )
      return null
    return data
  } catch (e) {
    if (signal?.aborted) throw e
    return null
  }
}

// Assemble each kept range independently, with audio padded to its video duration and tracks mixed.
function filters(layout, p, source, sound, format, edit, assArg, targetCh, loudnormStats, duration) {
  const spans = layout.segments
  const { parts, streams } = buildVideoSegments(layout)
  let mixed = false
  let perTrackDenoise = false
  const concatStreams = []
  let audioParts = []
  let audioStreams = []
  if (sound) {
    const built = buildAudioSegments(layout, p, edit, targetCh)
    audioParts = built.parts
    audioStreams = built.streams
    mixed = built.mixed
    perTrackDenoise = built.perTrackDenoise
  }
  for (let i = 0; i < spans.length; i++) {
    concatStreams.push(streams[i])
    if (sound) concatStreams.push(audioStreams[i])
  }
  const allParts = [...parts, ...audioParts]
  const postAudio = sound ? audioFilterChain(edit, p, mixed, perTrackDenoise, loudnormStats, duration) : []
  allParts.push(
    concatStreams.join('') +
      `concat=n=${spans.length}:v=1:a=${+!!sound}[joined]` +
      (sound ? (postAudio.length ? '[rawaudio]' : '[audio]') : '')
  )
  if (sound && postAudio.length) allParts.push(`[rawaudio]${postAudio.join(',')}[audio]`)
  const subOp = assArg ? `subtitles=${assArg},` : ''
  allParts.push(
    `[joined]${retime(p.speed, p.frameRate)},crop=${p.w}:${p.h}:${p.x}:${p.y},` +
      `scale=${p.outputW}:${p.outputH}:flags=lanczos,` +
      (source.hdr ? toneMap : '') +
      `setsar=1,${subOp}${fadeFilters(edit, duration)}format=${format}[out]`
  )
  return allParts.join(';')
}

function gifFilters(layout, p, source, height, width, fps, colors, assArg, edit, duration) {
  const spans = layout.segments
  const { parts, streams } = buildVideoSegments(layout)
  parts.push(streams.join('') + `concat=n=${spans.length}:v=1:a=0[joined]`)
  const subOp = assArg ? `subtitles=${assArg},` : ''
  parts.push(
    `[joined]${retime(p.speed, fps)},crop=${p.w}:${p.h}:${p.x}:${p.y},` +
      `scale=${width}:${height}:flags=lanczos,` +
      (source.hdr ? toneMap : '') +
      `setsar=1,${subOp}${fadeFilters(edit, duration)}split[s0][s1];` +
      `[s0]palettegen=max_colors=${colors}:stats_mode=diff[pal];` +
      `[s1][pal]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[out]`
  )
  return parts.join(';')
}

const micTitle = /\bmic(rophone)?\b|^(me|my voice)$/i

// Write the chosen tracks as one plain recording for the speech engines, always at normal speed.
async function speechAudio(layout, p, edit, tracks, dest, signal) {
  const { parts, streams, mixed, perTrackDenoise } = buildAudioSegments(layout, { ...p, tracks }, edit, 1)
  const ops = []
  if (mixed) ops.push('alimiter=limit=0.95:level=0')
  if (edit.denoise && !perTrackDenoise) ops.push('afftdn=nf=-25')
  ops.push('aformat=sample_fmts=s16:sample_rates=16000:channel_layouts=mono')
  const graph = [
    ...parts,
    streams.join('') + `concat=n=${streams.length}:v=0:a=1[joined]`,
    `[joined]${ops.join(',')}[out]`,
  ].join(';')
  await run(
    'ffmpeg',
    [...base, ...layout.inputs, '-vn', '-sn', '-dn', '-filter_complex', graph, '-map', '[out]', dest],
    signal
  )
}

// Caption the given stretches of the source. Everything returned is in the source's own time, so it
// stays right when the clip is trimmed, cut or sped up later. Pass the `known` track when adding to it,
// and the same people keep the same speaker numbers.
export async function transcribe(file, source, request, ranges, options, signal, report, known) {
  const { runtime, models, model, speakers, pace } = options
  const edit = { ...request, speed: 1 }
  const p = plan(source, edit)
  const empty = { cues: [], speakers: [], ranges }
  if (!source.audio || !p.tracks.length || !ranges.length) return empty
  // Listen a little past each end so no word is cut in half, and far enough into the part that already
  // has captions to recognise the voices.
  const margin = speakers && known?.speakers.length ? 20 : 1
  const spans = mergeRanges(
    ranges.map(([a, b]) => [Math.max(0, a - margin), Math.min(source.duration, b + margin)]),
    1
  )
  const layout = layoutSpans(file, spans)
  const folder = await mkdtemp(path.join(models, 'work-'))
  const work = path.basename(folder)
  try {
    report('Listening to your video', 0)
    await speechAudio(layout, p, edit, p.tracks, path.join(folder, 'audio.wav'), signal)
    const mic = speakers
      ? p.tracks.find((t) => micTitle.test(source.audioTracks?.[t]?.title || ''))
      : undefined
    if (mic != null) await speechAudio(layout, p, edit, [mic], path.join(folder, 'mic.wav'), signal)
    // The recording plays the stretches back to back. Find each one's place in it.
    let at = 0
    const places = spans.map(([a, b]) => ({ from: at, to: (at += b - a), shift: a }))
    const language = edit.captionSettings?.language
    const heard = await listen(
      { runtime, models, work, signal, report, pace },
      {
        wav: `${work}/audio.wav`,
        mic: mic == null ? undefined : `${work}/mic.wav`,
        spans: places.map(({ from, to }) => [from, to]),
        model,
        language: captionLangSet.has(language) ? language : 'auto',
        speakers,
        gpu: !!edit.whisperGpu,
      }
    )
    const toSource = (item) => {
      const middle = (item.start + item.end) / 2
      const { from, to, shift } = places.find((x) => middle <= x.to) || places.at(-1)
      const move = (t) => +(clamp(t, from, to) - from + shift).toFixed(3)
      return { ...item, start: move(item.start), end: move(item.end) }
    }
    const wanted = ({ start, end }) =>
      ranges.some(([a, b]) => (start + end) / 2 >= a && (start + end) / 2 < b)
    const segments = heard.segments.map(toSource)
    const cues = heard.words
      ? wordsToCues(
          withoutRepeats(
            assignSpeakers(heard.words.map(toSource), segments).filter(wanted),
            known?.cues || [],
            ranges
          )
        )
      : assignSpeakers(heard.lines.map(toSource), segments).filter(wanted)
    // Number people in the order they first speak, after anyone who is already in the track.
    const match = known ? matchSpeakers(segments, known.cues) : new Map()
    let next = known ? known.speakers.reduce((max, s) => Math.max(max, s.id + 1), 0) : 0
    const found = new Map()
    for (const cue of cues) {
      if (cue.speaker == null) continue
      const heardAs = cue.speaker
      if (!match.has(heardAs)) match.set(heardAs, next++)
      cue.speaker = match.get(heardAs)
      if (!found.has(cue.speaker))
        found.set(cue.speaker, newSpeaker(cue.speaker, heardAs === heard.you ? 'You' : undefined))
    }
    return { cues, speakers: [...found.values()], ranges }
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

// Always build a frame-matched reference clip for previews so Compare stays locked to the exact
// preview timeline across trims, cuts, speed changes, VFR sources, and differing decoders.
function capBeforeSize(w, h, maxSide = 1920, sar = 1) {
  const dispW = w * (sar || 1)
  const scale = Math.min(1, maxSide / Math.max(dispW, h))
  const bw = Math.max(2, Math.round((dispW * scale) / 2) * 2)
  const bh = Math.max(2, Math.round((h * scale) / 2) * 2)
  return { beforeWidth: bw, beforeHeight: bh }
}

// Burned-in captions and fades are part of the edit, so the reference gets them too and only
// compression counts against the score. When `beforeOutput` is provided, emit a frame-matched,
// fast-seeking reference video from the exact same decode pass.
async function measureQuality(sourceFile, encodedFile, spans, p, source, signal, extras = {}) {
  const { assArg, edit, duration = lengthOf(spans) / (p.speed || 1), cwd, beforeOutput } = extras
  let beforeReady = false
  let beforeWidth
  let beforeHeight
  try {
    const layout = layoutSpans(sourceFile, spans)
    const inputs = layout.inputs
    const { parts: refParts, streams: refStreams } = buildVideoSegments(layout)
    // When the export has audio and multiple segments, concat=v=1:a=1 advances each cut boundary to
    // max(video_dur, audio_dur). Mirror that exact timing with silent dummy audio so cuts never drift.
    const matchAudioCuts = !!(p.sound && layout.segments.length > 1)
    const dummyAudioParts = []
    let refConcat
    if (matchAudioCuts) {
      const concatInputs = []
      layout.segments.forEach((s, i) => {
        dummyAudioParts.push(`anullsrc=r=48000:cl=mono,atrim=duration=${s.length.toFixed(6)}[da${i}]`)
        concatInputs.push(refStreams[i], `[da${i}]`)
      })
      refConcat = `${concatInputs.join('')}concat=n=${refStreams.length}:v=1:a=1[r0][da_out];[da_out]anullsink`
    } else {
      refConcat = `${refStreams.join('')}concat=n=${refStreams.length}:v=1:a=0[r0]`
    }
    const distIdx = layout.count
    const { beforeWidth: refW, beforeHeight: refH } = capBeforeSize(p.w, p.h, 1280, source.sar)
    const nThreads = Math.max(1, Math.min(8, cores))
    const hdr = source.hdr ? toneMap : ''
    const extrasOps = (assArg ? `subtitles=${assArg},` : '') + fadeFilters(edit, duration)
    if (beforeOutput) {
      if (extrasOps) {
        beforeWidth = p.outputW
        beforeHeight = p.outputH
      } else {
        ;({ beforeWidth, beforeHeight } = capBeforeSize(p.w, p.h, 1920, source.sar))
      }
    }
    const buildGraph = (metric, emitBefore) => {
      const refPipeline = emitBefore
        ? extrasOps
          ? `scale=${p.outputW}:${p.outputH}:flags=bicubic,${hdr}setsar=1,${extrasOps}split[b_src][b_vmaf];` +
            `[b_src]format=yuv420p[before];` +
            `[b_vmaf]scale=${refW}:${refH}:flags=bicubic,format=yuv420p[ref]`
          : beforeWidth === refW && beforeHeight === refH
            ? `scale=${refW}:${refH}:flags=bicubic,${hdr}setsar=1,split[b_src][b_vmaf];` +
              `[b_src]format=yuv420p[before];` +
              `[b_vmaf]format=yuv420p[ref]`
            : `scale=${beforeWidth}:${beforeHeight}:flags=bicubic,${hdr}setsar=1,split[b_src][b_vmaf];` +
              `[b_src]format=yuv420p[before];` +
              `[b_vmaf]scale=${refW}:${refH}:flags=bicubic,format=yuv420p[ref]`
        : extrasOps
          ? `scale=${p.outputW}:${p.outputH}:flags=bicubic,${hdr}setsar=1,${extrasOps}scale=${refW}:${refH}:flags=bicubic,format=yuv420p[ref]`
          : `scale=${refW}:${refH}:flags=bicubic,${hdr}setsar=1,format=yuv420p[ref]`
      return [
        ...refParts,
        ...dummyAudioParts,
        refConcat,
        `[r0]${retime(p.speed, p.frameRate)},crop=${p.w}:${p.h}:${p.x}:${p.y},${refPipeline}`,
        `[${distIdx}:V:0]setpts=PTS-STARTPTS,fps=${p.frameRate},scale=${refW}:${refH}:flags=bicubic,setsar=1,format=yuv420p[dist]`,
        `[dist][ref]${metric}`,
      ].join(';')
    }
    const beforeArgs = () => [
      '-map',
      '[before]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      10,
      '-g',
      15,
      '-bf',
      0,
      '-pix_fmt',
      'yuv420p',
      ...(source.hdr ? bt709Tags : []),
      '-movflags',
      '+faststart',
      '-an',
      beforeOutput,
    ]
    const allInputs = [...inputs, '-i', encodedFile]
    let quality
    const checkBefore = async () => {
      if (!beforeOutput) return false
      try {
        return (await stat(beforeOutput)).size > 0
      } catch {
        return false
      }
    }
    try {
      const emitBefore = !!beforeOutput
      const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000)
      const { stderr } = await run(
        'ffmpeg',
        [
          ...base,
          ...allInputs,
          '-filter_complex',
          buildGraph(`libvmaf=n_subsample=5:n_threads=${nThreads}`, emitBefore),
          '-f',
          'null',
          '-',
          ...(emitBefore ? beforeArgs() : []),
        ],
        sig,
        undefined,
        { cwd }
      )
      beforeReady = await checkBefore()
      const match = stderr.match(/VMAF score:\s*([\d.]+)/)
      if (match) quality = { score: Math.round(clamp(Number(match[1]), 0, 100)), metric: 'VMAF' }
    } catch (e) {
      if (signal?.aborted) throw e
      if (beforeOutput) await rm(beforeOutput, { force: true }).catch(() => {})
    }
    if (!quality || (beforeOutput && !beforeReady)) {
      const emitBefore = !!beforeOutput && !beforeReady
      const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000)
      const { stderr } = await run(
        'ffmpeg',
        [
          ...base,
          ...allInputs,
          '-filter_complex',
          buildGraph('ssim', emitBefore),
          '-f',
          'null',
          '-',
          ...(emitBefore ? beforeArgs() : []),
        ],
        sig,
        undefined,
        { cwd }
      )
      if (emitBefore) beforeReady = await checkBefore()
      if (!quality) {
        const match = stderr.match(/All:([\d.]+)/)
        if (match) {
          const ssim = Number(match[1])
          const score = Math.round(clamp(((ssim - 0.5) / 0.5) * 100, 0, 100))
          quality = { score, metric: 'SSIM' }
        }
      }
    }
    return {
      quality,
      beforeFile: beforeReady ? beforeOutput : undefined,
      beforeWidth: beforeReady ? beforeWidth : undefined,
      beforeHeight: beforeReady ? beforeHeight : undefined,
    }
  } catch (e) {
    if (signal?.aborted) throw e
    if (beforeOutput) await rm(beforeOutput, { force: true }).catch(() => {})
  }
  return { quality: undefined, beforeFile: undefined, beforeWidth: undefined, beforeHeight: undefined }
}

function isHardwareEncoderError(error) {
  const msg = String(error?.message || '')
  if (/no such file|permission denied|no space|invalid data|moov atom|check the range/i.test(msg))
    return false
  return /nvenc|amf|qsv|videotoolbox|_mf|hardware|device|encoder|session|width|height|dimension|minimum|maximum|unsupported|initializing|open_codec|cqp|b_ref_mode|temporal|look_ahead|extbrc|capability|driver/i.test(
    msg
  )
}

// CPU presets by how much work the export is (megapixel-frames). Short clips get a slower,
// sharper preset for free; long ones keep the fast preset. "Higher quality" moves up one step.
export function cpuPresets(workload, slow) {
  const short = workload < 2000
  return {
    x264: slow ? (short ? 'slow' : 'medium') : short ? 'medium' : 'veryfast',
    x265: slow || workload < 600 ? 'medium' : 'fast',
    svt: slow ? (short ? 5 : 6) : short ? 7 : 8,
    vp9: slow ? 2 : short ? 3 : 5,
  }
}

// Rate control per encoder family. CPU encoders run two passes in size mode. Hardware encoders run one.
function videoOptions(encoder, rate, slow, opts = {}) {
  const k = (n) => Math.round(rate * n) + 'k'
  const {
    pass = 0,
    outputW = 1280,
    qualityMode = false,
    crf = 23,
    basicGpu = false,
    workload = Infinity,
  } = opts
  const vp9Tiles = outputW >= 1024 ? 2 : outputW >= 512 ? 1 : 0
  const preset = cpuPresets(workload, slow)
  // Lookahead improves bit allocation on Intel. Older drivers may refuse it, which retries without.
  // H.264 must not combine it with extbrc: the encoder reports success but no player can decode the file.
  const qsvTuning = basicGpu
    ? []
    : encoder === 'h264_qsv'
      ? ['-look_ahead', 1, '-look_ahead_depth', 20]
      : encoder === 'hevc_qsv'
        ? ['-extbrc', 1, '-look_ahead_depth', 20]
        : []
  if (qualityMode) {
    if (encoder === 'libx264') return ['-crf', crf, '-preset', preset.x264]
    if (encoder === 'libx265') return ['-crf', crf, '-preset', preset.x265, '-x265-params', 'log-level=error']
    if (encoder === 'libsvtav1') return ['-crf', crf, '-preset', preset.svt, '-svtav1-params', 'tune=0']
    if (encoder === 'libvpx-vp9')
      return [
        '-crf',
        crf,
        '-b:v',
        0,
        '-deadline',
        'good',
        '-cpu-used',
        preset.vp9,
        '-row-mt',
        1,
        '-tile-columns',
        vp9Tiles,
      ]
    if (encoder.endsWith('_nvenc'))
      return [
        '-preset',
        slow ? 'p7' : 'p4',
        '-tune',
        'hq',
        '-rc',
        'vbr',
        '-cq',
        crf,
        '-b:v',
        0,
        '-spatial-aq',
        1,
      ]
    if (encoder.endsWith('_qsv')) return ['-preset', slow ? 'veryslow' : 'medium', '-global_quality', crf]
    if (encoder.endsWith('_amf'))
      return ['-quality', slow ? 'quality' : 'balanced', '-rc', 'cqp', '-qp_i', crf, '-qp_p', crf]
    if (encoder.endsWith('_videotoolbox'))
      return ['-q:v', Math.round(clamp(100 - crf * 1.6, 20, 90)), '-realtime', 0]
    if (encoder.endsWith('_mf'))
      return [
        '-rate_control',
        'quality',
        '-quality',
        Math.round(clamp(100 - crf * 1.8, 25, 95)),
        '-hw_encoding',
        1,
      ]
    return []
  }
  if (encoder === 'libx264') return ['-preset', preset.x264]
  if (encoder === 'libx265') return ['-preset', preset.x265, '-x265-params', 'log-level=error']
  if (encoder === 'libsvtav1') return ['-preset', preset.svt, '-svtav1-params', 'tune=0']
  if (encoder === 'libvpx-vp9')
    return [
      '-deadline',
      'good',
      '-cpu-used',
      pass === 1 ? 4 : preset.vp9,
      '-row-mt',
      1,
      '-tile-columns',
      vp9Tiles,
    ]
  if (encoder.endsWith('_nvenc')) {
    // p4 with a quarter-resolution first pass scores within 0.3 VMAF of p5 with a full one, and
    // encodes 1080p about 1.6x as fast.
    const baseOpts = [
      '-preset',
      slow ? 'p7' : 'p4',
      '-tune',
      'hq',
      '-rc',
      'vbr',
      '-multipass',
      slow ? 'fullres' : 'qres',
      '-maxrate',
      k(1.5),
      '-bufsize',
      k(2),
      '-spatial-aq',
      1,
    ]
    return basicGpu ? baseOpts : [...baseOpts, '-temporal-aq', 1, '-b_ref_mode', 'middle']
  }
  if (encoder.endsWith('_qsv'))
    return ['-preset', slow ? 'veryslow' : 'medium', '-maxrate', k(1.5), '-bufsize', k(2), ...qsvTuning]
  if (encoder.endsWith('_amf'))
    return [
      '-quality',
      slow ? 'quality' : 'balanced',
      '-rc',
      'vbr_peak',
      '-maxrate',
      k(1.5),
      '-bufsize',
      k(2),
    ]
  if (encoder.endsWith('_videotoolbox')) return ['-maxrate', k(1.5), '-bufsize', k(2), '-realtime', 0]
  if (encoder.endsWith('_mf')) return ['-rate_control', 'u_vbr', '-hw_encoding', 1]
  return []
}

export async function encode(file, source, request, output, previewAt, signal, report, options = {}) {
  const codec = codecs[request.codec] ? request.codec : 'h264'
  const info = codecs[codec]
  const isGif = codec === 'gif'
  const run = (binary, args, signal, progress, opts) =>
    runProcess(binary, args, signal, progress, { ...opts, pace: options.pace })
  // The editor may ask before hardware detection finishes. Then the engine waits and applies the user's choice.
  let device =
    !isGif && request.device && (await supports(request.device, codec))
      ? request.device
      : await chooseDevice(request.encoder, codec)
  let edit = { ...request, device, codec }
  let whole = plan(source, edit)
  const part = options.part
  const preview = previewAt != null
  const limit = Math.floor(edit.target * unitBytes(!!edit.useMiB))
  if (whole.copy && whole.valid && !part && !preview) {
    const original = await keepOriginal(file, source, whole, edit, output, signal, report, limit)
    if (original) return original
  }
  // Re-encode when the edit changes the clip, for previews, or when the copy came out too large.
  if (whole.copy) {
    edit = { ...edit, keepOriginal: false }
    whole = plan(source, edit)
  }
  let p = part ? plan(source, edit, sliceSpans(whole.spans, part.index, part.total)) : whole
  if (
    !p.valid ||
    whole.spans.length > maxCuts + 1 ||
    whole.spans.some(([a, b]) => a < 0 || b > source.duration + 0.001 || a >= b)
  )
    throw Error('Check the range, bitrate and file size.')
  const qualityMode = p.mode === 'quality'
  let fallback = false
  let basicGpu = false
  const sampleLen = clamp(Number(edit.sampleLength) || 5, 1, 60)
  let spans = p.spans
  if (preview) {
    spans = excerpt(p.spans, previewAt, sampleLen * (p.speed || 1))
  }
  const seconds = lengthOf(spans) / (p.speed || 1)
  // Audio-only passes never decode video, so they always use software inputs.
  const audioLayout = layoutSpans(file, spans)
  // NVENC exports of heavy sources also decode on the GPU, falling back to software on any error.
  // Previews decode on the CPU so the preview and its before.mp4 reference decode identically.
  let hwdec = isGif || preview ? null : gpuDecoder(source, device, lengthOf(spans), options.shared)
  let layout = hwdec ? layoutSpans(file, spans, hwdec) : audioLayout
  // Choose CPU presets from the whole export, so a preview matches the final encode.
  const workload = (p.outputW * p.outputH * p.frameRate * p.duration) / 1e6
  // Pass logs go in their own folder. Each encoder names its files differently.
  const logs = await mkdtemp(path.join(path.dirname(output), 'pass-'))
  const log = path.join(logs, 'pass')
  try {
    // Libass reads the captions from the working folder, which avoids escaping the user's paths.
    let assArg
    let captionsEmpty = false
    if (edit.captions && source.audio && p.tracks.length > 0) {
      const track = options.captionTrack || edit.captionTrack
      if (!track) throw Error('Download a speech model in Settings or turn off auto captions.')
      const cues = cuesForSpans(track.cues, spans, p.speed)
      captionsEmpty = !cues.length
      if (cues.length) {
        assArg = 'captions.ass'
        await writeFile(
          path.join(logs, assArg),
          formatAss(cues, track.speakers, edit.captionSettings, p, isGif),
          'utf8'
        )
      }
    }
    if (isGif) {
      let width = p.outputW
      let height = p.outputH
      let fps = p.frameRate
      let colors = 256
      for (let attempt = 0; attempt < 4; attempt++) {
        const label = attempt
          ? 'Fine-tuning the GIF'
          : preview
            ? 'Making your GIF preview'
            : 'Making your GIF'
        report(label, 0, `${width}×${height} · ${fps} fps`)
        await run(
          'ffmpeg',
          [
            ...base,
            ...audioLayout.inputs,
            '-filter_complex',
            gifFilters(audioLayout, p, source, height, width, fps, colors, assArg, edit, seconds),
            '-map',
            '[out]',
            '-loop',
            0,
            output,
          ],
          signal,
          (t) => report(label, clamp(t / Math.max(0.1, seconds), 0, 1), `${width}×${height} · ${fps} fps`),
          { cwd: logs }
        )
        const { size } = await stat(output)
        if (preview || size <= limit) {
          let beforeFile
          let beforeWidth
          let beforeHeight
          if (preview) {
            try {
              const beforeOutput = path.join(path.dirname(output), 'before.mp4')
              const { parts: bParts, streams: bStreams } = buildVideoSegments(audioLayout)
              const subOp = assArg ? `subtitles=${assArg},` : ''
              const extrasOps = subOp + fadeFilters(edit, seconds)
              if (extrasOps) {
                beforeWidth = width
                beforeHeight = height
              } else {
                ;({ beforeWidth, beforeHeight } = capBeforeSize(p.w, p.h, 1920, source.sar))
              }
              const graph = [
                ...bParts,
                `${bStreams.join('')}concat=n=${bStreams.length}:v=1:a=0[r0]`,
                `[r0]${retime(p.speed, fps)},crop=${p.w}:${p.h}:${p.x}:${p.y},scale=${beforeWidth}:${beforeHeight}:flags=bicubic,` +
                  `${source.hdr ? toneMap : ''}setsar=1,${extrasOps}format=yuv420p[before]`,
              ].join(';')
              await run(
                'ffmpeg',
                [
                  ...base,
                  ...audioLayout.inputs,
                  '-filter_complex',
                  graph,
                  '-map',
                  '[before]',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'ultrafast',
                  '-crf',
                  10,
                  '-g',
                  15,
                  '-bf',
                  0,
                  '-pix_fmt',
                  'yuv420p',
                  ...(source.hdr ? bt709Tags : []),
                  '-movflags',
                  '+faststart',
                  '-an',
                  beforeOutput,
                ],
                signal,
                undefined,
                { cwd: logs }
              )
              if ((await stat(beforeOutput)).size > 0) beforeFile = beforeOutput
            } catch (e) {
              if (signal?.aborted) throw e
            }
          }
          return {
            bytes: size,
            width,
            height,
            target: edit.target,
            rate: Math.round((size * 8) / Math.max(0.1, seconds) / 1000),
            spans,
            duration: seconds,
            codec,
            device: 'cpu',
            fallback: false,
            frameRate: fps,
            speed: p.speed,
            crop: { x: p.x, y: p.y, w: p.w, h: p.h },
            beforeFile,
            beforeWidth: beforeFile ? beforeWidth : undefined,
            beforeHeight: beforeFile ? beforeHeight : undefined,
            captionsEmpty,
          }
        }
        const ratioScale = Math.sqrt((limit * 0.85) / size)
        height = Math.max(2, Math.floor((height * Math.min(0.88, ratioScale)) / 2) * 2)
        width = Math.max(2, Math.round((height * p.outputW) / p.outputH / 2) * 2)
        fps = Math.min(fps, Math.max(6, Math.round(fps * (attempt >= 1 ? 0.8 : 0.9))))
        colors = attempt >= 2 ? 96 : attempt >= 1 ? 128 : 192
      }
      throw Error('This GIF is too big for the target size. Shorten the loop or raise the target.')
    }
    const container =
      info.ext === 'webm'
        ? ['-cues_to_front', 1]
        : ['-movflags', '+faststart', ...(codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
    const targetCh = p.sound
      ? info.audio === 'libopus'
        ? Math.min(p.maxChannels || 2, 2)
        : p.sound < 64
          ? 1
          : Math.min(p.maxChannels || 2, 2)
      : 0
    const loudnormStats =
      p.sound && edit.normalize ? await measureLoudness(audioLayout, p, edit, targetCh, signal) : null
    const encodeArgs = (encoder, rate, pass, sound, vOpts, target) => [
      ...base,
      ...layout.inputs,
      '-filter_complex',
      filters(layout, p, source, sound, pixelFormat(encoder), edit, assArg, targetCh, loudnormStats, seconds),
      '-map',
      '[out]',
      '-c:v',
      encoder,
      ...(qualityMode ? [] : ['-b:v', rate + 'k']),
      ...vOpts,
      ...(source.hdr ? bt709Tags : []),
      ...(pass ? ['-pass', pass, '-passlogfile', log] : []),
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      // Pass 1 keeps the audio branch so concat times every section exactly as in pass 2; otherwise
      // the frame counts differ and x264 abandons its stats. Its audio goes nowhere as cheap PCM.
      ...(sound
        ? pass === 1
          ? ['-map', '[audio]', '-c:a', 'pcm_s16le']
          : ['-map', '[audio]', '-c:a', info.audio, '-ac', targetCh, '-b:a', sound + 'k']
        : ['-an']),
      ...(pass === 1 ? ['-f', 'null', '-'] : [...container, target]),
    ]
    let rate = p.bitrate
    let hasPass1 = false
    let capped = false
    const switchToCpu = () => {
      device = 'cpu'
      fallback = true
      hasPass1 = false
      edit = { ...edit, device: 'cpu' }
      whole = plan(source, edit)
      const replanned = part ? plan(source, edit, sliceSpans(whole.spans, part.index, part.total)) : whole
      if (replanned.valid) {
        p = replanned
        rate = p.bitrate
      }
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const encoder = info[device]
      const passes = qualityMode || device !== 'cpu' ? [0] : hasPass1 && attempt > 0 ? [2] : [1, 2]
      try {
        for (const pass of passes) {
          const sound = p.sound
          const partTag = options.part ? ` · Part ${options.part.index + 1}/${options.part.total}` : ''
          const label = attempt
            ? 'Fine-tuning the size'
            : pass === 1
              ? 'Studying the motion'
              : preview
                ? 'Making your preview'
                : 'Compressing your video'
          const where = device === 'cpu' ? 'CPU' : 'GPU'
          const detail =
            (attempt
              ? 'Adjusting bitrate'
              : passes.length > 1
                ? `Pass ${pass} of 2 · ${where}`
                : (fallback ? 'Switched to CPU' : where) + (qualityMode ? ' · Quality' : ' encoding')) +
            partTag
          const totalPasses = qualityMode || device !== 'cpu' ? 1 : 2
          const update = (t) =>
            report(
              label,
              (Math.max(0, pass - 1) + clamp(t / Math.max(0.1, seconds), 0, 1)) / totalPasses,
              detail
            )
          update(0)
          const vOpts = videoOptions(encoder, rate, edit.slow, {
            pass,
            outputW: p.outputW,
            qualityMode,
            crf: p.crf,
            basicGpu,
            workload,
          })
          if (capped) vOpts.push('-maxrate', Math.round(rate * 1.5) + 'k', '-bufsize', rate * 2 + 'k')
          await run('ffmpeg', encodeArgs(encoder, rate, pass, sound, vOpts, output), signal, update, {
            cwd: logs,
          })
          if (pass === 1) hasPass1 = true
        }
      } catch (error) {
        if (signal?.aborted) throw error
        // GPU decoding can refuse an unusual stream. Retry the same encode with software decoding.
        if (hwdec) {
          hwdec = null
          layout = audioLayout
          hasPass1 = false
          attempt--
          continue
        }
        // Retry reusing-stats failure cleanly with both passes.
        if (device === 'cpu' && passes.length === 1 && passes[0] === 2 && hasPass1) {
          hasPass1 = false
          attempt--
          continue
        }
        // Retry NVENC and Quick Sync once without optional tuning flags before falling back to CPU.
        if (
          device !== 'cpu' &&
          /_(nvenc|qsv)$/.test(info[device]) &&
          !basicGpu &&
          isHardwareEncoderError(error)
        ) {
          basicGpu = true
          attempt--
          continue
        }
        // A GPU can refuse a size or run out of sessions. Re-plan and retry on the CPU.
        if (device !== 'cpu' && isHardwareEncoderError(error)) {
          switchToCpu()
          attempt--
          continue
        }
        throw error
      }
      let { size } = await stat(output)
      let result = await probe(output, signal)
      if (result.duration < seconds - Math.max(0.25, 2 / p.frameRate))
        throw Error('The video ended early. Check the source and trim points.')
      // Single-pass GPU encoders often undershoot. When a lot of the budget is left and the source
      // has more detail to give, spend it with one more fast pass and keep whichever file is better.
      if (!preview && !qualityMode && device !== 'cpu' && !edit.rate && size <= limit * 0.85) {
        const soundBytes = (p.sound || 0) * seconds * 125
        const videoBytes = size - soundBytes
        const actualKbps = (videoBytes * 8) / Math.max(0.1, seconds) / 1000
        const boosted = Math.floor(
          Math.min(rate * 1.6, (rate * (limit * 0.95 - soundBytes)) / Math.max(1, videoBytes))
        )
        if (videoBytes > 0 && actualKbps < p.rateCap * 0.9 && boosted > rate * 1.05) {
          const spare = path.join(logs, 'spare.' + info.ext)
          try {
            const vOpts = videoOptions(info[device], boosted, edit.slow, {
              outputW: p.outputW,
              basicGpu,
              workload,
            })
            await run(
              'ffmpeg',
              encodeArgs(info[device], boosted, 0, p.sound, vOpts, spare),
              signal,
              (t) => report('Using the spare space', clamp(t / Math.max(0.1, seconds), 0, 1), 'GPU encoding'),
              { cwd: logs }
            )
            const spareSize = (await stat(spare)).size
            const spareProbe = spareSize <= limit && spareSize > size ? await probe(spare, signal) : null
            if (spareProbe && spareProbe.duration >= seconds - Math.max(0.25, 2 / p.frameRate)) {
              await rename(spare, output)
              size = spareSize
              result = spareProbe
              rate = boosted
            }
          } catch (error) {
            if (signal?.aborted) throw error
          }
        }
      }
      if (preview || qualityMode || size <= limit) {
        let quality
        let beforeFile
        let beforeWidth
        let beforeHeight
        if (preview) {
          report('Measuring quality', 0.96, 'Comparing frames')
          const beforeOutput = path.join(path.dirname(output), 'before.mp4')
          const measured = await measureQuality(file, output, spans, p, source, signal, {
            assArg,
            edit,
            duration: seconds,
            cwd: logs,
            beforeOutput,
          })
          quality = measured.quality
          beforeFile = measured.beforeFile
          beforeWidth = measured.beforeWidth
          beforeHeight = measured.beforeHeight
        }
        return {
          bytes: size,
          width: result.width,
          height: result.height,
          target: edit.target,
          rate: qualityMode ? Math.round((size * 8) / Math.max(0.1, result.duration) / 1000) : rate,
          spans,
          duration: result.duration,
          codec,
          device,
          fallback,
          frameRate: p.frameRate,
          speed: p.speed,
          crop: { x: p.x, y: p.y, w: p.w, h: p.h },
          beforeFile,
          beforeWidth,
          beforeHeight,
          quality,
          captionsEmpty,
        }
      }
      // Take off the excess. When an encoder lands far above the rate it was given, as on a short, noisy
      // clip, that would take off too much. Hold x264 and x265 to the rate with a cap, and for the rest
      // scale the rate by the same share.
      const videoKbps = (bytes) => Math.max(0, (bytes * 8) / seconds / 1000 - (p.sound || 0))
      const got = videoKbps(size)
      const want = videoKbps(limit * 0.95)
      if (!capped && got > rate * 1.5 && /^libx26[45]$/.test(info[device])) {
        capped = true
        continue
      }
      rate = Math.floor(Math.max(rate - (got - want), (rate * want) / Math.max(1, got)))
      // Single-pass GPU encoders can miss a small target on a short, busy clip. Two CPU passes won't.
      if (device !== 'cpu' && (rate < 24 || attempt === 2)) {
        hwdec = null
        layout = audioLayout
        switchToCpu()
        attempt = -1
        continue
      }
      if (rate < 24) break
    }
    throw Error('This size is too tight. Shorten the clip, mute audio or raise the target.')
  } finally {
    await rm(logs, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

// The clip already fits and nothing changes its picture or sound, so copy the original streams.
// A trimmed copy starts at the keyframe before the trim; MP4 edit lists hide the extra frames.
async function keepOriginal(file, source, p, edit, output, signal, report, limit) {
  const [a, b] = p.spans[0]
  const trimmed = a > 0.05 || b < source.duration - 0.05
  const info = codecs[edit.codec]
  const label = 'Keeping the original'
  const detail = 'Already fits · no re-encoding'
  report(label, 0, detail)
  await run(
    'ffmpeg',
    [
      ...base,
      ...input,
      ...(trimmed ? ['-ss', a.toFixed(6), '-t', (b - a).toFixed(6)] : []),
      '-i',
      file,
      '-map',
      '0:V:0',
      ...(p.sound ? ['-map', `0:a:${p.tracks[0]}`] : ['-an']),
      '-c',
      'copy',
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      ...(info.ext === 'webm'
        ? ['-cues_to_front', 1]
        : ['-movflags', '+faststart', ...(edit.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]),
      output,
    ],
    signal,
    (t) => report(label, clamp(t / Math.max(0.1, b - a), 0, 1), detail)
  )
  const { size } = await stat(output)
  if (size > limit) {
    await rm(output, { force: true }).catch(() => {})
    return null
  }
  const result = await probe(output, signal)
  return {
    bytes: size,
    width: result.width,
    height: result.height,
    target: edit.target,
    rate: Math.round((size * 8) / Math.max(0.1, result.duration) / 1000),
    spans: p.spans,
    duration: result.duration,
    codec: edit.codec,
    device: 'cpu',
    fallback: false,
    copied: true,
    captionsEmpty: false,
  }
}

function normalizeTracks(source, trackOrTracks) {
  const available = source.audioTracks?.length || +!!source.audio
  if (!source.audio || available <= 0) return []
  const list = Array.isArray(trackOrTracks) ? trackOrTracks : [trackOrTracks ?? 0]
  return [...new Set(list)].filter((t) => Number.isInteger(t) && t >= 0 && t < available)
}

export async function scan(file, source, signal, report, trackOrTracks = 0) {
  const tracks = normalizeTracks(source, trackOrTracks)
  const audioArgs =
    tracks.length === 1
      ? ['-map', `0:a:${tracks[0]}`, '-af', 'silencedetect=n=-42dB:d=2']
      : tracks.length > 1
        ? [
            '-filter_complex',
            tracks.map((t, i) => `[0:a:${t}]aformat=channel_layouts=mono[a${i}]`).join(';') +
              ';' +
              tracks.map((_, i) => `[a${i}]`).join('') +
              `amix=inputs=${tracks.length}:duration=longest:normalize=0,silencedetect=n=-42dB:d=2[sa]`,
            '-map',
            '[sa]',
          ]
        : []
  const args = (hwaccel) => [
    ...base,
    ...input,
    ...(hwaccel ? ['-hwaccel', hwaccel] : []),
    '-skip_frame',
    'noref',
    '-i',
    file,
    '-map',
    '0:V:0',
    '-vf',
    'fps=5,scale=240:-2,freezedetect=n=-46dB:d=2',
    ...audioArgs,
    '-f',
    'null',
    '-',
  ]
  let results, open
  // Heavy sources decode with CUDA when an NVIDIA GPU is present, otherwise in software.
  const gpu = gpuDecoder(source, detection?.found.nvidia ? 'nvidia' : 'cpu')
  for (const hwdec of gpu ? [gpu, null] : [null]) {
    results = []
    open = { freeze: undefined, silence: undefined }
    try {
      await run('ffmpeg', args(hwdec), signal, (t) => report('Looking for downtime', t / source.duration), {
        onStderrLine: (line) => {
          for (const kind of ['freeze', 'silence']) {
            const match = line.match(new RegExp(kind + '_(start|end): ([0-9.]+)'))
            if (!match) continue
            const [, edge, value] = match
            if (edge === 'start') open[kind] = +value
            else if (open[kind] != null) {
              results.push({ start: open[kind], end: +value, kind })
              open[kind] = undefined
            }
          }
        },
      })
      break
    } catch (error) {
      if (signal?.aborted || !hwdec) throw error
    }
  }
  for (const kind of ['freeze', 'silence']) {
    if (open[kind] != null) results.push({ start: open[kind], end: source.duration, kind })
  }
  return results.sort((a, b) => a.start - b.start)
}

// Decode mono 8 kHz PCM once and cache 0.5s RMS windows + fine peak windows for waveform & highlights.
async function audioEnergy(file, source, trackOrTracks, signal) {
  const tracks = normalizeTracks(source, trackOrTracks)
  if (!tracks.length) return { peaks: [], rms: [] }
  const st = await stat(file).catch(() => ({ size: 0, mtimeMs: 0 }))
  const cacheKey = `${file}|${st.size}|${st.mtimeMs}|${tracks.join(',')}`
  if (energyCache.has(cacheKey)) return energyCache.get(cacheKey)

  const rmsWindow = 4000 // 0.5s @ 8 kHz
  const peakWindow = Math.max(1, Math.floor(Math.max(1, Math.round(source.duration * 8000)) / 2000))
  const audioArgs =
    tracks.length === 1
      ? ['-map', `0:a:${tracks[0]}`]
      : [
          '-filter_complex',
          tracks.map((t, i) => `[0:a:${t}]aformat=channel_layouts=mono[a${i}]`).join(';') +
            ';' +
            tracks.map((_, i) => `[a${i}]`).join('') +
            `amix=inputs=${tracks.length}:duration=longest:normalize=0[ma]`,
          '-map',
          '[ma]',
        ]
  const data = await new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-nostdin',
      '-v',
      'error',
      ...input,
      '-i',
      file,
      '-vn',
      '-sn',
      '-dn',
      ...audioArgs,
      '-ac',
      '1',
      '-ar',
      '8000',
      '-f',
      's16le',
      'pipe:1',
    ]
    const child = spawn(binaries.ffmpeg || 'ffmpeg', args, {
      signal,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const peaks = []
    const rms = []
    let rmsSumSq = 0,
      rmsCount = 0,
      peakMax = 0,
      peakCount = 0
    let stderr = ''
    let leftover = Buffer.alloc(0)
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-8000)
    })
    child.stdout.on('data', (chunk) => {
      const buf = leftover.length ? Buffer.concat([leftover, chunk]) : chunk
      const evenLen = buf.length - (buf.length % 2)
      leftover = evenLen < buf.length ? buf.subarray(evenLen) : Buffer.alloc(0)
      for (let i = 0; i < evenLen; i += 2) {
        const s = buf.readInt16LE(i) / 32768
        const a = Math.abs(s)
        if (a > peakMax) peakMax = a
        peakCount++
        if (peakCount >= peakWindow) {
          peaks.push(peakMax)
          peakMax = 0
          peakCount = 0
        }
        rmsSumSq += s * s
        rmsCount++
        if (rmsCount >= rmsWindow) {
          rms.push(Math.sqrt(rmsSumSq / rmsCount))
          rmsSumSq = 0
          rmsCount = 0
        }
      }
    })
    child.once('error', reject)
    child.once('close', (code) => {
      if (peakCount > 0) peaks.push(peakMax)
      if (rmsCount > 0) rms.push(Math.sqrt(rmsSumSq / rmsCount))
      if (code === 0) resolve({ peaks, rms })
      else reject(Error(stderr.trim().slice(-240) || 'Could not read audio levels.'))
    })
  })
  if (energyCache.size >= 4) energyCache.delete(energyCache.keys().next().value)
  energyCache.set(cacheKey, data)
  return data
}

export async function waveform(file, source, signal, trackOrTracks = 0, bins = 400) {
  const tracks = normalizeTracks(source, trackOrTracks)
  if (!tracks.length) return []
  const { peaks } = await audioEnergy(file, source, tracks, signal)
  if (!peaks.length) return []
  const targetBins = clamp(Math.round(bins), 40, 2000)
  const out = []
  for (let i = 0; i < targetBins; i++) {
    const from = Math.floor((i * peaks.length) / targetBins)
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / targetBins))
    let m = 0
    for (let j = from; j < to && j < peaks.length; j++) if (peaks[j] > m) m = peaks[j]
    out.push(m)
  }
  const max = out.reduce((m, v) => (v > m ? v : m), 0) || 1
  return out.map((v) => +(v / max).toFixed(3))
}

export async function highlights(file, source, signal, report, trackOrTracks = 0) {
  const tracks = normalizeTracks(source, trackOrTracks)
  if (!tracks.length) return []
  report?.('Looking for loud moments', 0.2, 'Scanning audio peaks')
  const step = 0.5
  const { rms } = await audioEnergy(file, source, tracks, signal)
  report?.('Looking for loud moments', 0.9)
  if (rms.length < 2) return []
  const toDb = (v) => (v > 0.00001 ? 20 * Math.log10(v) : -100)
  const dbs = rms.map(toDb)
  const active = dbs.filter((d) => d > -65).sort((a, b) => a - b)
  if (!active.length) return []
  const median = active[Math.floor(active.length * 0.5)]
  const p75 = active[Math.floor(active.length * 0.75)]
  const peakMax = active[active.length - 1]
  // Require meaningful contrast above the clip's typical volume so flat tracks return nothing.
  if (peakMax - median < 4) return []
  const threshold = Math.min(peakMax - 1, Math.max(median + 5, p75))
  const raw = []
  let start = null
  let peak = -100
  for (let i = 0; i < dbs.length; i++) {
    if (dbs[i] >= threshold) {
      if (start == null) {
        start = i * step
        peak = dbs[i]
      } else if (dbs[i] > peak) {
        peak = dbs[i]
      }
    } else if (start != null) {
      raw.push({ start, end: i * step, peak })
      start = null
      peak = -100
    }
  }
  if (start != null) raw.push({ start, end: source.duration, peak })
  // Merge moments that are close together, then add breathing room around each peak.
  const merged = []
  for (const r of raw) {
    const last = merged.at(-1)
    if (last && r.start - last.end <= 1.5) {
      last.end = r.end
      last.peak = Math.max(last.peak, r.peak)
    } else {
      merged.push({ ...r })
    }
  }
  const padded = merged.map((m) => ({
    start: clamp(m.start - 2, 0, source.duration),
    end: clamp(m.end + 2, 0, source.duration),
    peak: m.peak,
    db: Math.round(m.peak - median),
  }))
  // Keep top 8 loudest non-overlapping windows, sorted by time.
  const top = padded.sort((a, b) => b.peak - a.peak)
  const picked = []
  for (const c of top) {
    if (picked.length >= 8) break
    if (picked.some((p) => c.start < p.end && c.end > p.start)) continue
    picked.push(c)
  }
  return picked.sort((a, b) => a.start - b.start)
}
