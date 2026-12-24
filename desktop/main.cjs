const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  powerMonitor,
  protocol,
  screen,
  shell,
} = require('electron')
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const https = require('node:https')
const { execFile, spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { pathToFileURL } = require('node:url')

protocol.registerSchemesAsPrivileged([
  { scheme: 'gull', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
])
const appId = 'app.gullp'
if (process.platform === 'win32') app.setAppUserModelId(appId)

// Windows names notifications and picks their icon from the app ID's registration. The installer
// sets this up, but the portable zip has nothing to do it, so the app registers itself (per user, no
// admin) on every launch. This also keeps the icon path right if the folder moves. Windows may keep
// showing a previously cached icon until the next sign-in.
function registerAppIdentity() {
  if (process.platform !== 'win32') return
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${appId}`
  const values = [
    ['DisplayName', 'Gullp!'],
    ['IconUri', path.join(__dirname, '../assets/icon.png')],
    ['IconBackgroundColor', 'FF0B1728'],
  ]
  for (const [name, value] of values)
    execFile(
      'reg.exe',
      ['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'],
      { windowsHide: true },
      () => {}
    )
}

const index = path.join(__dirname, '../dist/index.html')
const mac = process.platform === 'darwin'
const videoExts = 'mp4 mov m4v mkv webm avi wmv flv mpg mpeg ts mts m2ts ogv mxf 3gp'.split(' ')
const videoExtSet = new Set(videoExts.map((e) => '.' + e))
const media = new Map()
const outputs = new Map()
const captionCache = new Map()
const pending = new Set()
const watchers = []
const types = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  gif: 'image/gif',
  jpg: 'image/jpeg',
  png: 'image/png',
}

let win,
  ahead,
  scratch,
  current,
  job,
  waveJob,
  playbackJob,
  engine,
  srt,
  captions,
  planMod,
  finished,
  saved,
  status,
  inboxTimer,
  pendingOpenFile,
  configCache

const configFile = () => path.join(app.getPath('userData'), 'settings.json')
const modelsDir = () => path.join(app.getPath('userData'), 'models')

function readConfig() {
  if (configCache) return configCache
  try {
    configCache = JSON.parse(fs.readFileSync(configFile(), 'utf8'))
  } catch {
    configCache = {}
  }
  return configCache
}
let configWrites = Promise.resolve()
function writeConfig(patch) {
  configCache = { ...readConfig(), ...patch }
  const snapshot = JSON.stringify(configCache, null, 2)
  configWrites = configWrites
    .catch(() => {})
    .then(async () => {
      const target = configFile()
      const dir = path.dirname(target)
      await fsp.mkdir(dir, { recursive: true })
      const partial = target + '.' + randomUUID() + '.tmp'
      try {
        await fsp.writeFile(partial, snapshot, 'utf8')
        await fsp.rename(partial, target)
      } finally {
        await fsp.rm(partial, { force: true }).catch(() => {})
      }
      return configCache
    })
  return configWrites
}
const windowSurface = (dark) => (dark ? '#0b1728' : '#f3f9fb')
let zoom = 1
const overlay = (dark) => ({
  color: '#00000000',
  symbolColor: dark ? '#e0ebff' : '#193551',
  height: Math.round(42 * zoom),
})
// The page is laid out for a window of about 1220 by 845. Grow it on big screens run at 100%, and
// shrink it a little where Windows scaling leaves less height than the editor needs.
function fitZoom() {
  const [width, height] = win.getContentSize()
  const fit =
    height < 660 ? Math.max(0.85, height / 672) : Math.max(1, Math.min(1.6, width / 1440, height / 900))
  zoom = Math.floor(fit * 20 + 0.001) / 20
  if (win.webContents.getZoomFactor() === zoom) return
  win.webContents.setZoomFactor(zoom)
  if (!mac) win.setTitleBarOverlay(overlay(readConfig().dark))
}

function safeOutputBase(file, suffix) {
  const cleaned = path
    .parse(file)
    .name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
  const truncated = (cleaned || 'clip').slice(0, 64).trim() || 'clip'
  return truncated + suffix
}

function uniqueOutputName(baseName, ext, used) {
  const keyOf = (name) => (process.platform === 'win32' ? name.toLowerCase() : name)
  let name = `${baseName}.${ext}`
  let n = 2
  while (used.has(keyOf(name))) {
    name = `${baseName}-${n}.${ext}`
    n++
  }
  used.add(keyOf(name))
  return name
}

function extractVideoArg(argv) {
  for (const arg of argv.slice(app.isPackaged ? 1 : 2)) {
    if (!arg || arg.startsWith('-')) continue
    const ext = path.extname(arg).toLowerCase()
    if (!videoExtSet.has(ext)) continue
    try {
      if (fs.statSync(arg).isFile()) return path.resolve(arg)
    } catch {}
  }
  return undefined
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const file = extractVideoArg(argv)
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
      if (file) win.webContents.send('open-file', file)
    } else if (file) {
      pendingOpenFile = file
    }
  })
  // Finder's Open With, and videos dropped on the Dock icon. This can arrive before the window exists.
  app.on('open-file', (event, file) => {
    event.preventDefault()
    if (!videoExtSet.has(path.extname(file).toLowerCase())) return
    if (win?.isVisible()) {
      if (win.isMinimized()) win.restore()
      win.focus()
      win.webContents.send('open-file', file)
    } else pendingOpenFile = file
  })
}

function url(file) {
  const key = randomUUID()
  media.set(key, file)
  return 'gull://media/' + key
}
async function serve(request) {
  const file = media.get(new URL(request.url).pathname.slice(1))
  if (!file) return new Response(null, { status: 404 })
  let size
  try {
    size = (await fsp.stat(file)).size
  } catch {
    return new Response(null, { status: 404 })
  }
  const match = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/)
  const start = match ? Number(match[1]) : 0
  const end = match?.[2] ? Math.min(size - 1, +match[2]) : size - 1
  if (size === 0 || start > end || start >= size) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  const headers = {
    'Content-Type': types[path.extname(file).slice(1).toLowerCase()] || 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
  }
  if (match) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  const stream = fs.createReadStream(file, { start, end })
  stream.on('error', () => stream.destroy())
  request.signal.addEventListener('abort', () => stream.destroy(), { once: true })
  return new Response(Readable.toWeb(stream), { status: match ? 206 : 200, headers })
}
const inside = (file) => {
  if (!scratch || !file) return false
  const rel = path.relative(scratch, file)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

// Testing every encoder takes 10 seconds or more, so keep the answer until the graphics hardware, its
// driver or FFmpeg changes. A wrong answer is safe: the engine falls back to the CPU by itself.
const hardwareFile = () => path.join(app.getPath('userData'), 'hardware.json')
const hardwareMaxAge = 14 * 24 * 60 * 60 * 1000
async function prepareHardware(version) {
  const info = await app.getGPUInfo('basic').catch(() => undefined)
  const key = [
    version,
    ...(info?.gpuDevice || []).map((d) => [d.vendorId, d.deviceId, d.driverVersion].join(':')).sort(),
  ].join('|')
  const known = await fsp
    .readFile(hardwareFile(), 'utf8')
    .then(JSON.parse)
    .catch(() => undefined)
  if (known?.key === key && known.found?.cpu && Date.now() - known.at < hardwareMaxAge) {
    engine.remember(known.found)
    return
  }
  engine
    .detect((found) => send('devices', found))
    .then((found) => fsp.writeFile(hardwareFile(), JSON.stringify({ key, at: Date.now(), found })))
    .catch(() => {})
}

// Prefer the copy of FFmpeg shipped with the app, then one on the PATH.
async function locate() {
  const exe = process.platform === 'win32' ? '.exe' : ''
  const target = `${process.platform}-${process.arch}`
  const candidates = [
    [path.join(process.resourcesPath, 'ffmpeg'), 'bundled'],
    [path.join(__dirname, '../vendor/ffmpeg', target), 'bundled'],
  ]
    .filter(([dir]) => fs.existsSync(path.join(dir, 'ffmpeg' + exe)))
    .map(([dir, source]) => [
      { ffmpeg: path.join(dir, 'ffmpeg' + exe), ffprobe: path.join(dir, 'ffprobe' + exe) },
      source,
    ])
  candidates.push([{ ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }, 'system'])
  for (const [paths, source] of candidates) {
    if (source === 'bundled' && !fs.existsSync(paths.ffprobe)) continue
    engine.configure(paths)
    try {
      const version = await engine.version()
      await prepareHardware(version)
      return { ready: true, source, version }
    } catch {}
  }
  return { ready: false }
}
// The speech engine ships beside FFmpeg. Without it, captions still work with Whisper.
function speechRuntime() {
  const name = process.platform === 'win32' ? 'sherpa-onnx-offline.exe' : 'sherpa-onnx-offline'
  return [
    path.join(process.resourcesPath, 'speech/bin'),
    path.join(__dirname, '../vendor/speech', `${process.platform}-${process.arch}`, 'bin'),
  ].find((dir) => fs.existsSync(path.join(dir, name)))
}
async function getStatus(refresh) {
  if (refresh || !status) status = locate()
  const found = await status
  if (!found.ready) status = undefined
  return { ...found, platform: process.platform }
}

async function clear() {
  const dropped = dropAhead()
  waveJob?.abort()
  waveJob = undefined
  const playback = playbackJob
  playbackJob = undefined
  playback?.controller.abort()
  media.clear()
  outputs.clear()
  captionCache.clear()
  engine?.clearEnergyCache?.()
  current = finished = saved = undefined
  const old = scratch
  scratch = undefined
  // The playback copy writes into the scratch folder, so let FFmpeg exit before deleting it.
  if (playback) await playback.promise
  await dropped
  if (old) await fsp.rm(old, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }).catch(() => {})
}

// Build the playback copy in the background so the editor opens straight away. Exports and
// previews read the original file, so only the editor's player waits for this.
function startPlayback(file, source, dir, id) {
  const controller = new AbortController()
  const target = path.join(dir, 'playback.' + (source.proxyExt || 'mp4'))
  const tell = (...args) => {
    if (current?.id === id) send('playback', id, ...args)
  }
  let last = 0
  const promise = engine
    .proxy(file, source, target, controller.signal, (_label, value) => {
      const now = Date.now()
      if (now - last < 100) return
      last = now
      tell('progress', Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)))
    })
    .then(
      (out) => {
        if (!controller.signal.aborted && current?.id === id) tell('ready', url(out || target))
      },
      (e) => {
        if (!controller.signal.aborted) tell('error', e?.message || 'Could not prepare playback.')
      }
    )
  playbackJob = { controller, promise, id }
  pending.add(promise)
  promise.finally(() => pending.delete(promise))
}
const trusted = (event) => event.senderFrame?.url === pathToFileURL(index).href
function handler(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!trusted(event)) throw Error('Unknown window')
    const work = Promise.resolve(fn(...args))
    pending.add(work)
    try {
      return await work
    } finally {
      pending.delete(work)
    }
  })
}
function task(name, fn) {
  handler(name, async (...args) => {
    if (job) throw Error('Another job is in progress.')
    job = new AbortController()
    const { signal } = job
    try {
      const result = await fn(
        signal,
        (label, value, detail) => {
          if (win && !win.isDestroyed()) {
            const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
            win.webContents.send('progress', label, clamped, detail)
            win.setProgressBar(clamped)
          }
        },
        ...args
      )
      signal.throwIfAborted()
      return result
    } catch (e) {
      if (signal.aborted) throw Error('Cancelled')
      throw e
    } finally {
      job = undefined
      if (win && !win.isDestroyed()) win.setProgressBar(-1)
    }
  })
}

// ---------- Clip inbox watcher ----------
function recordingFolders() {
  const dirs = []
  const custom = Array.isArray(readConfig().inboxDirs) ? readConfig().inboxDirs : []
  for (const dir of custom) {
    if (typeof dir === 'string' && dir) dirs.push([dir, path.basename(dir) || dir, 1])
  }
  try {
    const videos = app.getPath('videos')
    if (process.platform === 'win32') {
      dirs.push(
        [videos, 'Videos', 0],
        [path.join(videos, 'Captures'), 'Xbox Game Bar', 0],
        [path.join(videos, 'NVIDIA'), 'ShadowPlay', 1],
        [path.join(videos, 'OBS'), 'OBS', 1],
        [path.join(videos, 'Medal'), 'Medal', 1],
        [path.join(videos, 'SteelSeries Moments'), 'SteelSeries Moments', 1]
      )
    } else if (mac) {
      const home = app.getPath('home')
      dirs.push([path.join(home, 'Movies'), 'Movies', 0], [path.join(home, 'Desktop'), 'Desktop', 0])
    } else {
      dirs.push([videos, 'Videos', 0])
    }
  } catch {}
  const seen = new Set()
  return dirs.filter(([dir]) => {
    const key = path.resolve(dir).toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    try {
      return fs.statSync(dir).isDirectory()
    } catch {
      return false
    }
  })
}

// macOS asks before an app may look at the desktop and some other folders, and whatever touches one is
// stuck until that's answered. Let a helper process do the waiting, and leave the folder out until then.
const asked = new Set()
const askers = new Set()
function readyFolders() {
  const folders = recordingFolders()
  if (!mac) return folders
  return folders.filter(([dir]) => {
    if (asked.has(dir)) return ![...askers].some((child) => child.dir === dir)
    asked.add(dir)
    const child = spawn('/bin/ls', [dir], { stdio: 'ignore' })
    child.dir = dir
    askers.add(child)
    const done = () => {
      if (!askers.delete(child) || !win || win.isDestroyed()) return
      startInboxWatchers()
      scheduleInboxRefresh()
    }
    child.on('error', done)
    child.on('exit', done)
    return false
  })
}

async function scanInbox() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const found = []
  const seen = new Set()
  const inspectDir = async (dir, label, depth) => {
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory() && depth > 0) {
        await inspectDir(fullPath, label, depth - 1)
        continue
      }
      if (!entry.isFile()) continue
      const lower = entry.name.toLowerCase()
      const ext = path.extname(lower)
      if (!videoExtSet.has(ext)) continue
      if (/-gullp\b/i.test(entry.name) || /-part\d+\b/i.test(entry.name)) continue
      const seenKey =
        process.platform === 'win32' ? path.resolve(fullPath).toLowerCase() : path.resolve(fullPath)
      if (seen.has(seenKey)) continue
      try {
        const st = await fsp.stat(fullPath)
        if (st.size < 16384 || st.mtimeMs < cutoff) continue
        // Skip files modified within the last 1.5s that may still be recording/writing.
        if (Date.now() - st.mtimeMs < 1500) continue
        seen.add(seenKey)
        found.push({ path: fullPath, name: entry.name, bytes: st.size, mtime: st.mtimeMs, folder: label })
      } catch {}
    }
  }
  for (const [dir, label, depth] of readyFolders()) {
    await inspectDir(dir, label, depth)
  }
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, 6)
}

function scheduleInboxRefresh() {
  clearTimeout(inboxTimer)
  inboxTimer = setTimeout(async () => {
    if (!win || win.isDestroyed()) return
    const clips = await scanInbox().catch(() => [])
    if (!win.isDestroyed()) win.webContents.send('inbox-update', clips)
  }, 1800) // Wait past scanInbox's 1.5 second guard for files still being written.
}

function startInboxWatchers() {
  for (const w of watchers.splice(0)) {
    try {
      w.close()
    } catch {}
  }
  for (const [dir, , depth] of readyFolders()) {
    try {
      const w = fs.watch(dir, { recursive: depth > 0 && (process.platform === 'win32' || mac) }, () =>
        scheduleInboxRefresh()
      )
      w.on('error', () => {})
      watchers.push(w)
    } catch {}
  }
}

// ---------- Windows Explorer right-click menu ----------
function runReg(args) {
  return new Promise((resolve, reject) => {
    execFile('reg.exe', args, { windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(Error(stderr || err.message)) : resolve(stdout)
    )
  })
}
const regEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
async function contextMenuStatus() {
  if (process.platform !== 'win32') return { supported: false, enabled: false }
  try {
    await runReg(['query', 'HKCU\\Software\\Classes\\SystemFileAssociations\\.mp4\\shell\\Gullp'])
    return { supported: true, enabled: true }
  } catch {
    return { supported: true, enabled: false }
  }
}
async function setContextMenu(enabled) {
  if (process.platform !== 'win32') return { supported: false, enabled: false }
  const exe = process.execPath
  const cmd = app.isPackaged ? `"${exe}" "%1"` : `"${exe}" "${path.resolve(__dirname, '..')}" "%1"`
  const iconPath = app.isPackaged ? exe : path.join(__dirname, '../assets/icon.png')
  const lines = ['Windows Registry Editor Version 5.00', '']
  for (const ext of videoExts) {
    const key = `HKEY_CURRENT_USER\\Software\\Classes\\SystemFileAssociations\\.${ext}\\shell\\Gullp`
    if (enabled) {
      lines.push(
        `[${key}]`,
        `@="Compress with Gullp!"`,
        `"Icon"="${regEscape(iconPath)}"`,
        '',
        `[${key}\\command]`,
        `@="${regEscape(cmd)}"`,
        ''
      )
    } else {
      lines.push(`[-${key}]`, '')
    }
  }
  const tmpReg = path.join(app.getPath('temp'), `gullp-reg-${randomUUID()}.reg`)
  try {
    await fsp.writeFile(tmpReg, '\uFEFF' + lines.join('\r\n'), 'utf16le')
    await runReg(['import', tmpReg])
  } finally {
    await fsp.rm(tmpReg, { force: true }).catch(() => {})
  }
  return contextMenuStatus()
}

// ---------- Clipboard file copy ----------
function buildCFDropBuffer(files) {
  const fileBuf = Buffer.from(files.join('\0') + '\0\0', 'utf16le')
  const header = Buffer.alloc(20)
  header.writeUInt32LE(20, 0) // DROPFILES.pFiles
  header.writeUInt32LE(1, 16) // DROPFILES.fWide (UTF-16LE)
  return Buffer.concat([header, fileBuf])
}
function copyFileToClipboard(file) {
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      try {
        clipboard.writeBuffer('CF_HDROP', buildCFDropBuffer([file]))
        resolve(true)
        return
      } catch {}
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -LiteralPath $env:GULLP_CLIP_FILE'],
        { env: { ...process.env, GULLP_CLIP_FILE: file }, windowsHide: true },
        (err) => (err ? reject(err) : resolve(true))
      )
    } else if (mac) {
      const escaped = file.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      execFile('osascript', ['-e', `set the clipboard to POSIX file "${escaped}"`], (err) =>
        err ? reject(err) : resolve(true)
      )
    } else {
      resolve(false)
    }
  })
}

// ---------- Notifications ----------
function notifyDone(title, body, enabled) {
  if (enabled === false || !Notification.isSupported()) return
  if (win && !win.isDestroyed() && win.isFocused() && !win.isMinimized()) return
  try {
    const n = new Notification({
      title,
      body,
      icon: path.join(__dirname, '../assets/icon.png'),
    })
    n.on('click', () => {
      if (!win || win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.focus()
    })
    n.show()
  } catch {}
}

// ---------- Speech models & captions ----------
// Files are checked against their hash when they arrive, so the right size is enough from then on.
function hasFiles(files) {
  return files.every(({ file, size, unpacked }) => {
    try {
      return fs.statSync(path.join(modelsDir(), file)).size === (unpacked || size)
    } catch {
      return false
    }
  })
}
const filesFor = (id) =>
  id === 'speakers'
    ? srt.speakerModel.files
    : [...srt.captionModels[id].files, ...(id === 'parakeet' ? srt.speakerModel.files : [])]
function captionStatusSync() {
  const engineReady = !!speechRuntime()
  const total = (files) => files.reduce((sum, f) => sum + f.size, 0)
  const models = {}
  for (const id of Object.keys(srt.captionModels)) {
    const supported = id !== 'parakeet' || engineReady
    const ready = supported && hasFiles(srt.captionModels[id].files)
    models[id] = { id, supported, ready, size: total(filesFor(id).filter((f) => ready || !hasFiles([f]))) }
  }
  const ids = Object.keys(models)
  const preferred = readConfig().captionModel
  const active = models[preferred]?.ready ? preferred : ids.find((id) => models[id].ready)
  return {
    ready: !!active,
    active: active || (engineReady ? 'parakeet' : 'base'),
    models,
    speakers: {
      supported: engineReady,
      ready: engineReady && hasFiles(srt.speakerModel.files),
      size: total(srt.speakerModel.files),
    },
  }
}
const needModel = 'Download a speech model in Settings or turn off auto captions.'
// Make sure the caption track covers everything the clip shows, listening only to what it doesn't have
// yet. Lines the user has edited are never replaced unless they ask for a fresh start with `force`.
async function ensureCaptions(signal, report, edit, force = false) {
  if (!current) throw Error('Open a video first.')
  const { file, source } = current
  const status = captionStatusSync()
  const p = planMod.plan(source, edit)
  const language = edit.captionSettings?.language || 'auto'
  const model = captions.captionModelFor(status, language)
  const key = captions.captionKey(edit, p.tracks, model)
  const own = edit.captionTrack
  let track
  if (!force) track = own?.edited ? own : captionCache.get(key) || (own?.key === key ? own : undefined)
  const missing = captions.missingRanges(
    captions.captionRanges(p.spans, source.duration),
    track?.ranges || []
  )
  if (track && (!missing.length || !model)) return { track, cached: true }
  if (!model)
    throw Error(
      status.ready
        ? 'Parakeet can’t caption that language. Download Whisper Base in Settings, or choose another language.'
        : needModel
    )
  await fsp.mkdir(modelsDir(), { recursive: true })
  const fresh = await engine.transcribe(
    file,
    source,
    edit,
    missing,
    { runtime: speechRuntime(), models: modelsDir(), model, speakers: status.speakers.ready },
    signal,
    report,
    track
  )
  const merged = captions.mergeTracks(track, { ...fresh, key, edited: false })
  if (!merged.edited && current?.file === file) captionCache.set(key, merged)
  return { track: merged, cached: false }
}

// Carries on from whatever is already in `dest`, so a lost connection doesn't waste a large download.
async function downloadFile(fileUrl, dest, size, signal, onProgress) {
  const hash = createHash('sha256')
  let have = await fsp.stat(dest).then(
    (st) => st.size,
    () => 0
  )
  if (have > size) {
    await fsp.rm(dest, { force: true })
    have = 0
  }
  if (have) for await (const chunk of fs.createReadStream(dest, { signal })) hash.update(chunk)
  if (have === size) return hash.digest('hex')
  return fetchRest(fileUrl, dest, have, hash, signal, onProgress)
}
function fetchRest(fileUrl, dest, have, hash, signal, onProgress, redirects = 5) {
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = new URL(fileUrl)
    } catch {
      reject(Error('Invalid download URL.'))
      return
    }
    if (parsed.protocol !== 'https:') {
      reject(Error('Refusing insecure non-HTTPS download URL.'))
      return
    }
    const req = https.get(fileUrl, { signal, headers: have ? { range: `bytes=${have}-` } : {} }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume()
        const nextUrl = new URL(res.headers.location, fileUrl).href
        fetchRest(nextUrl, dest, have, hash, signal, onProgress, redirects - 1).then(resolve, reject)
        return
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume()
        reject(Error(`Download failed (HTTP ${res.statusCode}).`))
        return
      }
      // A server that ignores the range sends the whole file again.
      const from = res.statusCode === 206 ? have : 0
      const sum = from ? hash : createHash('sha256')
      let received = from
      let lastReport = 0
      res.on('data', (chunk) => {
        received += chunk.length
        sum.update(chunk)
        const now = Date.now()
        if (now - lastReport >= 80) {
          lastReport = now
          onProgress(received)
        }
      })
      pipeline(res, fs.createWriteStream(dest, { flags: from ? 'a' : 'w' }), { signal }).then(() => {
        onProgress(received)
        resolve(sum.digest('hex'))
      }, reject)
    })
    req.setTimeout(30000, () => {
      req.destroy(Error('Download timed out. Check your connection and try again.'))
    })
    req.on('error', reject)
  })
}

// ---------- IPC Handlers ----------
handler('status', (refresh) => getStatus(refresh))
// Hardware detection takes a few seconds, so it arrives separately from the FFmpeg check.
handler('devices', async () => ((await getStatus()).ready ? engine.detect() : {}))
handler('cancel', () => job?.abort())
handler('reset', () => {
  if (!job) return clear()
})
handler('reveal', (file) => {
  const target = file || saved
  if (target && fs.existsSync(target)) shell.showItemInFolder(target)
})
handler('getConfig', () => readConfig())
handler('setConfig', (patch) => {
  const allowed = {}
  if (typeof patch?.dark === 'boolean') {
    allowed.dark = patch.dark
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(windowSurface(patch.dark))
      if (!mac) win.setTitleBarOverlay(overlay(patch.dark))
    }
  }
  if (typeof patch?.lastTarget === 'number' && Number.isFinite(patch.lastTarget))
    allowed.lastTarget = patch.lastTarget
  if (typeof patch?.lastSaveDir === 'string') allowed.lastSaveDir = patch.lastSaveDir
  if (Object.hasOwn(srt.captionModels, patch?.captionModel)) allowed.captionModel = patch.captionModel
  if (typeof patch?.dismissedClip === 'number' && Number.isFinite(patch.dismissedClip))
    allowed.dismissedClip = patch.dismissedClip
  if (Array.isArray(patch?.inboxDirs)) {
    allowed.inboxDirs = patch.inboxDirs.filter((d) => typeof d === 'string' && d)
    setImmediate(() => {
      startInboxWatchers()
      scheduleInboxRefresh()
    })
  }
  return writeConfig(allowed)
})
handler('inbox', () => scanInbox())
handler('pickInboxDir', async () => {
  const result = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Choose recordings folder to watch',
  })
  const dir = result.filePaths[0]
  if (!dir) return readConfig().inboxDirs || []
  const existing = Array.isArray(readConfig().inboxDirs) ? readConfig().inboxDirs : []
  const next = existing.some((d) => path.resolve(d).toLowerCase() === path.resolve(dir).toLowerCase())
    ? existing
    : [...existing, dir]
  await writeConfig({ inboxDirs: next })
  startInboxWatchers()
  scheduleInboxRefresh()
  return next
})
handler('removeInboxDir', async (dir) => {
  const existing = Array.isArray(readConfig().inboxDirs) ? readConfig().inboxDirs : []
  const next = existing.filter(
    (d) => path.resolve(d).toLowerCase() !== path.resolve(String(dir)).toLowerCase()
  )
  await writeConfig({ inboxDirs: next })
  startInboxWatchers()
  scheduleInboxRefresh()
  return next
})
handler('contextMenu', () => contextMenuStatus())
handler('setContextMenu', (enabled) => setContextMenu(!!enabled))
handler('captionStatus', () => captionStatusSync())
handler('setCaptionModel', async (id) => {
  if (Object.hasOwn(srt.captionModels, id)) await writeConfig({ captionModel: id })
  return captionStatusSync()
})
handler('removeCaptions', async (id) => {
  const files = id === 'speakers' ? srt.speakerModel.files : srt.captionModels[id]?.files || []
  for (const { file, sha256 } of files)
    for (const name of [file, sha256.slice(0, 16) + '.part'])
      await fsp.rm(path.join(modelsDir(), name), { force: true }).catch(() => {})
  return captionStatusSync()
})
// Some models arrive as an archive holding one large file.
async function unpackModel(def, archive, signal) {
  const folder = await fsp.mkdtemp(path.join(modelsDir(), 'work-'))
  try {
    const tar =
      process.platform === 'win32'
        ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
        : 'tar'
    // Relative names, because tar can't open paths with letters outside the system's code page.
    await new Promise((resolve, reject) =>
      execFile(
        tar,
        ['-xf', path.basename(archive), '-C', path.basename(folder), def.member],
        { cwd: modelsDir(), windowsHide: true, signal },
        (error) => (error ? reject(Error('Could not unpack the speech model. Try again.')) : resolve())
      )
    )
    const file = path.join(folder, def.member)
    const hash = createHash('sha256')
    for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk)
    if (hash.digest('hex') !== def.unpackedSha256)
      throw Error('Downloaded speech model failed integrity verification. Try again.')
    await fsp.rename(file, path.join(modelsDir(), def.file))
  } finally {
    await fsp.rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}
task('downloadCaptions', async (signal, report, id) => {
  if (id !== 'speakers' && !Object.hasOwn(srt.captionModels, id)) throw Error('Unknown speech model.')
  if ((id === 'speakers' || id === 'parakeet') && !speechRuntime())
    throw Error('This copy of Gullp! is missing its speech engine. Reinstall Gullp! to restore it.')
  const { label } = id === 'speakers' ? srt.speakerModel : srt.captionModels[id]
  const files = filesFor(id).filter((f) => !hasFiles([f]))
  const total = Math.max(
    1,
    files.reduce((sum, f) => sum + f.size, 0)
  )
  let done = 0
  for (const def of files) {
    const dest = path.join(modelsDir(), def.file)
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    // Kept if the download stops early, so the next try carries on from there.
    const partial = path.join(modelsDir(), def.sha256.slice(0, 16) + '.part')
    const sha256 = await downloadFile(def.url, partial, def.size, signal, (received) =>
      report(
        `Downloading ${label}`,
        Math.min(1, (done + received) / total),
        `${((done + received) / 1e6).toFixed(1)} MB / ${Math.round(total / 1e6)} MB`
      )
    )
    if (sha256 !== def.sha256) {
      await fsp.rm(partial, { force: true }).catch(() => {})
      throw Error('Downloaded speech model failed integrity verification. Try again.')
    }
    if (def.member) {
      await unpackModel(def, partial, signal)
      await fsp.rm(partial, { force: true }).catch(() => {})
    } else await fsp.rename(partial, dest)
    done += def.size
  }
  if (id !== 'speakers') await writeConfig({ captionModel: id })
  return captionStatusSync()
})
task('transcribe', (signal, report, edit, force = false) => ensureCaptions(signal, report, edit, !!force))
// The file has to match the exported clip, so its times follow the trim, cuts and speed.
handler('saveSrt', async (edit) => {
  const track = edit?.captionTrack
  if (!current || !track) return
  const p = planMod.plan(current.source, edit)
  let cues = captions.cuesForSpans(track.cues, p.spans, p.speed)
  if (edit.captionSettings?.speakerNames) cues = captions.nameCues(cues, track.speakers)
  const content = srt.formatSrt(cues)
  if (!content) throw Error('There are no captions in the part of the video you’re keeping.')
  const baseName = safeOutputBase(current.file, '.srt')
  const { filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(defaultSaveDir(), baseName),
    filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }],
  })
  if (!filePath) return
  const dest = filePath.toLowerCase().endsWith('.srt') ? filePath : filePath + '.srt'
  await fsp.writeFile(dest, content, 'utf8')
  await writeConfig({ lastSaveDir: path.dirname(dest) }).catch(() => {})
  return dest
})
handler('choose', async () => {
  const result = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: 'Videos', extensions: videoExts },
      { name: 'All files', extensions: ['*'] },
    ],
  })
  return result.filePaths[0]
})
handler('waveform', (trackOrTracks = 0, bins = 400) => {
  if (!current) return []
  waveJob?.abort()
  waveJob = new AbortController()
  const { signal } = waveJob
  return engine.waveform(current.file, current.source, signal, trackOrTracks, bins).catch(() => [])
})
task('load', async (signal, report, file) => {
  if (!file) file = path.join(__dirname, '../assets/Snack-time.mp4')
  report('Checking your video', 0)
  const source = await engine.probe(file, signal)
  signal.throwIfAborted()
  await clear()
  scratch = await fsp.mkdtemp(path.join(app.getPath('temp'), 'gullp-'))
  const id = randomUUID()
  current = { file, source, id }
  if (source.proxy) startPlayback(file, source, scratch, id)
  return { ...source, id, preparing: source.proxy, url: source.proxy ? '' : url(file) }
})
task('proxy', async (signal, report) => {
  if (!current || !scratch) throw Error('Open a video first.')
  // A forced H.264 copy replaces any background copy still being made.
  const playback = playbackJob
  playbackJob = undefined
  playback?.controller.abort()
  await playback?.promise
  const output = path.join(scratch, 'fallback.mp4')
  await engine.proxy(current.file, current.source, output, signal, report, true)
  return url(output)
})
task('playable', async (signal, report, src) => {
  const file = media.get(new URL(src).pathname.slice(1))
  if (!file || !inside(file)) throw Error('That video is no longer available.')
  const output = path.join(scratch, randomUUID() + '-playback.mp4')
  await engine.playable(file, output, signal, report)
  return url(output)
})
task('scan', (signal, report, trackOrTracks) => {
  if (!current) throw Error('Open a video first.')
  return engine.scan(current.file, current.source, signal, report, trackOrTracks)
})
task('highlights', (signal, report, trackOrTracks) => {
  if (!current) throw Error('Open a video first.')
  return engine.highlights(current.file, current.source, signal, report, trackOrTracks)
})

// ---------- Head start ----------
// Once the settings have been still for a moment, start the export in the background. If the user
// then asks for exactly that export, it is already finished or well on its way.
const aheadKey = (edit) => {
  // The device follows from the encoder setting, and hardware detection may only just have finished.
  const { notify, sampleLength, whisperGpu, batchMixTracks, headStart, animations, device, ...rest } = edit
  return JSON.stringify([current?.id, rest])
}
let aheadTurn = 0
async function dropAhead() {
  const old = ahead
  ahead = undefined
  if (!old) return
  old.controller.abort()
  const result = await old.promise.catch(() => undefined)
  if (result) await fsp.rm(result.folder, { recursive: true, force: true }).catch(() => {})
}
// Leave out anything slow, large or likely to be noticed: laptops on battery, long CPU encodes, GIFs
// and captions that still need transcribing.
async function worthStarting(edit) {
  if (edit.codec === 'gif' || edit.mode === 'quality' || edit.captions) return false
  if (powerMonitor.isOnBatteryPower()) return false
  const device = edit.device || (await engine.chooseDevice(edit.encoder, edit.codec))
  const p = planMod.plan(current.source, { ...edit, device })
  if (!p.valid || p.copy || p.estimate > 200) return false
  return device !== 'cpu' || (p.outputW * p.outputH * p.frameRate * p.duration) / 1e6 < 2000
}
handler('headStart', async (edit, token) => {
  const turn = ++aheadTurn
  if (!edit) return ahead?.done ? undefined : dropAhead()
  if (!current || !scratch || job) return false
  const key = aheadKey(edit)
  if (ahead?.key === key) {
    ahead.token = token
    if (ahead.done) send('head-start', token, 1)
    return true
  }
  await dropAhead()
  const { id } = current || {}
  if (!id || !(await worthStarting(edit))) return false
  // Another click may have opened a video, started a job or asked for different settings meanwhile.
  if (turn !== aheadTurn || ahead || job || current?.id !== id) return false
  const controller = new AbortController()
  const pace = engine.pacer()
  const mine = {
    key,
    token,
    controller,
    pace,
    last: ['Compressing your video', 0],
    report: undefined,
    done: false,
  }
  let told = 0
  mine.promise = renderExport(
    controller.signal,
    (...args) => {
      mine.last = args
      mine.report?.(...args)
      const now = Date.now()
      if (ahead !== mine || now - told < 100) return
      told = now
      send('head-start', mine.token, Math.max(0, Math.min(0.99, args[1] || 0)))
    },
    edit,
    { pace }
  )
  ahead = mine
  pending.add(mine.promise)
  mine.promise
    .then(
      () => {
        mine.done = true
        if (ahead === mine) send('head-start', mine.token, 1)
      },
      () => {
        // Let the real export show the error, if the user ever asks for it.
        if (ahead === mine) send('head-start', mine.token)
      }
    )
    .finally(() => pending.delete(mine.promise))
  return true
})
// Take over the head start when it matches, and report its progress from here on.
async function claimAhead(signal, report, edit) {
  if (!ahead || ahead.key !== aheadKey(edit)) return
  const mine = ahead
  ahead = undefined
  mine.pace.hurry()
  mine.report = report
  if (!mine.done) report(...mine.last)
  const stop = () => mine.controller.abort()
  signal.addEventListener('abort', stop, { once: true })
  const result = await mine.promise.catch(() => undefined)
  signal.removeEventListener('abort', stop)
  signal.throwIfAborted()
  return result
}

// Render a full export into its own folder. Nothing else changes until publish() is called.
async function renderExport(signal, report, edit, options = {}) {
  const ext = engine.extension(edit.codec)
  const began = performance.now()
  const folder = path.join(scratch, randomUUID())
  const output = path.join(folder, safeOutputBase(current.file, '-gullp.' + ext))
  const { file, source } = current
  try {
    await fsp.mkdir(folder)
    const result = await engine.encode(file, source, edit, output, null, signal, report, options)
    const image = path.join(folder, 'thumb.jpg')
    const thumb =
      ext !== 'gif' &&
      (await engine.thumbnail(output, result.duration, image).then(
        () => true,
        () => false
      ))
    signal.throwIfAborted()
    return {
      folder,
      output,
      ext,
      thumb: thumb ? image : undefined,
      elapsed: performance.now() - began,
      result,
    }
  } catch (e) {
    await fsp.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    throw e
  }
}
function publish({ output, ext, thumb, elapsed, result }, extra = {}, notify) {
  const id = randomUUID()
  const name = path.basename(output)
  finished = output
  saved = undefined
  outputs.clear()
  outputs.set(id, { file: output, thumb: ext === 'gif' ? output : thumb || '', name, ext })
  const sizeText =
    result.bytes < 1e6 ? Math.round(result.bytes / 1000) + ' KB' : (result.bytes / 1e6).toFixed(2) + ' MB'
  notifyDone('Gullp! finished compressing', `${name} · ${sizeText}`, notify)
  return {
    ...result,
    ...extra,
    id,
    url: url(output),
    name,
    ext,
    elapsed,
    thumb: ext === 'gif' ? url(output) : thumb && url(thumb),
  }
}

const tracksFor = async (signal, report, edit) =>
  edit.captions && current.source.audio && planMod.plan(current.source, edit).tracks.length
    ? (await ensureCaptions(signal, report, edit)).track
    : undefined
task('encode', async (signal, report, edit, position) => {
  if (!current || !scratch) throw Error('Open a video first.')
  if (position == null) {
    const ready = await claimAhead(signal, report, edit)
    if (ready) return publish(ready, {}, edit.notify)
  }
  // Any other head start only competes with this job. Keep a finished one in case it's wanted later.
  if (position == null || !ahead?.done) await dropAhead()
  const ext = engine.extension(edit.codec)
  const folder = path.join(scratch, randomUUID())
  const output = path.join(folder, 'preview.' + ext)
  try {
    const captionTrack = await tracksFor(signal, report, edit)
    const options = { captionTrack }
    if (position == null) {
      const made = await renderExport(signal, report, edit, options)
      return publish(made, { captionTrack }, edit.notify)
    }
    await fsp.mkdir(folder)
    const result = await engine.encode(
      current.file,
      current.source,
      edit,
      output,
      position,
      signal,
      report,
      options
    )
    // A GIF image has no seek/play controls. Decode the actual GIF into a
    // seekable comparison copy so both sides follow the same clock.
    let playback = output
    if (ext === 'gif') {
      playback = path.join(folder, 'comparison.mp4')
      await engine.playable(output, playback, signal, report, result.duration)
    }
    const { beforeFile, ...rest } = result
    return {
      ...rest,
      url: url(playback),
      beforeUrl: beforeFile ? url(beforeFile) : undefined,
      name: path.basename(output),
      ext,
      captionTrack,
    }
  } catch (e) {
    await fsp.rm(folder, { recursive: true, force: true }).catch(() => {})
    throw e
  }
})
// A graphics card has time for several encodes at once, which finishes a batch almost twice as fast.
// One CPU encode already uses every core.
const laneCount = (device, count) => (device === 'cpu' ? 1 : Math.min(3, count))
async function inLanes(lanes, count, signal, fn) {
  let next = 0
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (next < count && !signal.aborted) await fn(next++)
    })
  )
}
// Combine the progress of several encodes into one bar that never moves backwards.
function tally(count, report) {
  const values = Array(count).fill(0)
  let completed = 0
  const tell = (i, value, detail) => {
    values[i] = Math.max(values[i], Math.min(1, value || 0))
    report(values.reduce((sum, v) => sum + v, 0) / count, completed, detail)
  }
  tell.done = (i, detail) => {
    completed++
    tell(i, 1, detail)
  }
  return tell
}
task('encodeSplit', async (signal, report, edit, parts) => {
  if (!current || !scratch) throw Error('Open a video first.')
  if (edit.codec === 'gif') throw Error('Splitting is not supported for GIFs.')
  await dropAhead()
  const total = Math.max(2, Math.min(24, Math.round(parts)))
  const ext = engine.extension(edit.codec)
  const baseName = safeOutputBase(current.file, '')
  const captionTrack = await tracksFor(signal, report, edit)
  const results = Array(total)
  // Keep the previous export usable until all new parts have finished.
  const staged = new Map()
  const folders = []
  const { file, source } = current
  const device = edit.device || (await engine.chooseDevice(edit.encoder, edit.codec))
  const lanes = laneCount(device, total)
  const tell = tally(total, (value, completed) =>
    report(`Splitting into ${total} parts`, value, `${completed} of ${total} parts done`)
  )
  // One failed part stops the others, because a video with a piece missing is no use.
  const halt = new AbortController()
  const stopped = AbortSignal.any([signal, halt.signal])
  let failure
  await inLanes(lanes, total, stopped, async (i) => {
    try {
      const folder = path.join(scratch, randomUUID())
      folders.push(folder)
      await fsp.mkdir(folder)
      const output = path.join(folder, `${baseName}-part${i + 1}.${ext}`)
      const result = await engine.encode(
        file,
        source,
        edit,
        output,
        null,
        stopped,
        (_label, value) => tell(i, value),
        {
          part: { index: i, total },
          captionTrack,
          shared: lanes > 1,
        }
      )
      const id = randomUUID()
      const name = path.basename(output)
      const image = path.join(folder, 'thumb.jpg')
      const thumb = await engine.thumbnail(output, result.duration, image).then(
        () => url(image),
        () => undefined
      )
      staged.set(id, { file: output, thumb: image, name, ext })
      results[i] = {
        ...result,
        id,
        url: url(output),
        name,
        ext,
        thumb,
        captionTrack,
        part: { index: i + 1, total },
      }
      tell.done(i)
    } catch (e) {
      failure ??= e
      halt.abort()
    }
  })
  if (failure || signal.aborted) {
    for (const [id, file] of media) if (folders.includes(path.dirname(file))) media.delete(id)
    await Promise.allSettled(folders.map((folder) => fsp.rm(folder, { recursive: true, force: true })))
    throw failure || Error('Cancelled')
  }
  outputs.clear()
  for (const { id } of results) outputs.set(id, staged.get(id))
  finished = staged.get(results[0].id).file
  saved = undefined
  notifyDone('Gullp! finished splitting', `${total} parts ready for ${baseName}`, edit.notify)
  return results
})
task('batchEncode', async (signal, report, files, options) => {
  if (!Array.isArray(files) || !files.length) throw Error('Drop at least one video to batch compress.')
  const validFiles = files.filter((f) => {
    if (typeof f !== 'string' || !f) return false
    try {
      return fs.statSync(f).isFile()
    } catch {
      return false
    }
  })
  if (!validFiles.length) throw Error('None of the dropped videos could be found.')
  await clear()
  const dir = await fsp.mkdtemp(path.join(app.getPath('temp'), 'gullp-'))
  scratch = dir
  const ext = engine.extension(options.codec)
  const count = validFiles.length
  const results = Array(count)
  const staged = new Map()
  const usedNames = new Set()
  const names = validFiles.map((file) => uniqueOutputName(safeOutputBase(file, '-gullp'), ext, usedNames))
  const lanes = laneCount(await engine.chooseDevice(options.encoder, options.codec || 'h264'), count)
  const tell = tally(count, (value, completed, detail) =>
    report(`Compressing ${count} videos`, value, `${completed} of ${count} done · ${detail}`)
  )
  await inLanes(lanes, count, signal, async (i) => {
    const file = validFiles[i]
    const labelBase = path.basename(file)
    try {
      tell(i, 0, labelBase)
      const source = await engine.probe(file, signal)
      const folder = path.join(dir, randomUUID())
      await fsp.mkdir(folder)
      const outName = names[i]
      const output = path.join(folder, outName)
      const tracks = source.audio
        ? options.batchMixTracks && source.audioTracks?.length > 1
          ? source.audioTracks.map((_, idx) => idx)
          : [0]
        : []
      const edit = {
        start: 0,
        end: source.duration,
        cuts: [],
        crop: { x: 0, y: 0, w: 1, h: 1 },
        target: options.target || 20,
        useMiB: !!options.useMiB,
        mode: options.mode || 'size',
        crf: options.crf,
        rate: 0,
        height: 0,
        fps: 0,
        audio: 0,
        muted: false,
        tracks,
        trackVolumes: {},
        denoise: false,
        normalize: false,
        speed: 1,
        captions: false,
        keepOriginal: options.keepOriginal !== false,
        codec: options.codec || 'h264',
        encoder: options.encoder || 'auto',
        slow: !!options.slow,
        notify: options.notify !== false,
      }
      const res = await engine.encode(
        file,
        source,
        edit,
        output,
        null,
        signal,
        (_label, value) => tell(i, value, labelBase),
        { shared: lanes > 1 }
      )
      const id = randomUUID()
      let thumb
      if (ext !== 'gif') {
        const image = path.join(folder, 'thumb.jpg')
        thumb = await engine.thumbnail(output, res.duration, image).then(
          () => url(image),
          () => undefined
        )
      }
      staged.set(id, {
        file: output,
        thumb: ext === 'gif' ? output : path.join(folder, 'thumb.jpg'),
        name: outName,
        ext,
      })
      results[i] = {
        ...res,
        id,
        url: url(output),
        name: outName,
        sourceName: labelBase,
        sourceBytes: source.bytes,
        ext,
        thumb: thumb || (ext === 'gif' ? url(output) : undefined),
      }
    } catch (e) {
      if (signal.aborted) return
      results[i] = {
        sourceName: labelBase,
        name: labelBase,
        ext,
        error: e?.message || 'Could not compress this file.',
      }
    }
    tell.done(i, labelBase)
  })
  if (signal.aborted) {
    await clear()
    signal.throwIfAborted()
  }
  outputs.clear()
  // Lanes finish in any order. Keep the order the files were dropped in.
  for (const { id } of results) if (id) outputs.set(id, staged.get(id))
  const firstOk = results.find((r) => r.id)
  finished = firstOk ? staged.get(firstOk.id).file : undefined
  saved = undefined
  const okCount = results.filter((r) => r.id).length
  notifyDone('Gullp! batch complete', `${okCount} of ${validFiles.length} videos ready`, options.notify)
  return results
})
handler('discard', async (src) => {
  const key = new URL(src).pathname.slice(1)
  const file = media.get(key)
  if (!file || !inside(file) || file === current?.file) return
  media.delete(key)
  if (file === finished) finished = undefined
  for (const [id, item] of outputs.entries()) {
    if (item.file === file) outputs.delete(id)
  }
  const folder = path.dirname(file)
  if (folder !== scratch) {
    for (const [id, other] of media) if (path.dirname(other) === folder) media.delete(id)
  }
  await fsp
    .rm(folder === scratch ? file : folder, { recursive: true, force: true, maxRetries: 3 })
    .catch(() => {})
})
function defaultSaveDir() {
  const last = readConfig().lastSaveDir
  if (last) {
    try {
      if (fs.statSync(last).isDirectory()) return last
    } catch {}
  }
  return app.getPath('videos')
}
handler('save', async (id) => {
  const item =
    (id && outputs.get(id)) ||
    (finished
      ? { file: finished, name: path.basename(finished), ext: path.extname(finished).slice(1) }
      : null)
  if (!item) return
  const ext = item.ext
  const { filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(defaultSaveDir(), item.name),
    filters: [{ name: ext.toUpperCase() + ' file', extensions: [ext] }],
  })
  if (!filePath) return
  const dest = filePath.toLowerCase().endsWith('.' + ext) ? filePath : filePath + '.' + ext
  if (dest !== filePath && fs.existsSync(dest))
    throw Error(`That ${ext.toUpperCase()} already exists. Choose another filename.`)
  if (current && path.resolve(dest).toLowerCase() === path.resolve(current.file).toLowerCase())
    throw Error('Choose a new filename to preserve the original.')
  // Copy to a sibling before replacing a confirmed destination.
  const partial = dest + '.' + randomUUID() + '.tmp'
  try {
    await fsp.copyFile(item.file, partial, fs.constants.COPYFILE_EXCL)
    await fsp.rename(partial, dest)
  } catch (e) {
    if (e?.code === 'EBUSY' || e?.code === 'EPERM')
      throw Error('That file is open in another app. Close it or choose a different filename.')
    throw e
  } finally {
    await fsp.rm(partial, { force: true }).catch(() => {})
  }
  if (!id) saved = dest
  await writeConfig({ lastSaveDir: path.dirname(dest) }).catch(() => {})
  return dest
})
handler('saveAll', async () => {
  const items = [...outputs.values()]
  if (!items.length) return
  const result = await dialog.showOpenDialog(win, {
    defaultPath: defaultSaveDir(),
    properties: ['openDirectory', 'createDirectory'],
    title: 'Choose folder for exported clips',
  })
  const dir = result.filePaths[0]
  if (!dir) return
  // The folder picker never asks for overwrite confirmation; deduplicate internal collisions too.
  const used = new Set()
  const destinations = items.map((item) => {
    const ext = item.ext || path.extname(item.name).slice(1)
    const base = path.parse(item.name).name
    return path.join(dir, uniqueOutputName(base, ext, used))
  })
  const conflict = destinations.find((dest) => fs.existsSync(dest))
  if (conflict) throw Error(path.basename(conflict) + ' already exists. Choose another folder.')
  const created = []
  try {
    for (const [index, item] of items.entries()) {
      await fsp.copyFile(item.file, destinations[index], fs.constants.COPYFILE_EXCL)
      created.push(destinations[index])
    }
  } catch (e) {
    await Promise.allSettled(created.map((dest) => fsp.rm(dest, { force: true })))
    throw e
  }
  await writeConfig({ lastSaveDir: dir }).catch(() => {})
  return dir
})
const savedOrFinished = () => (saved && fs.existsSync(saved) ? saved : finished)
handler('copy', async (id) => {
  const item = (id && outputs.get(id)) || (finished ? { file: savedOrFinished() } : null)
  if (!item?.file || !fs.existsSync(item.file)) return false
  return copyFileToClipboard(item.file)
})
// Drag the finished file out of the window, for example into a Discord message.
ipcMain.on('drag', (event, id) => {
  const item = id && outputs.get(id)
  const file = item?.file || savedOrFinished()
  if (!trusted(event) || !file || !fs.existsSync(file)) return
  const thumb = item?.thumb || path.join(path.dirname(finished || file), 'thumb.jpg')
  let icon = fs.existsSync(thumb) ? nativeImage.createFromPath(thumb) : nativeImage.createEmpty()
  if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(__dirname, '../assets/icon.png'))
  else icon = icon.resize({ width: 120 })
  event.sender.startDrag({ file, icon })
})

app.whenReady().then(async () => {
  if (!gotLock) return
  registerAppIdentity()
  pendingOpenFile ||= extractVideoArg(process.argv)
  engine = await import('./engine.mjs')
  srt = await import('./srt.mjs')
  captions = await import('./captions.mjs')
  // A crash can leave audio behind.
  for (const name of await fsp.readdir(modelsDir()).catch(() => []))
    if (name.startsWith('work-'))
      void fsp.rm(path.join(modelsDir(), name), { recursive: true, force: true }).catch(() => {})
  planMod = await import('./plan.mjs')
  status = locate()
  protocol.handle('gull', serve)
  // A 1080p laptop at 150% scaling has about 672 pixels of height, so never ask for more than fits.
  const area = screen.getPrimaryDisplay().workAreaSize
  win = new BrowserWindow({
    width: Math.min(1220, area.width),
    height: Math.min(845, area.height),
    minWidth: Math.min(920, area.width),
    minHeight: Math.min(600, area.height),
    show: false,
    title: 'Gullp!',
    backgroundColor: windowSurface(readConfig().dark),
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../assets/icon.png'),
    ...(mac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } }
      : {
          titleBarStyle: 'hidden',
          titleBarOverlay: overlay(readConfig().dark),
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Lets the editor switch between a video's audio tracks.
      enableBlinkFeatures: 'AudioVideoTracks',
    },
  })
  if (!mac) win.setMenu(null)
  // macOS needs an app menu for copy and paste. Leave out Undo and Redo so Cmd+Z reaches the editor.
  else
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        {
          label: 'Edit',
          submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
        },
        { role: 'windowMenu' },
      ])
    )
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  // The page needs no permissions, apart from the video player's own fullscreen button.
  win.webContents.session.setPermissionRequestHandler((_w, permission, callback) =>
    callback(permission === 'fullscreen')
  )
  win.on('focus', () => scheduleInboxRefresh())
  win.on('resize', fitZoom)
  win.webContents.on('did-finish-load', fitZoom)
  startInboxWatchers()
  await win.loadFile(index)
})
// Wait for React to install its listener before delivering an Explorer launch.
ipcMain.on('open-ready', (event) => {
  if (!trusted(event)) return
  if (!win.isVisible()) win.show()
  if (pendingOpenFile) {
    const file = pendingOpenFile
    pendingOpenFile = undefined
    win.webContents.send('open-file', file)
  }
})
app.on('window-all-closed', () => app.quit())
// Direct app.quit() skips window-all-closed. Wait for file handles and jobs in either case.
app.once('will-quit', async (event) => {
  for (const child of askers) child.kill()
  for (const w of watchers.splice(0)) {
    try {
      w.close()
    } catch {}
  }
  // An idle app has no file handles to drain. Let Electron finish this quit event.
  if (!job && !ahead && !waveJob && !playbackJob && !scratch && pending.size === 0) return
  event.preventDefault()
  waveJob?.abort()
  playbackJob?.controller.abort()
  job?.abort()
  ahead?.controller.abort()
  await Promise.allSettled(pending)
  await clear()
  setImmediate(() => app.quit())
})
