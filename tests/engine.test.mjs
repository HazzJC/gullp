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
} from '../desktop/engine.mjs'
import { kept, excerpt, plan, pickDevice, sliceSpans, splitCount } from '../desktop/plan.mjs'
import { parseSrt, formatSrt, sliceSrt, spanOffset } from '../desktop/srt.mjs'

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
