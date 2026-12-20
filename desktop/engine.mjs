import { spawn } from 'node:child_process'
import { stat, rm, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { plan, excerpt, lengthOf, clamp, codecs, pickDevice, sliceSpans } from './plan.mjs'
import {
  captionLangSet,
  defaultCaptionSettings,
  formatSrt,
  parseSrt,
  sliceSrt,
  spanOffset,
} from './srt.mjs'

const input = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,webm,avi,mpeg,mpegts,asf,flv,ogg,dv,h264,hevc,mxf,rm,3gp,3g2,mj2,mp4,m4a,m4v,nut',
]
const base = ['-hide_banner', '-nostdin', '-y', '-nostats', '-progress', 'pipe:1']
const binaries = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
let detected
let detectedResult

// Point the engine at bundled binaries. Names alone fall back to the PATH.
export function configure(paths) {
  Object.assign(binaries, paths)
  detected = undefined
  detectedResult = undefined
}

function run(binary, args, signal, progress) {
  return new Promise((resolve, reject) => {
    const child = spawn(binaries[binary] || binary, args.map(String), {
      signal,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '',
      stderr = ''
    child.stdout.on('data', (chunk) => {
      if (!progress) stdout += chunk
      else for (const [, us] of String(chunk).matchAll(/out_time_us=(\d+)/g)) progress(Number(us) / 1e6)
    })
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-120000)
    })
    child.once('error', (e) =>
      reject(e.code === 'ENOENT' ? Error('Gullp! could not find FFmpeg. Reinstall Gullp! to restore it.') : e)
    )
    child.once('close', (code) =>
      code === 0
        ? resolve({ stdout, stderr })
        : reject(
            Error(
              stderr
                .split(/\r?\n/)
                .filter((s) => /error|failed|invalid|unsupported|denied|no space/i.test(s))
                .slice(0, 3)
                .join(' ')
                .slice(0, 350) || 'FFmpeg could not read or encode this video.'
            )
          )
    )
  })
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
const pixelFormat = (encoder) => (encoder.startsWith('lib') ? 'yuv420p' : 'nv12')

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
// can crash when many sessions start at once.
export function detect() {
  detected ??= (async () => {
    const found = {}
    const lanes = ['cpu', ...(hardwareFor[process.platform] || [])].map(async (device) => {
      for (const [codec, info] of Object.entries(codecs)) {
        if (codec === 'gif') continue
        const encoder = info[device]
        if (!encoder) continue
        if ((await works(encoder)) || (device !== 'cpu' && (await works(encoder))))
          (found[device] ??= []).push(codec)
      }
    })
    await Promise.all(lanes)
    detectedResult = found
    return found
  })()
  return detected
}

function ratio(s, fallback) {
  const [a, b] = String(s).split(/[:/]/).map(Number)
  return a / b > 0 && Number.isFinite(a / b) ? a / b : fallback
}
const playableVideo = ['h264', 'hevc', 'vp8', 'vp9', 'av1']
const playablePixFmts = ['yuv420p', 'yuvj420p', 'nv12', 'yuv420p10le', 'p010le']
const playableAudio = ['aac', 'opus', 'vorbis', 'mp3']
const mp4CopyAudio = ['aac', 'mp3', 'opus']
export async function probe(file, signal) {
  const { stdout } = await run(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', ...input, '-i', file],
    signal
  )
  const { streams, format } = JSON.parse(stdout)
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition.attached_pic)
  const audios = streams.filter((s) => s.codec_type === 'audio')
  const duration = Number(v?.duration) || Number(format.duration)
  if (!v || !Number.isFinite(duration) || duration <= 0 || !v.width || !v.height)
    throw Error('Choose a video with a readable duration.')
  const rotate = Math.abs(v.side_data_list?.find((d) => d.rotation != null)?.rotation || 0) % 180 === 90
  const sar = ratio(v.sample_aspect_ratio, 1)
  return {
    name: path.basename(file),
    bytes: Number(format.size),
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
    canRemux: ['h264', 'hevc'].includes(v.codec_name) && playablePixFmts.includes(v.pix_fmt),
    canCopyAudio: audios.every((a) => mp4CopyAudio.includes(a.codec_name)),
    proxy:
      !playableVideo.includes(v.codec_name) ||
      !/\.(mp4|mov|m4v|webm)$/i.test(file) ||
      audios.some((a) => !playableAudio.includes(a.codec_name)) ||
      !playablePixFmts.includes(v.pix_fmt),
    hdr: ['smpte2084', 'arib-std-b67'].includes(v.color_transfer),
  }
}

const toneMap =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,'
// Keep every audio track so the editor can switch between them.
const copyAllAudio = ['-map', '0:a?', '-c:a', 'copy']
const encodeAllAudio = ['-map', '0:a?', '-c:a', 'aac', '-ac', 2]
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
  let audioArgs = source.canCopyAudio && !forceEncode ? copyAllAudio : encodeAllAudio
  // Keep the source video bitstream for H.264/HEVC in non-native containers.
  if (source.canRemux && !forceEncode) {
    try {
      const videoTag = source.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []
      await run(
        'ffmpeg',
        [...base, ...input, '-i', file, '-map', '0:V:0', '-c:v', 'copy', ...videoTag, ...audioArgs, output],
        signal,
        (t) => report('Preparing playback', t / source.duration)
      )
      return
    } catch (error) {
      if (signal?.aborted) throw error
      audioArgs = encodeAllAudio
    }
  }
  const scaleFilter =
    (source.hdr ? toneMap : '') +
    "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
  const gpuDevice = detectedResult ? pickDevice('auto', 'h264', detectedResult) : 'cpu'
  const encoders = gpuDevice !== 'cpu' ? [codecs.h264[gpuDevice], 'libx264'] : ['libx264']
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
          '-fpsmax',
          30,
          ...audioArgs,
          output,
        ],
        signal,
        (t) => report('Preparing playback', t / source.duration)
      )
      return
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
const filterPath = (file) => file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")

function trackVolume(edit, track) {
  const pct = edit?.trackVolumes?.[track]
  if (pct == null || !Number.isFinite(Number(pct))) return 1
  return clamp(Number(pct) / 100, 0, 4)
}

function audioFilterChain(edit, p, mixed) {
  const ops = []
  if (mixed) ops.push('alimiter=limit=0.95:level=0')
  if (p.speed && p.speed !== 1) ops.push(`atempo=${p.speed}`)
  if (edit?.denoise) ops.push('afftdn=nf=-25')
  if (edit?.normalize) ops.push('loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000')
  return ops
}

// Build libass force_style string from the user's caption style preferences.
export function subtitleStyle(captionSettings, p, isGif = false) {
  const cfg = { ...defaultCaptionSettings, ...(captionSettings || {}) }
  const portrait = p && p.outputH > p.outputW
  const baseSizes = portrait ? { small: 11, medium: 14, large: 18 } : { small: 14, medium: 18, large: 24 }
  const fontSize = baseSizes[cfg.size] || baseSizes.medium
  const alignment = cfg.position === 'top' ? 8 : cfg.position === 'center' ? 5 : 2
  const marginV = cfg.position === 'center' ? 0 : isGif ? 16 : 22
  if (cfg.preset === 'bold') {
    return (
      `FontName=Arial,FontSize=${fontSize},Bold=-1,Alignment=${alignment},MarginV=${marginV},` +
      `PrimaryColour=&H0038C2FF,OutlineColour=&H00000000,BorderStyle=1,Outline=2.5,Shadow=1`
    )
  }
  if (cfg.preset === 'box') {
    return (
      `FontName=Arial,FontSize=${fontSize},Alignment=${alignment},MarginV=${marginV},` +
      `PrimaryColour=&H00FFFFFF,OutlineColour=&H99000000,BackColour=&H99000000,BorderStyle=3,Outline=5,Shadow=0`
    )
  }
  return (
    `FontName=Arial,FontSize=${fontSize},Alignment=${alignment},MarginV=${marginV},` +
    `PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1`
  )
}

// Assemble each kept range independently, with audio padded to its video duration and tracks mixed.
function filters(spans, p, source, sound, format, edit, srtFile) {
  const parts = [],
    streams = []
  const mixed = p.tracks.length > 1
  spans.forEach(([a, b], i) => {
    parts.push(`[${i}:V:0]setpts=PTS-STARTPTS,trim=duration=${b - a}[v${i}]`)
    streams.push(`[v${i}]`)
    if (sound) {
      p.tracks.forEach((track, j) => {
        const vol = trackVolume(edit, track)
        const volOp = Math.abs(vol - 1) > 0.005 ? `,volume=${vol.toFixed(3)}` : ''
        parts.push(
          `[${i}:a:${track}]aresample=async=1:first_pts=0,apad,atrim=duration=${b - a},asetpts=PTS-STARTPTS${volOp}` +
            (mixed ? `[a${i}t${j}]` : `[a${i}]`)
        )
      })
      if (mixed)
        parts.push(
          p.tracks.map((_, j) => `[a${i}t${j}]`).join('') +
            `amix=inputs=${p.tracks.length}:duration=first:normalize=0[a${i}]`
        )
      streams.push(`[a${i}]`)
    }
  })
  const postAudio = sound ? audioFilterChain(edit, p, mixed) : []
  parts.push(
    streams.join('') +
      `concat=n=${spans.length}:v=1:a=${+!!sound}[joined]` +
      (sound ? (postAudio.length ? '[rawaudio]' : '[audio]') : '')
  )
  if (sound && postAudio.length) parts.push(`[rawaudio]${postAudio.join(',')}[audio]`)
  const speedOp = p.speed && p.speed !== 1 ? `setpts=PTS/${p.speed},` : ''
  const subOp = srtFile
    ? `subtitles='${filterPath(srtFile)}':force_style='${subtitleStyle(edit?.captionSettings, p, false)}',`
    : ''
  parts.push(
    `[joined]${speedOp}fps=${p.frameRate},crop=${p.w}:${p.h}:${p.x}:${p.y},` +
      (source.hdr ? toneMap : '') +
      `scale=${p.outputW}:${p.outputH}:flags=lanczos,setsar=1,${subOp}format=${format}[out]`
  )
  return parts.join(';')
}

function gifFilters(spans, p, source, height, width, fps, colors, srtFile, edit) {
  const parts = [],
    streams = []
  spans.forEach(([a, b], i) => {
    parts.push(`[${i}:V:0]setpts=PTS-STARTPTS,trim=duration=${b - a}[v${i}]`)
    streams.push(`[v${i}]`)
  })
  parts.push(streams.join('') + `concat=n=${spans.length}:v=1:a=0[joined]`)
  const speedOp = p.speed && p.speed !== 1 ? `setpts=PTS/${p.speed},` : ''
  const subOp = srtFile
    ? `subtitles='${filterPath(srtFile)}':force_style='${subtitleStyle(edit?.captionSettings, { ...p, outputW: width, outputH: height }, true)}',`
    : ''
  parts.push(
    `[joined]${speedOp}fps=${fps},crop=${p.w}:${p.h}:${p.x}:${p.y},` +
      (source.hdr ? toneMap : '') +
      `scale=${width}:${height}:flags=lanczos,setsar=1,${subOp}split[s0][s1];` +
      `[s0]palettegen=max_colors=${colors}:stats_mode=diff[pal];` +
      `[s1][pal]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[out]`
  )
  return parts.join(';')
}

async function transcribe(inputs, spans, p, edit, modelPath, srtPath, signal, report, modelLabel) {
  const parts = [],
    streams = []
  const mixed = p.tracks.length > 1
  spans.forEach(([a, b], i) => {
    p.tracks.forEach((track, j) => {
      const vol = trackVolume(edit, track)
      const volOp = Math.abs(vol - 1) > 0.005 ? `,volume=${vol.toFixed(3)}` : ''
      parts.push(
        `[${i}:a:${track}]aresample=async=1:first_pts=0,apad,atrim=duration=${b - a},asetpts=PTS-STARTPTS${volOp}` +
          (mixed ? `[a${i}t${j}]` : `[a${i}]`)
      )
    })
    if (mixed)
      parts.push(
        p.tracks.map((_, j) => `[a${i}t${j}]`).join('') +
          `amix=inputs=${p.tracks.length}:duration=first:normalize=0[a${i}]`
      )
    streams.push(`[a${i}]`)
  })
  const ops = []
  if (mixed) ops.push('alimiter=limit=0.95:level=0')
  if (p.speed && p.speed !== 1) ops.push(`atempo=${p.speed}`)
  if (edit.denoise) ops.push('afftdn=nf=-25')
  const lang = captionLangSet.has(edit?.captionSettings?.language) ? edit.captionSettings.language : 'auto'
  ops.push(
    `whisper=model='${filterPath(modelPath)}':language=${lang}:destination='${filterPath(srtPath)}':format=srt:use_gpu=false`
  )
  parts.push(streams.join('') + `concat=n=${spans.length}:v=0:a=1[joined]`)
  parts.push(`[joined]${ops.join(',')}[out]`)
  const seconds = lengthOf(spans) / (p.speed || 1)
  const label = modelLabel || 'Whisper'
  await run(
    'ffmpeg',
    [...base, ...inputs, '-filter_complex', parts.join(';'), '-map', '[out]', '-f', 'null', '-'],
    signal,
    (t) => report('Transcribing speech', clamp(t / Math.max(0.1, seconds), 0, 1), `${label} · local`)
  )
  const text = await readFile(srtPath, 'utf8').catch(() => '')
  return parseSrt(text)
}

export async function transcribeCues(file, source, request, modelPath, signal, report, modelLabel) {
  const edit = { ...request }
  const p = plan(source, edit)
  if (!source.audio || !p.tracks.length || !p.spans.length) return []
  const inputs = p.spans.flatMap(([a, b]) => [
    ...input,
    '-ss',
    a.toFixed(6),
    '-t',
    (b - a).toFixed(6),
    '-threads',
    Math.min(6, Math.ceil(16 / p.spans.length)),
    '-i',
    file,
  ])
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gullp-srt-'))
  try {
    const srtPath = path.join(dir, 'captions.srt')
    return await transcribe(inputs, p.spans, p, edit, modelPath, srtPath, signal, report, modelLabel)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

async function measureQuality(sourceFile, encodedFile, spans, p, source, signal) {
  try {
    const inputs = spans.flatMap(([a, b]) => [
      ...input,
      '-ss',
      a.toFixed(6),
      '-t',
      (b - a).toFixed(6),
      '-i',
      sourceFile,
    ])
    const speedOp = p.speed && p.speed !== 1 ? `setpts=PTS/${p.speed},` : ''
    const refParts = spans.map(([a, b], i) => `[${i}:V:0]setpts=PTS-STARTPTS,trim=duration=${b - a}[v${i}]`)
    const refConcat = spans.map((_, i) => `[v${i}]`).join('') + `concat=n=${spans.length}:v=1:a=0`
    const distIdx = spans.length
    const refW = Math.max(2, Math.floor(Math.min(p.w, 1280) / 2) * 2)
    const refH = Math.max(2, Math.floor((refW * p.h) / p.w / 2) * 2)
    const graph = (metric) =>
      [
        ...refParts,
        `${refConcat}[r0]`,
        `[r0]${speedOp}fps=${p.frameRate},crop=${p.w}:${p.h}:${p.x}:${p.y},` +
          (source.hdr ? toneMap : '') +
          `scale=${refW}:${refH}:flags=bicubic,setsar=1,format=yuv420p[ref]`,
        `[${distIdx}:V:0]fps=${p.frameRate},scale=${refW}:${refH}:flags=bicubic,setsar=1,format=yuv420p[dist]`,
        `[dist][ref]${metric}`,
      ].join(';')
    const allInputs = [...inputs, '-i', encodedFile]
    try {
      const { stderr } = await run(
        'ffmpeg',
        [...base, ...allInputs, '-filter_complex', graph('libvmaf=n_subsample=5'), '-f', 'null', '-'],
        signal || AbortSignal.timeout(25000)
      )
      const match = stderr.match(/VMAF score:\s*([\d.]+)/)
      if (match) return { score: Math.round(clamp(Number(match[1]), 0, 100)), metric: 'VMAF' }
    } catch (e) {
      if (signal?.aborted) throw e
    }
    const { stderr } = await run(
      'ffmpeg',
      [...base, ...allInputs, '-filter_complex', graph('ssim'), '-f', 'null', '-'],
      signal || AbortSignal.timeout(20000)
    )
    const match = stderr.match(/All:([\d.]+)/)
    if (match) {
      const ssim = Number(match[1])
      const score = Math.round(clamp(((ssim - 0.5) / 0.5) * 100, 0, 100))
      return { score, metric: 'SSIM' }
    }
  } catch (e) {
    if (signal?.aborted) throw e
  }
  return undefined
}

// Rate control per encoder family. CPU encoders run two passes. Hardware encoders run one.
function videoOptions(encoder, rate, slow) {
  const k = (n) => Math.round(rate * n) + 'k'
  if (encoder === 'libx264') return ['-preset', slow ? 'medium' : 'veryfast']
  if (encoder === 'libx265') return ['-preset', slow ? 'medium' : 'fast', '-x265-params', 'log-level=error']
  if (encoder === 'libsvtav1') return ['-preset', slow ? 6 : 9]
  if (encoder === 'libvpx-vp9')
    return ['-deadline', 'good', '-cpu-used', slow ? 2 : 5, '-row-mt', 1, '-tile-columns', 2]
  if (encoder.endsWith('_nvenc'))
    return ['-preset', slow ? 'p7' : 'p5', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres'].concat([
      '-maxrate',
      k(2),
      '-bufsize',
      k(2),
      '-spatial-aq',
      1,
    ])
  if (encoder.endsWith('_qsv'))
    return ['-preset', slow ? 'veryslow' : 'medium', '-maxrate', k(1.5), '-bufsize', k(2)]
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
  if (encoder.endsWith('_mf')) return ['-rate_control', 'u_vbr', '-hw_encoding', 1]
  return []
}

export async function encode(file, source, request, output, previewAt, signal, report, options = {}) {
  const codec = codecs[request.codec] ? request.codec : 'h264'
  const info = codecs[codec]
  const isGif = codec === 'gif'
  // The editor may ask before hardware detection finishes. Then the engine waits and applies the user's choice.
  const available = isGif ? { cpu: ['gif'] } : await detect()
  const usable = (d) => !!d && !!available[d]?.includes(codec)
  let device = isGif
    ? 'cpu'
    : usable(request.device)
      ? request.device
      : pickDevice(request.encoder, codec, available)
  const edit = { ...request, device, codec }
  const whole = plan(source, edit)
  const part = options.part
  const p = part ? plan(source, edit, sliceSpans(whole.spans, part.index, part.total)) : whole
  if (
    !p.valid ||
    whole.spans.length > 16 ||
    whole.spans.some(([a, b]) => a < 0 || b > source.duration + 0.001 || a >= b)
  )
    throw Error('Check the range, bitrate and file size.')
  let fallback = false
  const preview = previewAt != null
  let spans = p.spans
  if (preview) {
    spans = excerpt(p.spans, previewAt, (edit.sampleLength || 5) * (p.speed || 1))
  }
  const seconds = lengthOf(spans) / (p.speed || 1)
  const inputs = spans.flatMap(([a, b]) => [
    ...input,
    '-ss',
    a.toFixed(6),
    '-t',
    (b - a).toFixed(6),
    '-threads',
    Math.min(6, Math.ceil(16 / spans.length)),
    '-i',
    file,
  ])
  const limit = Math.floor(edit.target * 1e6)
  // Pass logs go in their own folder. Each encoder names its files differently.
  const logs = await mkdtemp(path.join(path.dirname(output), 'pass-'))
  const log = path.join(logs, 'pass')
  try {
    let srtFile
    let captionsEmpty = false
    let usedCues
    if (edit.captions && source.audio && p.tracks.length > 0) {
      const provided = Array.isArray(options.captionCues)
        ? options.captionCues
        : Array.isArray(edit.captionCues)
          ? edit.captionCues
          : undefined
      const srtPath = path.join(logs, 'captions.srt')
      if (provided) {
        let localCues = provided
        if (part && part.total > 1) {
          const partOffset = (lengthOf(whole.spans) / part.total) * part.index / (p.speed || 1)
          localCues = sliceSrt(provided, partOffset, partOffset + seconds)
        } else if (preview && spans.length) {
          const prevOffset = spanOffset(whole.spans, spans[0][0]) / (p.speed || 1)
          localCues = sliceSrt(provided, prevOffset, prevOffset + seconds)
        }
        if (localCues.length) {
          const content = formatSrt(localCues)
          if (content) {
            await writeFile(srtPath, content, 'utf8')
            srtFile = srtPath
          } else captionsEmpty = true
        } else {
          captionsEmpty = true
        }
        usedCues = provided
      } else {
        if (!options.captionModel)
          throw Error('Download the speech model in Settings or turn off auto captions.')
        const cues = await transcribe(
          inputs,
          spans,
          p,
          edit,
          options.captionModel,
          srtPath,
          signal,
          report,
          options.captionModelLabel
        )
        if (cues.length) {
          srtFile = srtPath
          usedCues = cues
        } else {
          captionsEmpty = true
          usedCues = []
        }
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
            ...inputs,
            '-filter_complex',
            gifFilters(spans, p, source, height, width, fps, colors, srtFile, edit),
            '-map',
            '[out]',
            '-loop',
            0,
            output,
          ],
          signal,
          (t) => report(label, clamp(t / Math.max(0.1, seconds), 0, 1), `${width}×${height} · ${fps} fps`)
        )
        const { size } = await stat(output)
        if (preview || size <= limit) {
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
            captionsEmpty,
            captionCues: usedCues,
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
    let rate = p.bitrate
    for (let attempt = 0; attempt < 3; attempt++) {
      const encoder = info[device]
      const passes = device === 'cpu' ? [1, 2] : [0]
      try {
        for (const pass of passes) {
          const sound = pass !== 1 && p.sound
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
                : (fallback ? 'Switched to CPU' : where) + ' encoding') + partTag
          const update = (t) =>
            report(
              label,
              (Math.max(0, pass - 1) + clamp(t / Math.max(0.1, seconds), 0, 1)) / passes.length,
              detail
            )
          update(0)
          await run(
            'ffmpeg',
            [
              ...base,
              ...inputs,
              '-filter_complex',
              filters(spans, p, source, sound, pixelFormat(encoder), edit, srtFile),
              '-map',
              '[out]',
              '-c:v',
              encoder,
              '-b:v',
              rate + 'k',
              ...videoOptions(encoder, rate, edit.slow),
              ...(pass ? ['-pass', pass, '-passlogfile', log] : []),
              '-map_metadata',
              '-1',
              '-map_chapters',
              '-1',
              ...(sound
                ? ['-map', '[audio]', '-c:a', info.audio, '-ac', sound < 64 ? 1 : 2, '-b:a', sound + 'k']
                : ['-an']),
              ...(pass === 1 ? ['-f', 'null', '-'] : [...container, output]),
            ],
            signal,
            update
          )
        }
      } catch (error) {
        // A GPU can refuse a size or run out of sessions. Retry the same attempt on the CPU.
        if (signal?.aborted || device === 'cpu') throw error
        device = 'cpu'
        fallback = true
        attempt--
        continue
      }
      const { size } = await stat(output)
      const result = await probe(output, signal)
      if (result.duration < seconds - Math.max(0.25, 2 / p.frameRate))
        throw Error('The video ended early. Check the source and trim points.')
      if (preview || size <= limit) {
        let quality
        if (preview) {
          report('Measuring quality', 0.96, 'Comparing frames')
          quality = await measureQuality(file, output, spans, p, source, signal)
        }
        return {
          bytes: size,
          width: result.width,
          height: result.height,
          target: edit.target,
          rate,
          spans,
          duration: result.duration,
          codec,
          device,
          fallback,
          quality,
          captionsEmpty,
          captionCues: usedCues,
        }
      }
      rate = Math.floor(rate - ((size - limit * 0.95) * 8) / seconds / 1000)
      if (rate < 24) break
    }
    throw Error('This size is too tight. Shorten the clip, mute audio or raise the target.')
  } finally {
    await rm(logs, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

export async function scan(file, source, signal, report, track = 0) {
  const audio = source.audio && track < (source.audioTracks?.length || 1)
  const args = [
    ...base,
    ...input,
    '-i',
    file,
    '-map',
    '0:V:0',
    '-vf',
    'fps=5,scale=240:-2,freezedetect=n=-46dB:d=2',
    ...(audio ? ['-map', `0:a:${track}`, '-af', 'silencedetect=n=-42dB:d=2'] : []),
    '-f',
    'null',
    '-',
  ]
  const { stderr } = await run('ffmpeg', args, signal, (t) =>
    report('Looking for downtime', t / source.duration)
  )
  const results = []
  for (const kind of ['freeze', 'silence']) {
    let start
    for (const [, edge, value] of stderr.matchAll(new RegExp(kind + '_(start|end): ([0-9.]+)', 'g'))) {
      if (edge === 'start') start = +value
      else if (start != null) {
        results.push({ start, end: +value, kind })
        start = undefined
      }
    }
    if (start != null) results.push({ start, end: source.duration, kind })
  }
  return results.sort((a, b) => a.start - b.start)
}

// Decode mono 8 kHz PCM and return peak/RMS energy per window (captures full voice & SFX range).
function audioEnergy(file, source, track, windowSamples, signal) {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-nostdin',
      '-v',
      'error',
      ...input,
      '-i',
      file,
      '-map',
      `0:a:${track}`,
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
    let sumSq = 0
    let maxAbs = 0
    let count = 0
    let leftover = Buffer.alloc(0)
    child.stdout.on('data', (chunk) => {
      const data = leftover.length ? Buffer.concat([leftover, chunk]) : chunk
      const evenLen = data.length - (data.length % 2)
      leftover = evenLen < data.length ? data.subarray(evenLen) : Buffer.alloc(0)
      for (let i = 0; i < evenLen; i += 2) {
        const s = data.readInt16LE(i) / 32768
        const a = Math.abs(s)
        if (a > maxAbs) maxAbs = a
        sumSq += s * s
        count++
        if (count >= windowSamples) {
          peaks.push(maxAbs)
          rms.push(Math.sqrt(sumSq / count))
          sumSq = 0
          maxAbs = 0
          count = 0
        }
      }
    })
    child.once('error', reject)
    child.once('close', (code) => {
      if (count > 0) {
        peaks.push(maxAbs)
        rms.push(Math.sqrt(sumSq / count))
      }
      if (code === 0) resolve({ peaks, rms })
      else reject(Error('Could not read audio levels.'))
    })
  })
}

export async function waveform(file, source, signal, track = 0, bins = 400) {
  if (!source.audio || track >= (source.audioTracks?.length || 1)) return []
  const totalSamples = Math.max(1, Math.round(source.duration * 8000))
  const windowSamples = Math.max(1, Math.floor(totalSamples / clamp(bins, 40, 2000)))
  const { peaks } = await audioEnergy(file, source, track, windowSamples, signal)
  const max = peaks.reduce((m, v) => (v > m ? v : m), 0) || 1
  return peaks.map((v) => +(v / max).toFixed(3))
}

export async function highlights(file, source, signal, report, track = 0) {
  if (!source.audio || track >= (source.audioTracks?.length || 1)) return []
  report?.('Looking for loud moments', 0.2, 'Scanning audio peaks')
  const step = 0.5
  const { rms } = await audioEnergy(file, source, track, 4000, signal)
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
