// Builds release/Gullp-Setup-<version>.exe from release/Gullp. `npm run installer` packages the app first.
// On a Mac it builds the disk image in scripts/dmg.mjs instead.
// Usage: node scripts/installer.mjs [--fast]   (--fast compresses lightly and reuses the art, for trying changes)
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { buildDmg } from './dmg.mjs'
import { ensure } from './ffmpeg.mjs'
import { ensureNsis } from './nsis.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'scripts/installer')
const app = path.join(root, 'release/Gullp')
const work = path.join(root, 'release/installer')
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const fast = process.argv.includes('--fast')

async function renderArt() {
  const scenes = path.join(work, 'scenes')
  const art = path.join(work, 'art')
  if (fast && existsSync(path.join(art, 'cheer-200.avi'))) return art
  await mkdir(art, { recursive: true })
  await build({
    configFile: false,
    root: source,
    base: './',
    publicDir: path.join(root, 'public'),
    logLevel: 'error',
    build: {
      outDir: scenes,
      emptyOutDir: true,
      rollupOptions: { input: path.join(source, 'scenes.html') },
    },
  })
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const ffmpeg = path.join(await ensure('win32-x64'), 'ffmpeg.exe')
  execFileSync(
    require('electron'),
    [path.join(source, 'art.cjs'), path.join(scenes, 'scenes.html'), art, ffmpeg],
    { env, stdio: 'inherit' }
  )
  return art
}

async function sizeOf(dir) {
  let total = 0
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true }))
    if (entry.isFile()) total += (await stat(path.join(entry.parentPath, entry.name))).size
  return total
}

// The uninstaller removes exactly what was installed, so a stray file in the folder is never lost.
// The right-click menu covers the video types that the app itself accepts.
async function fileList() {
  const main = await readFile(path.join(root, 'desktop/main.cjs'), 'utf8')
  const types = main.match(/const videoExts = '([^']+)'/)[1].split(' ')
  const lines = ['!macro EachVideoType action', ...types.map((ext) => `  !insertmacro \${action} ${ext}`)]
  lines.push('!macroend', '!macro RemoveFiles')
  for (const entry of await readdir(app, { withFileTypes: true }))
    lines.push(
      entry.isDirectory() ? `  RMDir /r "$INSTDIR\\${entry.name}"` : `  Delete "$INSTDIR\\${entry.name}"`
    )
  const file = path.join(work, 'files.nsh')
  await writeFile(file, [...lines, '!macroend', ''].join('\r\n'))
  return file
}

if (process.platform === 'darwin') {
  await buildDmg()
  process.exit()
}
if (process.platform !== 'win32') throw Error('Build the installer on Windows or macOS.')
if (!existsSync(path.join(app, 'Gullp.exe'))) throw Error('Run `npm run package` first.')
const packed = JSON.parse(await readFile(path.join(app, 'resources/app/package.json'), 'utf8'))
if (packed.version !== pkg.version)
  throw Error(
    `release/Gullp is version ${packed.version}, not ${pkg.version}. Run \`npm run package\` again.`
  )
if (!fast) await rm(work, { recursive: true, force: true })
await mkdir(work, { recursive: true })
const compiler = await ensureNsis()
const size = await sizeOf(app)
const output = path.join(root, `release/Gullp-Setup-${pkg.version}.exe`)
const defines = {
  VERSION: pkg.version,
  SIZE_KB: Math.ceil(size / 1024),
  SIZE_MB: Math.ceil(size / 1024 ** 2),
  APP: app,
  ART: await renderArt(),
  FILES: await fileList(),
  ICON: path.join(root, 'release/Gullp.ico'),
  OUTPUT: output,
  ...(fast && { FAST: 1 }),
}
console.log('Compressing the installer. This takes a few minutes.')
const started = Date.now()
const result = spawnSync(
  compiler,
  [
    '/V2',
    '/WX',
    '/INPUTCHARSET',
    'UTF8',
    ...Object.entries(defines).map(([key, value]) => `/D${key}=${value}`),
    path.join(source, 'installer.nsi'),
  ],
  { stdio: 'inherit' }
)
if (result.status !== 0) throw Error('NSIS could not build the installer.')
const { size: built } = await stat(output)
console.log(`Built ${output} (${(built / 1e6).toFixed(0)} MB, ${Math.round((Date.now() - started) / 1000)}s)`)
