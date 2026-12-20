// Downloads pinned, checksum-verified FFmpeg builds into vendor/ffmpeg/<platform>-<arch>.
// Usage: node scripts/ffmpeg.mjs [--target win32-x64|darwin-arm64|darwin-x64] [--force]
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const riedl = 'https://ffmpeg.martin-riedl.de/download/macos'
export const builds = {
  // Gyan's full shared build includes x264, x265, SVT-AV1, libvpx, Opus, zimg, NVENC, AMF, QSV and Media Foundation.
  'win32-x64': {
    version: '9.1',
    archives: [
      {
        url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build-shared.zip',
        sha256: 'd010a19b78d5eae62dca8d4c7f195acd56dae8ed6fb85f72821edd9437da2898',
      },
    ],
    keep: (name) => /^(ffmpeg|ffprobe)\.exe$|\.dll$/i.test(name),
  },
  // Martin Riedl's static macOS builds. VideoToolbox is part of macOS and needs no extra library.
  'darwin-arm64': {
    version: '9.1',
    archives: [
      {
        url: riedl + '/arm64/1795207104_9.1/ffmpeg.zip',
        sha256: '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1',
      },
      {
        url: riedl + '/arm64/1795207104_9.1/ffprobe.zip',
        sha256: '6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd',
      },
    ],
    keep: (name) => /^(ffmpeg|ffprobe)$/.test(name),
  },
  'darwin-x64': {
    version: '9.1',
    archives: [
      {
        url: riedl + '/amd64/1795212433_9.1/ffmpeg.zip',
        sha256: '35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e',
      },
      {
        url: riedl + '/amd64/1795212433_9.1/ffprobe.zip',
        sha256: '41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad',
      },
    ],
    keep: (name) => /^(ffmpeg|ffprobe)$/.test(name),
  },
}

export const vendorDir = (target) => path.join(root, 'vendor/ffmpeg', target)

function extract(archive, dir) {
  // Windows 10+ ships bsdtar, which reads zip files. Git Bash's GNU tar does not, so use the system copy.
  if (process.platform === 'win32')
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), [
      '-xf',
      archive,
      '-C',
      dir,
    ])
  else execFileSync('unzip', ['-oq', archive, '-d', dir])
}

async function walk(dir) {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await walk(full)))
    else files.push(full)
  }
  return files
}

export async function ensure(target = `${process.platform}-${process.arch}`, force = false) {
  const build = builds[target]
  if (!build) throw Error(`No bundled FFmpeg for ${target}. Install FFmpeg on the PATH instead.`)
  const dest = vendorDir(target)
  const stamp = path.join(dest, 'build.json')
  const want = JSON.stringify({ version: build.version, archives: build.archives.map((a) => a.sha256) })
  if (!force && existsSync(stamp) && (await readFile(stamp, 'utf8')) === want) return dest
  const work = await mkdtemp(path.join(os.tmpdir(), 'gullp-ffmpeg-'))
  try {
    await rm(dest, { recursive: true, force: true })
    await mkdir(dest, { recursive: true })
    for (const [i, { url, sha256 }] of build.archives.entries()) {
      console.log('Downloading ' + url)
      const response = await fetch(url)
      if (!response.ok || !response.body) throw Error(`Download failed (${response.status}): ${url}`)
      const archive = path.join(work, i + '.zip'),
        out = path.join(work, String(i))
      const hash = createHash('sha256')
      const body = Readable.fromWeb(response.body)
      body.on('data', (chunk) => hash.update(chunk))
      await pipeline(body, createWriteStream(archive))
      const actual = hash.digest('hex')
      if (actual !== sha256)
        throw Error(`Checksum mismatch for ${url}\n  expected ${sha256}\n  received ${actual}`)
      await mkdir(out)
      extract(archive, out)
      for (const file of await walk(out)) {
        const name = path.basename(file)
        if (build.keep(name)) {
          await cp(file, path.join(dest, name))
          if (!name.includes('.')) await chmod(path.join(dest, name), 0o755)
        } else if (/^(LICENSE|COPYING)/i.test(name) && !existsSync(path.join(dest, 'LICENSE.txt')))
          await cp(file, path.join(dest, 'LICENSE.txt'))
      }
    }
    await writeFile(
      path.join(dest, 'SOURCE.txt'),
      `FFmpeg ${build.version} (GPL) is bundled unmodified from:\n` +
        build.archives.map((a) => `${a.url}\n  sha256 ${a.sha256}`).join('\n') +
        '\nSource code: https://ffmpeg.org/download.html\n'
    )
    await writeFile(stamp, want)
    console.log('FFmpeg ready in ' + path.relative(root, dest))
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
