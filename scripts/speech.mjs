// Prepares the speech engine that captions videos and tells speakers apart, in
// vendor/speech/<platform>-<arch>. Usage: node scripts/speech.mjs [--target win32-x64|darwin-arm64|darwin-x64]
//
// Speaker detection needs a newer sherpa-onnx than the latest release (2.0.4), so this uses a nightly
// build. Its authors replace those every day, so ours are copied to Gullp!'s own "speech-engine"
// release on GitHub, with the start of the hash in each file name. To move to another build, upload
// its three archives there under names of the same form, then update `version` and the hashes.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const version = '2.0.4 nightly ad851e93'
const copies = 'https://github.com/HazzJC/gullp/releases/download/speech-engine/'
const windowsFiles = [
  'bin/sherpa-onnx-offline.exe',
  'bin/sherpa-onnx-online-speaker-diarization.exe',
  'bin/onnxruntime.dll',
  'bin/onnxruntime_providers_shared.dll',
]
// The Mac programs look for their library in ../lib, so both folders keep their names.
const macFiles = [
  'bin/sherpa-onnx-offline',
  'bin/sherpa-onnx-online-speaker-diarization',
  'lib/libonnxruntime.dylib',
]
export const builds = {
  'win32-x64': {
    name: 'sherpa-onnx-nightly-windows-x64-shared',
    sha256: 'f22df3b97cbee63ae8bda3eb178f6f9e3b37be19b158c74b026997411cffb3d5',
    files: windowsFiles,
  },
  'darwin-arm64': {
    name: 'sherpa-onnx-nightly-macos-arm64-shared',
    sha256: '2bf2ce75390dad1ee1d2bfb69c1b9fb421a7849778025d3abaa6c40bc9dc40c5',
    files: macFiles,
  },
  'darwin-x64': {
    name: 'sherpa-onnx-nightly-macos-x64-shared',
    sha256: '3b72571a5b401d25cb300ad4db05d1961b396dddb3bbdd42fb62a83c6354acb7',
    files: macFiles,
  },
}
export const vendorDir = (target) => path.join(root, 'vendor/speech', target)

async function hashOf(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// Downloads are kept in vendor/archives. The hash in each name stops different builds mixing.
async function archiveFor({ name, sha256 }) {
  const dir = path.join(root, 'vendor/archives')
  const file = path.join(dir, `${name}-${sha256.slice(0, 12)}.tar.bz2`)
  if (existsSync(file) && (await hashOf(file)) === sha256) return file
  const url = copies + path.basename(file)
  console.log('Downloading ' + url)
  const response = await fetch(url)
  if (!response.ok || !response.body) throw Error(`Download failed (${response.status}): ${url}`)
  await mkdir(dir, { recursive: true })
  const partial = file + '.part'
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
    if ((await hashOf(partial)) !== sha256)
      throw Error(`The speech engine download doesn't match its expected hash. Try again: ${url}`)
    await rename(partial, file)
  } finally {
    await rm(partial, { force: true })
  }
  return file
}

export async function ensure(target = `${process.platform}-${process.arch}`, force = false) {
  const build = builds[target]
  if (!build) throw Error(`There is no speech engine for ${target}.`)
  const dest = vendorDir(target)
  const stamp = path.join(dest, 'build.json')
  const want = JSON.stringify({ version, sha256: build.sha256 })
  if (!force && existsSync(stamp) && (await readFile(stamp, 'utf8')) === want) return dest
  const archive = await archiveFor(build)
  const work = await mkdtemp(path.join(os.tmpdir(), 'gullp-speech-'))
  try {
    // Git Bash's tar misreads C:\ as a remote computer, so use the copy that comes with Windows.
    const tar =
      process.platform === 'win32'
        ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
        : 'tar'
    execFileSync(tar, ['-xf', archive, '-C', work])
    await rm(dest, { recursive: true, force: true })
    for (const file of build.files) {
      const to = path.join(dest, file)
      await mkdir(path.dirname(to), { recursive: true })
      await cp(path.join(work, build.name, file), to, { dereference: true })
      if (!/\.(exe|dll|dylib)$/.test(file)) await chmod(to, 0o755)
    }
    await cp(path.join(root, 'scripts/speech-licences.txt'), path.join(dest, 'LICENCES.txt'))
    await writeFile(stamp, want)
    console.log('Speech engine ready in ' + path.relative(root, dest))
    return dest
  } catch (error) {
    await rm(dest, { recursive: true, force: true })
    throw error
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--target')
  ensure(at > 0 ? process.argv[at + 1] : undefined, process.argv.includes('--force')).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
