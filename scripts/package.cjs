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

// Unsigned and untested: a starting point for the Mac build. Run it on a Mac.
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
  const plist = path.join(bundle, 'Contents/Info.plist')
  fs.writeFileSync(
    plist,
    fs
      .readFileSync(plist, 'utf8')
      .replace(/(<key>CFBundleName<\/key>\s*<string>)[^<]*/, '$1Gullp!')
      .replace(/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*/, '$1Gullp!')
      .replace(/(<key>CFBundleIdentifier<\/key>\s*<string>)[^<]*/, '$1app.gullp')
  )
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
  const png = await sharp(
    new Resvg(fs.readFileSync('assets/icon.svg'), { fitTo: { mode: 'width', value: 256 } }).render().asPng()
  )
    .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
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
