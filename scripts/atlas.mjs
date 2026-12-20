// Match the square grids in crew.css. The jump has more frames for the fast landing.
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'

await mkdir('public/crew', { recursive: true })
const jobs = ['wave', 'sleep', 'scan', 'press', 'shine', 'fly', 'snip', 'cheer', 'listen', 'deliver']
const selected = process.argv.slice(2)
for (const job of selected.length ? selected : jobs) {
  if (!jobs.includes(job)) throw new Error('Unknown animation ' + job)
  const grid = job === 'press' || job === 'cheer' ? 8 : 6
  const layers = []
  let width, height
  for (let index = 0; index < grid * grid; index++) {
    const image = sharp('.qa/' + job + '/' + String(index).padStart(2, '0') + '.png')
    const { data, info } = await image
      .resize({ height: grid === 8 ? 336 : 240 })
      .png()
      .toBuffer({ resolveWithObject: true })
    width = info.width
    height = info.height
    layers.push({ input: data, left: width * (index % grid), top: height * Math.floor(index / grid) })
  }
  const file = 'public/crew/' + job + '.webp'
  await sharp({ create: { width: grid * width, height: grid * height, channels: 4, background: '#0000' } })
    .composite(layers)
    .webp({ quality: 88, alphaQuality: 90, effort: 4 })
    .toFile(file)
  console.log(file, width, height)
}
