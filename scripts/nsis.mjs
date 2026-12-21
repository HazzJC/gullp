// Downloads a pinned, checksum-verified copy of NSIS into vendor/nsis. It builds the Windows installer.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const version = '3.13'
const url = `https://downloads.sourceforge.net/project/nsis/NSIS%203/${version}/nsis-${version}.zip`
const sha256 = 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'
const vendor = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../vendor')

// Returns the path of makensis.exe.
export async function ensureNsis() {
  const dest = path.join(vendor, 'nsis')
  const stamp = path.join(dest, 'sha256.txt')
  const compiler = path.join(dest, 'makensis.exe')
  if (existsSync(compiler) && existsSync(stamp) && (await readFile(stamp, 'utf8')) === sha256) return compiler
  console.log('Downloading ' + url)
  const response = await fetch(url)
  if (!response.ok) throw Error(`Download failed (${response.status}): ${url}`)
  const zip = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(zip).digest('hex')
  if (actual !== sha256)
    throw Error(`Checksum mismatch for ${url}\n  expected ${sha256}\n  received ${actual}`)
  await mkdir(vendor, { recursive: true })
  const work = await mkdtemp(path.join(vendor, 'nsis-'))
  try {
    const archive = path.join(work, 'nsis.zip')
    await writeFile(archive, zip)
    // The Windows copy of tar reads zip files. Git Bash's does not.
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(tar, ['-xf', archive, '-C', work])
    await rm(dest, { recursive: true, force: true })
    await rename(path.join(work, 'nsis-' + version), dest)
    await writeFile(stamp, sha256)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return compiler
}
