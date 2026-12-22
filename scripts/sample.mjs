// Renders the "Try a sample" clip: the herring gull in sample_scene.py, plus its sound, which is
// synthesised here so nothing comes from anyone else. Needs Blender 4.5 or later.
// Usage: npm run ffmpeg && node scripts/sample.mjs   (set BLENDER if it isn't found)
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensure } from './ffmpeg.mjs'

const [FPS, SECONDS] = [30, 5]
const blender =
  process.env.BLENDER ||
  [
    path.join(process.env.LOCALAPPDATA || '', 'Programs/Blender/4.5/blender.exe'),
    'C:/Program Files/Blender Foundation/Blender 4.5/blender.exe',
    '/Applications/Blender.app/Contents/MacOS/Blender',
  ].find(existsSync) ||
  'blender'

// Surf, wingbeats, the landing, gull calls, the gulp and a happy little tune, timed to the scene.
function soundtrack(rate = 48000) {
  const total = rate * SECONDS
  const left = new Float64Array(total)
  const right = new Float64Array(total)
  let seed = 7
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  let low = 0
  for (let i = 0; i < total; i++) {
    low += (noise() - low) * 0.035
    const swell = 0.22 + 0.14 * Math.sin((i / rate) * 2.3)
    left[i] = low * swell
    right[i] = low * swell * 0.85
  }
  const add = (i, v, pan) => {
    if (i < 0 || i >= total) return
    left[i] += v * (1 - pan)
    right[i] += v * pan
  }
  // Filtered noise: wing whooshes, feet on wood, a rustle of feathers.
  const thump = (at, length, pan, smooth, volume) => {
    let v = 0
    for (let n = 0; n < length * rate; n++) {
      const u = n / (length * rate)
      v += (noise() - v) * smooth
      add(Math.floor(at * rate) + n, v * Math.min(1, u * 8) * (1 - u) ** 2 * volume, pan)
    }
  }
  const tone = (at, length, pan, pitch, volume, harmonics = [1], rasp = 0) => {
    let phase = 0
    for (let n = 0; n < length * rate; n++) {
      const u = n / (length * rate)
      phase += (2 * Math.PI * pitch(u)) / rate
      const shape = Math.min(1, u * 25) * (1 - u) ** 1.1
      const v = harmonics.reduce((sum, level, h) => sum + level * Math.sin(phase * (h + 1)), 0)
      add(Math.floor(at * rate) + n, v * (1 - rasp * Math.abs(noise())) * shape * volume, pan)
    }
  }
  const call = (at, pan, length = 0.24, volume = 0.17) =>
    tone(
      at,
      length,
      pan,
      (u) => 880 + 520 * Math.sin(u * Math.PI * 0.85) + 30 * Math.sin(u * 150),
      volume,
      [0.5, 1, 0.7, 0.35, 0.2],
      0.35
    )

  // One whoosh per downstroke, matching the wing phase in the scene.
  for (let beat = 0; beat < 6; beat++) {
    const turns = beat + 0.5 - 1 / (2 * Math.PI)
    const at = (-2.6 + Math.sqrt(2.6 * 2.6 + 4 * 0.35 * turns)) / 0.7
    if (at < 1.7) thump(at - 0.08, 0.2, 0.2 + at * 0.18, 0.09, 0.9)
  }
  call(0.3, 0.2)
  call(0.62, 0.28, 0.3)
  thump(1.45, 0.12, 0.45, 0.05, 2.4)
  thump(1.52, 0.1, 0.5, 0.05, 1.5)
  thump(1.66, 0.3, 0.45, 0.3, 0.14) // Wings folding away.
  call(2.0, 0.45, 0.16, 0.12)
  tone(2.77, 0.06, 0.55, () => 320, 0.3, [1, 0.6], 0.8) // Bill on the tray.
  tone(3.46, 0.2, 0.5, (u) => 430 - 300 * u, 0.6, [1, 0.3])
  tone(3.62, 0.12, 0.5, (u) => 190 + 160 * u, 0.4, [1, 0.3])
  thump(3.84, 0.45, 0.45, 0.35, 0.22) // Happy shake.
  call(4.3, 0.45, 0.22)
  call(4.6, 0.5, 0.34)
  ;[659, 784, 1047].forEach((f, n) => tone(4.3 + n * 0.16, 0.5, 0.35 + n * 0.15, () => f, 0.12, [1, 0, 0.2]))

  const data = Buffer.alloc(total * 4)
  for (let i = 0; i < total; i++) {
    data.writeInt16LE(Math.round(Math.tanh(left[i]) * 30000), i * 4)
    data.writeInt16LE(Math.round(Math.tanh(right[i]) * 30000), i * 4 + 2)
  }
  const head = Buffer.alloc(44)
  head.write('RIFF')
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(2, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 4, 28)
  head.writeUInt16LE(4, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

const work = await mkdtemp(path.join(os.tmpdir(), 'gullp-sample-'))
try {
  const ffmpeg = path.join(await ensure(), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  const scene = 'scripts/sample_scene.py'
  execFileSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '-P', scene, '--', work], {
    stdio: 'inherit',
  })
  await writeFile(path.join(work, 'sound.wav'), soundtrack())
  // prettier-ignore
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
    '-framerate', String(FPS), '-i', path.join(work, '%03d.png'), '-i', path.join(work, 'sound.wav'),
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-af', 'volume=6dB', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', 'assets/Snack-time.mp4'])
  console.log('Wrote assets/Snack-time.mp4')
} finally {
  await rm(work, { recursive: true, force: true })
}
