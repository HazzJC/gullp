const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { Resvg } = require('@resvg/resvg-js')
const sharp = require('sharp')
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit')
const pngToIco = require('png-to-ico').default
const pkg = require('../package.json')
const appName = pkg.productName || 'Gullp!'

// FFmpeg and the speech engine ship beside the app in resources, where desktop/main.cjs looks first.
async function bundleTools(resources) {
  for (const tool of ['ffmpeg', 'speech']) {
    const { ensure } = await import(`./${tool}.mjs`)
    const vendor = await ensure()
    const dest = path.join(resources, tool)
    fs.rmSync(dest, { recursive: true, force: true })
    fs.cpSync(vendor, dest, { recursive: true, filter: (file) => path.basename(file) !== 'build.json' })
  }
}

// The interface is in English. Chromium's other languages only add 48 MB.
const languages = ['en-GB.pak', 'en-US.pak']

const appFiles = ['desktop', 'dist', 'assets', 'package.json']

const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })

const drawIcon = (size) =>
  sharp(
    new Resvg(fs.readFileSync('assets/icon.svg'), { fitTo: { mode: 'width', value: size } }).render().asPng()
  )
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()

// Mac icons sit on a rounded tile. Recent versions of macOS shrink any that don't onto a grey one.
async function macIcon(file) {
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#7fd6e4"/><stop offset="1" stop-color="#eaf7f6"/></linearGradient>
    <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#sky)"/></svg>`)
  const whole = await sharp(tile)
    .composite([{ input: await drawIcon(640), gravity: 'centre' }])
    .png()
    .toBuffer()
  const set = path.resolve('release/Gullp.iconset')
  fs.rmSync(set, { recursive: true, force: true })
  fs.mkdirSync(set, { recursive: true })
  for (const size of [16, 32, 128, 256, 512])
    for (const scale of [1, 2])
      await sharp(whole)
        .resize(size * scale)
        .toFile(path.join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`))
  run('iconutil', '-c', 'icns', set, '-o', file)
  fs.rmSync(set, { recursive: true, force: true })
}

// Not signed by Apple, which needs a paid developer account, so macOS asks people to allow it once.
// Run this on a Mac. It builds for the kind of processor it runs on.
async function buildMac() {
  const bundle = path.resolve('release/Gullp.app')
  fs.rmSync(bundle, { recursive: true, force: true })
  fs.cpSync(path.join(path.dirname(require('electron')), '../..'), bundle, {
    recursive: true,
    verbatimSymlinks: true,
  })
  const resources = path.join(bundle, 'Contents/Resources')
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true })
  const dest = path.join(resources, 'app')
  fs.mkdirSync(dest, { recursive: true })
  for (const file of appFiles) fs.cpSync(file, path.join(dest, file), { recursive: true })
  await bundleTools(resources)
  fs.writeFileSync(path.join(dest, 'assets/icon.png'), await drawIcon(256))
  fs.rmSync(path.join(resources, 'electron.icns'), { force: true })
  await macIcon(path.join(resources, 'Gullp.icns'))
  // The helper apps keep Electron's name, which is where Electron looks for them.
  fs.renameSync(path.join(bundle, 'Contents/MacOS/Electron'), path.join(bundle, 'Contents/MacOS/Gullp'))
  const plist = path.join(bundle, 'Contents/Info.plist')
  const info = {
    CFBundleName: appName,
    CFBundleDisplayName: appName,
    CFBundleExecutable: 'Gullp',
    CFBundleIdentifier: 'app.gullp',
    CFBundleIconFile: 'Gullp.icns',
    CFBundleShortVersionString: pkg.version,
    CFBundleVersion: pkg.version,
    LSApplicationCategoryType: 'public.app-category.video',
    NSDesktopFolderUsageDescription: 'Gullp! looks for new screen recordings on your desktop.',
    // Offer Gullp! under Open With for videos, without becoming the default player.
    CFBundleDocumentTypes: [
      {
        CFBundleTypeName: 'Video',
        CFBundleTypeRole: 'Viewer',
        LSHandlerRank: 'Alternate',
        LSItemContentTypes: ['public.movie'],
      },
    ],
  }
  for (const [key, value] of Object.entries(info))
    run(
      'plutil',
      '-replace',
      key,
      ...(typeof value === 'string' ? ['-string', value] : ['-json', JSON.stringify(value)]),
      plist
    )
  // Changing the app broke Electron's signature, and Apple Silicon won't run an app without a valid one.
  const programs = [
    ...['ffmpeg/ffmpeg', 'ffmpeg/ffprobe', 'speech/lib/libonnxruntime.dylib'],
    ...['speech/bin/sherpa-onnx-offline', 'speech/bin/sherpa-onnx-online-speaker-diarization'],
  ]
  for (const file of programs.map((name) => path.join(resources, name)))
    try {
      execFileSync('codesign', ['--verify', '--strict', file], { stdio: 'ignore' })
    } catch {
      run('codesign', '--force', '--sign', '-', file)
    }
  run('codesign', '--force', '--deep', '--sign', '-', bundle)
  run('codesign', '--verify', '--deep', '--strict', bundle)
  console.log('Built ' + bundle)
}

async function build() {
  if (process.platform === 'darwin') return buildMac()
  if (process.platform !== 'win32') throw Error('Build Gullp! on Windows or macOS.')
  const output = path.resolve('release/Gullp')
  const runtime = path.dirname(require('electron'))
  const dest = path.join(output, 'resources/app')
  fs.rmSync(output, { recursive: true, force: true })
  fs.cpSync(runtime, output, {
    recursive: true,
    filter: (file) =>
      !['electron.exe', 'default_app.asar'].includes(path.basename(file)) &&
      (path.basename(path.dirname(file)) !== 'locales' || languages.includes(path.basename(file))),
  })
  fs.mkdirSync(dest, { recursive: true })
  for (const file of appFiles) fs.cpSync(file, path.join(dest, file), { recursive: true })
  await bundleTools(path.join(output, 'resources'))
  const png = await drawIcon(256)
  fs.writeFileSync(path.join(dest, 'assets/icon.png'), png)
  const icon = await pngToIco(png)
  fs.writeFileSync('release/Gullp.ico', icon) // For the installer.
  const ico = Data.IconFile.from(icon)
  const exe = NtExecutable.from(fs.readFileSync(require('electron')), { ignoreCert: true })
  const resources = NtExecutableResource.from(exe)
  const group = Resource.IconGroupEntry.fromEntries(resources.entries)[0]
  Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    group.id,
    group.lang,
    ico.icons.map((icon) => icon.data)
  )
  const info = Resource.VersionInfo.fromEntries(resources.entries)[0]
  const [maj = 1, min = 0, pat = 0] = String(pkg.version || '1.0.0')
    .split('.')
    .map(Number)
  info.setFileVersion(maj, min, pat, 0, 1033)
  info.setProductVersion(maj, min, pat, 0, 1033)
  info.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      CompanyName: appName,
      FileDescription: appName,
      ProductName: appName,
      OriginalFilename: 'Gullp.exe',
      InternalName: appName,
      LegalCopyright: '',
    }
  )
  info.outputToResourceEntries(resources.entries)
  resources.outputResource(exe)
  const file = path.join(output, 'Gullp.exe')
  fs.writeFileSync(file, Buffer.from(exe.generate()))
  console.log('Built ' + file)
}
build().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
