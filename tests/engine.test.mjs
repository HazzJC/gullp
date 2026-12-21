import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  probe,
  encode,
  scan,
  proxy,
  configure,
  detect,
  waveform,
  highlights,
  subtitleStyle,
  filterPath,
} from '../desktop/engine.mjs'
import { kept, excerpt, plan, pickDevice, sliceSpans, splitCount } from '../desktop/plan.mjs'
import { parseSrt, formatSrt, scaleCues, sliceSrt, spanOffset } from '../desktop/srt.mjs'

// Use the bundled FFmpeg when it has been downloaded, like the app does.
const exe = process.platform === 'win32' ? '.exe' : ''
const vendor = fileURLToPath(
  new URL(`../vendor/ffmpeg/${process.platform}-${process.arch}/`, import.meta.url)
)
const ffmpeg = existsSync(vendor + 'ffmpeg' + exe) ? vendor + 'ffmpeg' + exe : 'ffmpeg'
if (ffmpeg !== 'ffmpeg') configure({ ffmpeg, ffprobe: vendor + 'ffprobe' + exe })

const base = { width: 1920, height: 1080, sar: 1, fps: 60, bytes: 90e6, duration: 90, audio: true }
const edit = { start: 0, end: 90, cuts: [], crop: { x: 0, y: 0, w: 1, h: 1 }, target: 10 }
const ignore = () => {}
const generate = (...args) =>
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', ...args], { windowsHide: true })
const spawnText = (args) => spawnSync(ffmpeg, args, { encoding: 'utf8', windowsHide: true }).stderr
const fixture = async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gullp test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return (name) => path.join(dir, name)
}

test('trim, combined cuts, playhead in a gap and preview near the end', () => {
  const spans = kept(2, 22, [
    [17, 19],
    [0, 1],
    [6, 10],
    [9, 12],
    [20, 24],
  ])
  assert.deepEqual(spans, [
    [2, 6],
    [12, 17],
    [19, 20],
  ])
  assert.deepEqual(excerpt(spans, 8, 3), [[12, 15]])
  assert.deepEqual(excerpt(spans, 20, 4), [
    [14, 17],
    [19, 20],
  ])
  assert.deepEqual(excerpt(spans, 5, 5), [
    [5, 6],
    [12, 16],
  ])
  assert.deepEqual(kept(0, 2, [[0, 2]]), [])
})
test('budget responds to audio, duration, frame rate, crop and manual settings', () => {
  const p = plan(base, edit)
  assert.ok(p.valid && p.estimate < 10 && p.estimate > 9)
  assert.equal(p.frameRate, 30)
  assert.ok(plan(base, { ...edit, muted: true }).bitrate > p.bitrate)
  assert.ok(plan(base, { ...edit, end: 20 }).outputH > p.outputH)
  assert.equal(plan(base, { ...edit, height: 720 }).outputW, 1280)
  assert.equal(plan(base, { ...edit, rate: 99999 }).valid, false)
  assert.equal(plan(base, { ...edit, target: 0.1 }).valid, false)
  assert.equal(plan(base, { ...edit, cuts: [[0, 90]] }).valid, false)
  const portrait = plan(base, { ...edit, crop: { x: 0.25, y: 0.1, w: 0.25, h: 0.8 } })
  assert.ok(portrait.outputW < portrait.outputH && portrait.outputW % 2 === 0 && portrait.outputH % 2 === 0)
})
test('two-pass MP4 respects size and cut duration with real audio', async (t) => {
  const file = await fixture(t),
    input = file('video with sound.mkv')
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x360:rate=25:duration=8',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=510:duration=8',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    input
  )
  const s = await probe(input)
  const e = {
    ...edit,
    start: 0.4,
    end: 7.6,
    target: 0.23,
    cuts: [
      [1.6, 3.1],
      [5, 6.2],
    ],
    crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
    sampleLength: 3,
    device: 'cpu',
  }
  const progress = []
  const r = await encode(input, s, e, file('small.mp4'), null, undefined, (_, n) => progress.push(n))
  const out = await probe(file('small.mp4'))
  assert.equal(out.codec, 'h264')
  assert.ok(out.audio && out.width < out.height && r.bytes <= 230000 && Math.abs(r.duration - 4.5) < 0.1)
  assert.ok(progress.some((n) => n >= 0.5))
  const preview = await encode(input, s, { ...e, muted: true }, file('preview.mp4'), 1, undefined, ignore)
  assert.ok(Math.abs(preview.duration - 3) < 0.1)
  assert.equal((await probe(file('preview.mp4'))).audio, false)
  assert.equal(preview.spans.length, 3)
})
test('AVI, MOV and WebM open, including files without audio', async (t) => {
  const file = await fixture(t)
  for (const [ext, codec] of [
    ['avi', 'mpeg4'],
    ['mov', 'libx264'],
    ['webm', 'libvpx-vp9'],
  ]) {
    const input = file('clip.' + ext)
    generate('-f', 'lavfi', '-i', 'testsrc2=s=256x144:d=1.5:r=24', '-c:v', codec, input)
    const s = await probe(input)
    assert.equal(s.audio, false)
    if (s.proxy) await proxy(input, s, file('playback.mp4'), undefined, ignore)
    await encode(input, s, { ...edit, end: s.duration }, file(ext + '.mp4'), null, undefined, ignore)
    assert.equal((await probe(file(ext + '.mp4'))).audio, false)
  }
})
test('detects frozen frames and silence without automatically cutting', async (t) => {
  const file = await fixture(t),
    input = file('still.mp4')
  generate(
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=320x180:d=4',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=d=4',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    input
  )
  const s = await probe(input)
  const found = await scan(input, s, undefined, ignore)
  for (const kind of ['freeze', 'silence'])
    assert.ok(found.some((r) => r.kind === kind && r.end - r.start >= 3.9))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(probe(input, controller.signal), { name: 'AbortError' })
})

test('codec efficiency, hardware margin, track selection and device choice', () => {
  const h264 = plan(base, edit)
  const av1 = plan(base, { ...edit, codec: 'av1' })
  assert.ok(av1.outputH >= h264.outputH && av1.efficiency < h264.efficiency)
  const gpu = plan(base, { ...edit, device: 'nvidia' })
  assert.ok(gpu.bitrate < h264.bitrate && gpu.estimate < 10)
  const multi = { ...base, audioTracks: [{}, {}, {}] }
  assert.deepEqual(plan(multi, { ...edit, tracks: [2, 0, 9, 2] }).tracks, [2, 0])
  assert.equal(plan(multi, { ...edit, tracks: [] }).sound, 0)
  assert.ok(plan(multi, { ...edit, tracks: [] }).bitrate > h264.bitrate)
  const found = { cpu: ['h264', 'av1'], intel: ['h264'], nvidia: ['h264', 'av1'] }
  assert.equal(pickDevice('auto', 'h264', found), 'nvidia')
  assert.equal(pickDevice('intel', 'av1', found), 'cpu')
  assert.equal(pickDevice('auto', 'vp9', found), 'cpu')
  assert.equal(pickDevice('cpu', 'h264', found), 'cpu')
})
test('HEVC, AV1 and VP9 on the CPU, with Opus audio in WebM', async (t) => {
  const file = await fixture(t),
    input = file('source.mp4')
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=480x270:r=24:d=3',
    '-f',
    'lavfi',
    '-i',
    'sine=d=3',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    input
  )
  const s = await probe(input)
  for (const [codec, ext, audio] of [
    ['hevc', 'mp4', 'aac'],
    ['av1', 'mp4', 'aac'],
    ['vp9', 'webm', 'opus'],
  ]) {
    const out = file(codec + '.' + ext)
    const r = await encode(
      input,
      s,
      { ...edit, end: 3, target: 0.3, codec, device: 'cpu' },
      out,
      null,
      undefined,
      ignore
    )
    const o = await probe(out)
    assert.equal(o.codec, codec)
    assert.equal(o.audioTracks[0].codec, audio)
    assert.ok(r.bytes <= 300000 && r.device === 'cpu' && !r.fallback)
  }
})
test('mixes selected audio tracks and keeps every track in playback copies', async (t) => {
  const file = await fixture(t),
    input = file('obs.mkv')
  generate(
    ...['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=300:d=4'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=1200:d=4', '-map', '0', '-map', '1', '-map', '2'],
    ...[
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-metadata:s:a:0',
      'title=Game',
      '-metadata:s:a:1',
      'title=Mic',
      input,
    ]
  )
  const s = await probe(input)
  assert.deepEqual(
    s.audioTracks.map((a) => a.title),
    ['Game', 'Mic']
  )
  assert.ok(s.proxy)
  await proxy(input, s, file('playback.mp4'), undefined, ignore)
  assert.equal((await probe(file('playback.mp4'))).audioTracks.length, 2)
  const mean = (out, frequency) => {
    const result = spawnText([
      '-hide_banner',
      '-i',
      out,
      '-af',
      `bandpass=f=${frequency}:w=60,volumedetect`,
      '-f',
      'null',
      '-',
    ])
    return Number(result.match(/mean_volume: (-?[\d.]+)/)[1])
  }
  for (const [tracks, low, high] of [
    [[0, 1], true, true],
    [[1], false, true],
  ]) {
    const out = file(tracks.join('') + '.mp4')
    await encode(input, s, { ...edit, end: 4, target: 0.5, tracks }, out, null, undefined, ignore)
    assert.equal((await probe(out)).audioTracks.length, 1)
    assert.equal(mean(out, 300) > -40, low, 'game track ' + tracks)
    assert.equal(mean(out, 1200) > -40, high, 'mic track ' + tracks)
  }
})
test('every detected hardware encoder, and a CPU fallback when the GPU refuses', async (t) => {
  const found = await detect()
  assert.deepEqual(found.cpu, ['h264', 'hevc', 'av1', 'vp9'])
  const file = await fixture(t),
    input = file('source.mp4')
  generate('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-c:v', 'libx264', input)
  const s = await probe(input)
  const hardware = Object.entries(found).filter(([device]) => device !== 'cpu')
  if (!hardware.length) t.diagnostic('No hardware encoders on this machine')
  for (const [device, list] of hardware)
    for (const codec of list) {
      const out = file(device + codec + (codec === 'vp9' ? '.webm' : '.mp4'))
      const r = await encode(
        input,
        s,
        { ...edit, end: 3, target: 0.4, codec, device },
        out,
        null,
        undefined,
        ignore
      )
      assert.equal((await probe(out)).codec, codec)
      assert.ok(r.bytes <= 400000 && r.device === device && !r.fallback, device + ' ' + codec)
    }
  // NVENC needs frames at least 145 pixels wide, so a narrow crop forces the CPU path.
  if (found.nvidia) {
    const narrow = { ...edit, end: 3, target: 0.4, device: 'nvidia', crop: { x: 0.45, y: 0, w: 0.1, h: 1 } }
    const r = await encode(input, s, narrow, file('narrow.mp4'), null, undefined, ignore)
    assert.ok(r.fallback && r.device === 'cpu')
  }
})
test('without a device, the engine waits for detection and applies Auto', async (t) => {
  const file = await fixture(t),
    input = file('source.mp4')
  generate('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-c:v', 'libx264', input)
  const s = await probe(input)
  const found = await detect()
  const expected = pickDevice('auto', 'h264', found)
  const r = await encode(
    input,
    s,
    { ...edit, end: 2, target: 0.3, encoder: 'auto' },
    file('auto.mp4'),
    null,
    undefined,
    ignore
  )
  assert.equal(r.device, expected)
  const cpu = await encode(
    input,
    s,
    { ...edit, end: 2, target: 0.3, encoder: 'cpu' },
    file('cpu.mp4'),
    null,
    undefined,
    ignore
  )
  assert.equal(cpu.device, 'cpu')
})

test('splitCount, sliceSpans and speed planning', () => {
  const spans = kept(0, 30, [[10, 12]])
  const p0 = sliceSpans(spans, 0, 2)
  const p1 = sliceSpans(spans, 1, 2)
  const len = (s) => s.reduce((sum, [a, b]) => sum + b - a, 0)
  assert.ok(Math.abs(len(p0) - 14) < 0.01 && Math.abs(len(p1) - 14) < 0.01)
  const long = { width: 1920, height: 1080, sar: 1, fps: 60, bytes: 1500e6, duration: 600, audio: true }
  const parts = splitCount(long, { ...edit, end: 600, target: 10, device: 'cpu' })
  assert.ok(parts >= 2, 'expected split suggestion for 10 min clip at 10 MB, got ' + parts)
  assert.equal(splitCount(long, { ...edit, target: 0 }), 0)
  assert.equal(splitCount(long, { ...edit, end: 600, target: 0.1 }), 0)
  const fast = plan(base, { ...edit, speed: 2 })
  const norm = plan(base, edit)
  assert.equal(fast.duration, norm.duration / 2)
  assert.ok(fast.bitrate > norm.bitrate)
})

test('split exports can fit even when the whole clip fails the budget', async (t) => {
  const file = await fixture(t)
  const input = file('long.mp4')
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=24:d=12',
    '-f',
    'lavfi',
    '-i',
    'sine=d=12',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    input
  )
  const source = await probe(input)
  const request = { ...edit, end: 12, target: 0.1, device: 'cpu', cuts: [[2, 3]] }
  assert.equal(plan(source, request).valid, false)
  const total = splitCount(source, request)
  assert.equal(total, 2)
  const result = await encode(input, source, request, file('part.mp4'), null, undefined, ignore, {
    part: { index: 0, total },
  })
  assert.ok(result.bytes <= 100000 && Math.abs(result.duration - 5.5) < 0.1)
  assert.deepEqual(result.spans, [
    [0, 2],
    [3, 6.5],
  ])
  assert.equal(result.target, 0.1)
})

test('per-track volume, denoise, normalize, speed, GIF, waveform, highlights and preview quality', async (t) => {
  const file = await fixture(t)
  const input = file('loud.mp4')
  // 2s quiet + 2s loud + 2s quiet audio with video
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=24:d=6',
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=if(between(t\\,2\\,4)\\,0.7*sin(2*PI*600*t)\\,0.02*sin(2*PI*200*t)):s=48000:d=6',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    input
  )
  const s = await probe(input)
  const wave = await waveform(input, s, undefined, 0, 60)
  assert.ok(wave.length >= 40 && Math.max(...wave) > 0.9)
  const found = await highlights(input, s, undefined, ignore, 0)
  assert.ok(found.length >= 1 && found.some((h) => h.start <= 3.5 && h.end >= 2.5), JSON.stringify(found))

  // Speed 1.5x + denoise + normalize + trackVolumes + preview quality score
  const preview = await encode(
    input,
    s,
    {
      ...edit,
      end: 6,
      target: 0.4,
      speed: 1.5,
      denoise: true,
      normalize: true,
      trackVolumes: { 0: 80 },
      sampleLength: 3,
      device: 'cpu',
    },
    file('prev.mp4'),
    0,
    undefined,
    ignore
  )
  assert.ok(
    preview.quality && preview.quality.score >= 0 && preview.quality.score <= 100,
    JSON.stringify(preview.quality)
  )
  assert.ok(Math.abs(preview.duration - 3) < 0.2, 'preview duration=' + preview.duration)

  const fullSpeed = await encode(
    input,
    s,
    { ...edit, end: 6, target: 0.5, speed: 2, denoise: true, normalize: true, device: 'cpu' },
    file('fast.mp4'),
    null,
    undefined,
    ignore
  )
  assert.ok(Math.abs(fullSpeed.duration - 3) < 0.15 && fullSpeed.bytes <= 500000)

  // GIF export respecting target size
  const gif = await encode(
    input,
    s,
    { ...edit, end: 2, target: 0.5, codec: 'gif', device: 'cpu' },
    file('loop.gif'),
    null,
    undefined,
    ignore
  )
  assert.ok(gif.codec === 'gif' && gif.bytes > 0 && gif.bytes <= 500000)

  // Split part encode
  const part0 = await encode(
    input,
    s,
    { ...edit, end: 6, target: 0.3, device: 'cpu' },
    file('part1.mp4'),
    null,
    undefined,
    ignore,
    { part: { index: 0, total: 2 } }
  )
  assert.ok(Math.abs(part0.duration - 3) < 0.15 && part0.bytes <= 300000)
})

test('SRT parse, format, slice, subtitle styles and edited caption burn-in', async (t) => {
  const sample =
    '1\r\n00:00:00,500 --> 00:00:02,000\r\nFirst line\r\n\r\n2\r\n00:00:03,000 --> 00:00:05,500\r\nSecond line\r\n'
  const cues = parseSrt(sample)
  assert.equal(cues.length, 2)
  assert.equal(cues[0].text, 'First line')
  assert.equal(cues[1].start, 3)
  assert.deepEqual(
    parseSrt(formatSrt(cues)).map((c) => [c.start, c.end, c.text]),
    cues.map((c) => [c.start, c.end, c.text])
  )
  const sliced = sliceSrt(cues, 2.5, 6)
  assert.equal(sliced.length, 1)
  assert.equal(sliced[0].start, 0.5)
  assert.equal(sliced[0].end, 3)
  assert.equal(spanOffset([[1, 3], [5, 9]], 6), 3)

  const classic = subtitleStyle({ preset: 'classic', size: 'medium', position: 'bottom' }, { outputW: 1280, outputH: 720 })
  const bold = subtitleStyle({ preset: 'bold', size: 'large', position: 'top' }, { outputW: 1280, outputH: 720 })
  const box = subtitleStyle({ preset: 'box', size: 'small', position: 'center' }, { outputW: 720, outputH: 1280 })
  assert.match(classic, /Alignment=2/)
  assert.match(bold, /Bold=-1.*Alignment=8.*FontSize=24|FontSize=24.*Bold=-1.*Alignment=8/)
  assert.match(box, /Alignment=5.*BorderStyle=3|BorderStyle=3.*Alignment=5/)

  const file = await fixture(t)
  const input = file('cap.mp4')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:d=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
    input
  )
  const s = await probe(input)
  const editedCues = [{ id: 1, start: 0.2, end: 3.5, text: 'Nice clutch!' }]
  const out = await encode(
    input,
    s,
    {
      ...edit,
      end: 4,
      target: 0.5,
      captions: true,
      captionSettings: { language: 'en', size: 'medium', position: 'bottom', preset: 'bold' },
      captionCues: editedCues,
      device: 'cpu',
    },
    file('captioned.mp4'),
    null,
    undefined,
    ignore
  )
  assert.ok(out.bytes > 0 && out.bytes <= 500000 && !out.captionsEmpty)
  assert.deepEqual(out.captionCues, editedCues)

  const gifOut = await encode(
    input,
    s,
    {
      ...edit,
      end: 2,
      target: 0.5,
      codec: 'gif',
      captions: true,
      captionSettings: { language: 'en', size: 'small', position: 'top', preset: 'box' },
      captionCues: editedCues,
      device: 'cpu',
    },
    file('captioned.gif'),
    null,
    undefined,
    ignore
  )
  assert.ok(gifOut.bytes > 0 && gifOut.bytes <= 500000)

  // Preview slices cached cues onto excerpt without re-running Whisper
  const prevOut = await encode(
    input,
    s,
    {
      ...edit,
      end: 4,
      target: 0.5,
      sampleLength: 2,
      captions: true,
      captionSettings: { language: 'en', size: 'medium', position: 'bottom', preset: 'classic' },
      captionCues: editedCues,
      device: 'cpu',
    },
    file('captioned-prev.mp4'),
    1.5,
    undefined,
    ignore
  )
  assert.ok(prevOut.bytes > 0 && !prevOut.captionsEmpty)
})

test('HEVC and full-range MP4 skip proxy; MKV remuxes video and audio without re-encoding', async (t) => {
  const file = await fixture(t)
  const hevcMp4 = file('hevc.mp4')
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=24:d=2',
    '-f',
    'lavfi',
    '-i',
    'sine=d=2',
    '-c:v',
    'libx265',
    '-x265-params',
    'log-level=error',
    '-tag:v',
    'hvc1',
    '-c:a',
    'aac',
    hevcMp4
  )
  const hevcSource = await probe(hevcMp4)
  assert.equal(hevcSource.codec, 'hevc')
  assert.equal(hevcSource.proxy, false)
  assert.equal(hevcSource.canRemux, true)
  assert.equal(hevcSource.canCopyAudio, true)

  const fullRangeMp4 = file('fullrange.mp4')
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=24:d=1.5',
    '-pix_fmt',
    'yuvj420p',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    fullRangeMp4
  )
  const fullRangeSource = await probe(fullRangeMp4)
  assert.equal(fullRangeSource.proxy, false)

  const hevcMkv = file('hevc.mkv')
  generate('-i', hevcMp4, '-c', 'copy', hevcMkv)
  const mkvSource = await probe(hevcMkv)
  assert.equal(mkvSource.proxy, true)
  assert.equal(mkvSource.canRemux, true)
  assert.equal(mkvSource.canCopyAudio, true)

  const remuxed = file('remuxed.mp4')
  await proxy(hevcMkv, mkvSource, remuxed, undefined, ignore)
  const remuxedProbe = await probe(remuxed)
  assert.equal(remuxedProbe.codec, 'hevc')
  assert.equal(remuxedProbe.audioTracks[0].codec, 'aac')

  const forced = file('forced.mp4')
  await proxy(hevcMp4, hevcSource, forced, undefined, ignore, true)
  const forcedProbe = await probe(forced)
  assert.equal(forcedProbe.codec, 'h264')
  assert.equal(forcedProbe.audioTracks[0].codec, 'aac')
})

test('review fixes: filterPath apostrophe, sourceRate, GIF overshoot, SRT, CRF, fades, single-input, and multi-track scan', async (t) => {
  // 1. sourceRate & GIF overshoot & MiB & speed & CRF mode
  const lowSrc = { width: 1280, height: 720, sar: 1, fps: 30, bytes: 100_000, duration: 10, audio: true, audioTracks: [{}] }
  const lowPlan = plan(lowSrc, { ...edit, end: 10, target: 50, audio: 192 })
  assert.ok(lowPlan.bitrate > 32 && lowPlan.valid, 'low source bitrate must not collapse to 32 kbps')

  const av1Src = { width: 1920, height: 1080, sar: 1, fps: 60, codec: 'av1', bytes: 4_000_000, duration: 30, audio: true, audioTracks: [{}] }
  const av1ToH264 = plan(av1Src, { ...edit, end: 30, target: 10, codec: 'h264' })
  assert.ok(av1ToH264.bitrate > 1500 && av1ToH264.outputH >= 540, JSON.stringify(av1ToH264))

  const forcedGif = plan(base, { ...edit, end: 15, target: 1, codec: 'gif', height: 720, fps: 24 })
  assert.ok(forcedGif.estimate > 1, 'GIF estimate must show overshoot instead of clamping to target')
  assert.equal(forcedGif.valid, false)

  const mibPlan = plan(base, { ...edit, useMiB: true })
  const mbPlan = plan(base, { ...edit, useMiB: false })
  assert.ok(mibPlan.bitrate > mbPlan.bitrate)

  const crfPlan = plan(base, { ...edit, mode: 'quality', crf: 22 })
  assert.equal(crfPlan.mode, 'quality')
  assert.equal(crfPlan.valid, true)
  assert.equal(splitCount(base, { ...edit, mode: 'quality', crf: 22 }), 0)

  const slowMo = plan(base, { ...edit, speed: 0.5 })
  assert.equal(slowMo.duration, base.duration * 2)

  // 2. SRT hardening & scaleCues
  const messySrt = '1\n00:00:01,000 --> 00:00:03,000\nLine A\n \n2\n00:01:60,000 --> 00:02:05,000\nBad time\n\n3\n00:00:04,000 --> 00:00:06,000\nLine B'
  const parsed = parseSrt(messySrt)
  assert.equal(parsed.length, 2)
  assert.deepEqual(parsed.map((c) => c.text), ['Line A', 'Line B'])
  assert.equal(formatSrt([{ id: 1, start: 0, end: 2, text: 'Top\n\nBottom' }]).includes('\n\nBottom'), false)
  const scaled = scaleCues([{ id: 1, start: 2, end: 6, text: 'Hi' }], 2)
  assert.equal(scaled[0].start, 1)
  assert.equal(scaled[0].end, 3)

  // 3. filterPath escaping with apostrophe & special chars
  assert.ok(filterPath("C:\\Users\\O'Brien\\cap.srt").includes("'\\\\\\''"))

  // 4. Real encodes: path with apostrophe + captions, CRF mode + fades, single-input (>4 spans), multi-track scan, VP9 MKV remux, 10-bit H.264 proxy
  const file = await fixture(t)
  const trickyDir = path.join(file('root'), "o'brien[1];a,b")
  const { mkdir } = await import('node:fs/promises')
  await mkdir(trickyDir, { recursive: true })
  const src = path.join(trickyDir, 'clip.mp4')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:d=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
    src
  )
  const s = await probe(src)
  const outCap = path.join(trickyDir, 'cap-out.mp4')
  const capRes = await encode(
    src,
    s,
    {
      ...edit,
      end: 6,
      target: 1,
      mode: 'quality',
      crf: 28,
      fadeIn: 0.3,
      fadeOut: 0.3,
      captions: true,
      captionCues: [{ id: 1, start: 0.2, end: 2.5, text: "O'Brien clutch!" }],
      device: 'cpu',
    },
    outCap,
    null,
    undefined,
    ignore
  )
  assert.ok(capRes.bytes > 0 && Math.abs(capRes.duration - 6) < 0.2)

  // Single-input multi-span (>4 cuts, high keep ratio)
  const manyCuts = [
    [0.5, 0.7],
    [1.2, 1.4],
    [2.0, 2.2],
    [3.0, 3.2],
    [4.0, 4.2],
  ]
  const multiOut = file('many-cuts.mp4')
  const multiRes = await encode(
    src,
    s,
    { ...edit, end: 6, target: 0.5, cuts: manyCuts, device: 'cpu' },
    multiOut,
    null,
    undefined,
    ignore
  )
  assert.ok(multiRes.bytes <= 500000 && Math.abs(multiRes.duration - 5.0) < 0.25)

  // Multi-track silence scan: track 0 silent, track 1 tone -> combined [0, 1] should NOT report silence
  const twoTrack = file('two-track.mkv')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=4',
    '-f', 'lavfi', '-i', 'anullsrc=d=4',
    '-f', 'lavfi', '-i', 'sine=frequency=600:d=4',
    '-map', '0', '-map', '1', '-map', '2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
    twoTrack
  )
  const ttSource = await probe(twoTrack)
  const t0Scan = await scan(twoTrack, ttSource, undefined, ignore, [0])
  const bothScan = await scan(twoTrack, ttSource, undefined, ignore, [0, 1])
  assert.ok(t0Scan.some((r) => r.kind === 'silence'))
  assert.equal(bothScan.some((r) => r.kind === 'silence'), false)

  // VP9 + Opus in MKV should remux to WebM without re-encoding
  const vp9Mkv = file('vp9.mkv')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=1.5',
    '-f', 'lavfi', '-i', 'sine=d=1.5',
    '-c:v', 'libvpx-vp9', '-c:a', 'libopus',
    vp9Mkv
  )
  const vp9Source = await probe(vp9Mkv)
  assert.equal(vp9Source.canRemux, true)
  assert.equal(vp9Source.proxyExt, 'webm')
  const remuxWebm = await proxy(vp9Mkv, vp9Source, file('playback.mp4'), undefined, ignore)
  assert.ok(remuxWebm.endsWith('.webm'))
  assert.equal((await probe(remuxWebm)).codec, 'vp9')
  const { readFileSync } = await import('node:fs')
  assert.ok(readFileSync(remuxWebm).length > 0)

  // 10-bit H.264 must require proxy
  const h264Ten = file('hi10p.mp4')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=1',
    '-pix_fmt', 'yuv420p10le', '-c:v', 'libx264', '-preset', 'ultrafast',
    h264Ten
  )
  assert.equal((await probe(h264Ten)).proxy, true)
})

test('preview always emits a frame-matched reference video for direct, trimmed and cut edits', async (t) => {
  const file = await fixture(t)
  const src = file('ref-src.mp4')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:d=5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
    src
  )
  const s = await probe(src)

  // Trimmed start, 1x speed, matching 30 fps -> still emits frame-matched before.mp4.
  const direct = await encode(
    src,
    s,
    { ...edit, start: 1.2, end: 5, target: 0.5, sampleLength: 3, device: 'cpu' },
    file('direct-prev.mp4'),
    1.2,
    undefined,
    ignore
  )
  assert.ok(direct.beforeFile && existsSync(direct.beforeFile), 'expected matched before.mp4 for trimmed preview')
  assert.ok(direct.quality && direct.quality.score >= 0)
  assert.equal(direct.frameRate, 30)
  assert.ok(direct.crop && direct.crop.w === 640 && direct.crop.h === 360)
  const directBefore = await probe(direct.beforeFile)
  assert.ok(Math.abs(directBefore.duration - direct.duration) < 0.1)

  // Cut + 2x speed -> piggybacks frame-matched before.mp4 onto measureQuality.
  const matched = await encode(
    src,
    s,
    {
      ...edit,
      end: 5,
      cuts: [[1, 2]],
      speed: 2,
      target: 0.5,
      sampleLength: 2,
      crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
      device: 'cpu',
    },
    file('matched-prev.mp4'),
    0,
    undefined,
    ignore
  )
  assert.ok(matched.beforeFile && existsSync(matched.beforeFile), 'expected matched before.mp4')
  assert.ok(matched.quality && matched.quality.score >= 0)
  const beforeProbe = await probe(matched.beforeFile)
  assert.equal(beforeProbe.width, 320)
  assert.equal(beforeProbe.height, 360)
  assert.ok(Math.abs(beforeProbe.duration - matched.duration) < 0.1)
  assert.equal(beforeProbe.audio, false)
})

test('planner: auto 60 fps, keep-original, Opus audio, span grouping and CPU presets', async () => {
  const { groupSpans, maxCuts } = await import('../desktop/plan.mjs')
  const { cpuPresets } = await import('../desktop/engine.mjs')
  // A high-bitrate 60 fps recording: 60 fps when the budget keeps the resolution, 30 otherwise.
  const shadowplay = { ...base, bytes: 3.75e9, duration: 600, codec: 'h264' }
  const smooth = plan(shadowplay, { ...edit, end: 30, target: 50 })
  assert.equal(smooth.frameRate, 60)
  assert.equal(smooth.outputH, 1080)
  assert.equal(plan(shadowplay, { ...edit, end: 60, target: 50 }).frameRate, 30)
  assert.equal(plan(shadowplay, { ...edit, end: 30, target: 50, fps: 30 }).frameRate, 30)
  assert.equal(plan(base, edit).frameRate, 30, 'tight budgets stay at 30 fps')

  // Resolution notches use the usual sizes in the clip's own shape, up to its full size.
  const { resolutionStops } = await import('../desktop/plan.mjs')
  const notches = (width, height, codec = 'h264') =>
    resolutionStops(plan({ ...base, width, height }, { ...edit, codec })).map(
      (s) => `${s.label}:${s.width}x${s.height}`
    )
  assert.deepEqual(notches(3840, 2160), [
    '240:426x240',
    '360:640x360',
    '480:854x480',
    '720:1280x720',
    '1080:1920x1080',
    '1440:2560x1440',
    '4K:3840x2160',
  ])
  assert.deepEqual(notches(1080, 1920).slice(-3), ['480:480x854', '720:720x1280', '1080:1080x1920'])
  assert.deepEqual(notches(3440, 1440).slice(-2), ['1080:2580x1080', '1440:3440x1440'])
  assert.deepEqual(notches(1920, 1088).slice(-2), ['720:1270x720', '1088:1920x1088'], 'no near duplicates')
  // GIFs are limited to 720 pixels on their longer side.
  assert.deepEqual(notches(3840, 2160, 'gif'), ['240:426x240', '360:640x360', '404:718x404'])
  assert.equal(notches(160, 90).length, 1)

  // Keep the original only when it fits and nothing changes the picture or sound.
  const small = {
    ...base,
    bytes: 8e6,
    duration: 20,
    codec: 'h264',
    videoCopy: true,
    audioTracks: [{ codec: 'aac', channels: 2 }],
  }
  const fit = { ...edit, end: 20, target: 10, codec: 'h264', keepOriginal: true }
  assert.equal(plan(small, fit).copy, true)
  assert.equal(plan(small, fit).valid, true)
  assert.ok(Math.abs(plan(small, fit).estimate - 8) < 0.01)
  assert.equal(plan(small, { ...fit, start: 2, end: 15 }).copy, true)
  assert.equal(plan(small, { ...fit, keepOriginal: false }).copy, false)
  assert.equal(plan(small, { ...fit, cuts: [[5, 6]] }).copy, false)
  assert.equal(plan(small, { ...fit, crop: { x: 0, y: 0, w: 0.5, h: 1 } }).copy, false)
  assert.equal(plan(small, { ...fit, speed: 2 }).copy, false)
  assert.equal(plan(small, { ...fit, codec: 'hevc' }).copy, false)
  assert.equal(plan(small, { ...fit, target: 7 }).copy, false)
  assert.equal(plan(small, { ...fit, trackVolumes: { 0: 150 } }).copy, false)
  assert.equal(splitCount(small, fit), 0)

  // Opus needs fewer audio bits than AAC for the same budget.
  assert.ok(plan(base, { ...edit, codec: 'vp9' }).sound < plan(base, edit).sound)

  // Nearby spans share an input; long gaps start a new one; inputs are capped.
  const groups = groupSpans([
    [0, 5],
    [8, 10],
    [40, 45],
    [46, 50],
    [200, 210],
  ])
  assert.deepEqual(
    groups.map((g) => g.spans.length),
    [2, 2, 1]
  )
  const many = Array.from({ length: 40 }, (_, i) => [i * 30, i * 30 + 5])
  assert.ok(groupSpans(many).length <= 6)
  assert.equal(groupSpans(many).flatMap((g) => g.spans).length, 40)
  assert.ok(maxCuts >= 50)

  assert.equal(cpuPresets(500, false).x264, 'medium')
  assert.equal(cpuPresets(50000, false).x264, 'veryfast')
  assert.equal(cpuPresets(50000, true).x264, 'medium')
})

test('many cuts in one two-pass encode, keep-original copies and HDR tone mapping', async (t) => {
  const file = await fixture(t)
  const input = file('long take.mp4')
  generate(
    ...['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=24', '-f', 'lavfi', '-i', 'sine=d=24'],
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-c:a', 'aac', input]
  )
  const s = await probe(input)
  assert.equal(s.videoCopy, true)

  // 30 cuts: grouped inputs with audio, two CPU passes with identical frame counts.
  const cuts = Array.from({ length: 30 }, (_, i) => [0.5 + i * 0.75, 0.75 + i * 0.75])
  const kept = 24 - cuts.length * 0.25
  const many = await encode(
    input,
    s,
    { ...edit, end: 24, cuts, target: 1.2, device: 'cpu' },
    file('many cuts.mp4'),
    null,
    undefined,
    ignore
  )
  assert.ok(many.bytes <= 1.2e6, 'bytes ' + many.bytes)
  assert.ok(Math.abs(many.duration - kept) < 0.15, 'duration ' + many.duration)
  assert.ok((await probe(file('many cuts.mp4'))).audio)

  // Whole and trimmed copies keep the original streams; a cut forces a re-encode.
  const fit = { ...edit, end: 24, target: 50, codec: 'h264', keepOriginal: true }
  const whole = await encode(input, s, fit, file('whole.mp4'), null, undefined, ignore)
  assert.equal(whole.copied, true)
  assert.ok(Math.abs(whole.duration - 24) < 0.1)
  const trimmed = await encode(input, s, { ...fit, start: 4.4, end: 13.6 }, file('trim.mp4'), null, undefined, ignore)
  assert.equal(trimmed.copied, true)
  assert.ok(Math.abs(trimmed.duration - 9.2) < 0.1, 'trimmed duration ' + trimmed.duration)
  assert.ok(trimmed.bytes < whole.bytes)
  const cut = await encode(input, s, { ...fit, cuts: [[5, 6]], device: 'cpu' }, file('cut.mp4'), null, undefined, ignore)
  assert.ok(!cut.copied && Math.abs(cut.duration - 23) < 0.1)
  // Previews always re-encode so they can be compared.
  const preview = await encode(input, s, { ...fit, sampleLength: 2, device: 'cpu' }, file('p.mp4'), 3, undefined, ignore)
  assert.ok(!preview.copied && Math.abs(preview.duration - 2) < 0.1)

  // HDR (PQ) sources tone map after the downscale and come out as SDR BT.709.
  const hdr = file('hdr.mp4')
  generate(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=1280x720:r=30:d=2,format=yuv420p10le,setparams=color_trc=smpte2084:color_primaries=bt2020:colorspace=bt2020nc',
    ...['-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le'],
    ...['-color_trc', 'smpte2084', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc', hdr]
  )
  const hs = await probe(hdr)
  assert.equal(hs.hdr, true)
  const sdr = await encode(hdr, hs, { ...edit, end: 2, target: 0.3, device: 'cpu' }, file('sdr.mp4'), null, undefined, ignore)
  const out = await probe(file('sdr.mp4'))
  assert.ok(sdr.bytes <= 300000 && out.hdr === false)
})

test('NVENC exports of heavy sources decode with CUDA', async (t) => {
  const found = await detect()
  if (!found.nvidia?.includes('hevc')) return t.skip('No NVIDIA HEVC encoder on this machine')
  const file = await fixture(t)
  const input = file('heavy.mp4')
  generate(
    ...['-f', 'lavfi', '-i', 'testsrc2=s=2560x1440:r=30:d=2', '-c:v', 'hevc_nvenc', '-tag:v', 'hvc1', input]
  )
  const s = await probe(input)
  const r = await encode(input, s, { ...edit, end: 2, target: 1, device: 'nvidia' }, file('out.mp4'), null, undefined, ignore)
  assert.ok(r.device === 'nvidia' && !r.fallback && r.bytes <= 1e6)
  const found2 = await scan(input, s, undefined, ignore)
  assert.ok(Array.isArray(found2))
})

test('review regressions: webm proxy fallback, SAR-matched preview, and GIF MiB estimate', async (t) => {
  // GIF estimate respects binary MiB vs decimal MB.
  const gifMb = plan(base, { ...edit, end: 5, target: 10, codec: 'gif', useMiB: false })
  const gifMiB = plan(base, { ...edit, end: 5, target: 10, codec: 'gif', useMiB: true })
  assert.ok(gifMiB.estimate < gifMb.estimate, `expected ${gifMiB.estimate} < ${gifMb.estimate}`)

  const file = await fixture(t)

  // WebM proxy fallback transcodes to .mp4 instead of writing H.264/AAC into .webm.
  const h264 = file('src.mp4')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=1.5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:d=1.5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
    h264
  )
  const h264Src = await probe(h264)
  const fallbackOut = await proxy(
    h264,
    { ...h264Src, canRemux: true, proxyExt: 'webm' },
    file('playback.webm'),
    undefined,
    ignore
  )
  assert.ok(fallbackOut.endsWith('.mp4'), 'expected fallback proxy to switch to .mp4, got ' + fallbackOut)
  assert.equal((await probe(fallbackOut)).codec, 'h264')
  assert.equal(existsSync(file('playback.webm')), false, 'failed partial .webm should be removed')

  // Anamorphic source (SAR != 1) produces a display-aspect-matched preview reference.
  const anamorphic = file('sar.mp4')
  generate(
    '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=2,setsar=4/3',
    '-c:v', 'libx264', '-preset', 'ultrafast',
    anamorphic
  )
  const sarSrc = await probe(anamorphic)
  assert.ok(sarSrc.sar > 1.3, 'expected SAR > 1.3, got ' + sarSrc.sar)
  const prev = await encode(
    anamorphic,
    sarSrc,
    { ...edit, end: 2, target: 0.5, sampleLength: 2, device: 'cpu' },
    file('sar-prev.mp4'),
    0,
    undefined,
    ignore
  )
  assert.ok(prev.beforeFile && existsSync(prev.beforeFile))
  const beforeProbe = await probe(prev.beforeFile)
  const outRatio = prev.width / prev.height
  const beforeRatio = beforeProbe.width / beforeProbe.height
  assert.ok(
    Math.abs(outRatio - beforeRatio) < 0.05,
    `expected before aspect ${beforeRatio.toFixed(3)} to match output aspect ${outRatio.toFixed(3)}`
  )
})
