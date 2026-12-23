// Downloads the Parakeet and speaker detection models into a folder, checked the same way as in the app,
// so the engine tests can caption real speech. Usage: node scripts/models.mjs <folder>
// Then set GULLP_MODELS to that folder and run `npm test`.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { captionModels, speakerModel } from '../desktop/srt.mjs'

const folder = path.resolve(process.argv[2] || 'vendor/models')
const tar =
  process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar'

async function check(file, sha256) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== sha256) throw Error(path.basename(file) + ' failed its integrity check.')
}

for (const { url, file, sha256, member, unpackedSha256 } of [
  ...captionModels.parakeet.files,
  ...speakerModel.files,
]) {
  const dest = path.join(folder, file)
  if (existsSync(dest)) continue
  console.log('Downloading ' + url)
  const response = await fetch(url)
  if (!response.ok || !response.body) throw Error(`Download failed (${response.status}): ${url}`)
  await mkdir(path.dirname(dest), { recursive: true })
  const partial = dest + '.part'
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  await check(partial, sha256)
  if (!member) {
    await rename(partial, dest)
    continue
  }
  execFileSync(tar, ['-xf', path.basename(partial), member], { cwd: folder })
  await check(path.join(folder, member), unpackedSha256)
  await rename(path.join(folder, member), dest)
  await rm(path.join(folder, path.dirname(member)), { recursive: true, force: true })
  await rm(partial, { force: true })
}
console.log('Models ready in ' + folder)
