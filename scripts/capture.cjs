// Captures the README and GitHub Pages screenshots, banner and demo video from the real app.
// Usage: npm run build && node scripts/capture.cjs [--only=harbour,editor,compare,export,art,demo]
// Stills come first: the banner and link preview are built from the day harbour screenshot.
const { _electron } = require('playwright-core')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const media = path.join(root, 'docs/media')
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean)
const want = (name) => !only.length || only.includes(name)
const exe = process.platform === 'win32' ? '.exe' : ''
const vendor = path.join(root, 'vendor/ffmpeg', process.platform + '-' + process.arch)
const ffmpeg = fs.existsSync(path.join(vendor, 'ffmpeg' + exe)) ? path.join(vendor, 'ffmpeg' + exe) : 'ffmpeg'
const size = { width: 1280, height: 800 }
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

async function launch(work) {
  const app = await _electron.launch({
    env,
    executablePath: require('electron'),
    args: [root, '--user-data-dir=' + path.join(work, 'profile')],
  })
  // Point the clip inbox at an empty folder so no personal recordings appear in captures.
  const videos = path.join(work, 'Videos')
  fs.mkdirSync(videos, { recursive: true })
  await app.evaluate(
    ({ app, BrowserWindow }, { videos, temp, size }) => {
      app.setPath('videos', videos)
      app.setPath('temp', temp)
      const win = BrowserWindow.getAllWindows()[0]
      win.setContentSize(size.width, size.height)
      win.center()
    },
    { videos, temp: work, size }
  )
  const page = await app.firstWindow()
  await page.reload()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  page.setDefaultTimeout(30000)
  await page.locator('.homeCrew .press').waitFor()
  // Let the crew sheets and harbour art finish loading.
  await page.waitForTimeout(1500)
  return { app, page }
}

const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
// High-DPI displays capture at their scale factor, so every still is saved at 1280×800.
async function shot(page, name) {
  const sharp = require('sharp')
  const image = await page.screenshot()
  await sharp(image)
    .resize(size.width, size.height, { fit: 'fill', kernel: 'lanczos3' })
    .png({ palette: true, quality: 95, effort: 10, dither: 0.6 })
    .toFile(path.join(media, name))
  console.log('Saved ' + name)
}
const hardwareReady = (page) =>
  page.waitForFunction(() => !document.body.innerText.includes('Checking hardware'), null, { timeout: 60000 })
async function setTheme(page, dark) {
  const toggle = page.getByRole('button', { name: 'Dark mode' })
  if ((await toggle.getAttribute('aria-pressed')) !== String(dark)) await toggle.click()
  await page.waitForTimeout(1600)
}
async function openSample(page, target) {
  await page.getByPlaceholder('Custom').fill(String(target))
  await click(page, 'Try a sample')
  await page.waitForFunction(() => document.querySelector('.stage video')?.readyState >= 2)
  // Wait for the filmstrip, waveform and hardware detection.
  await page.locator('.waveform').waitFor()
  await hardwareReady(page)
  await page.waitForTimeout(800)
}

async function stills(work) {
  const { app, page } = await launch(work)
  try {
    if (want('harbour')) {
      await setTheme(page, false)
      await page.getByRole('button', { name: /10 MB/ }).click()
      await hardwareReady(page)
      await page.waitForTimeout(900)
      await shot(page, 'harbour-day.png')
      await setTheme(page, true)
      await shot(page, 'harbour-night.png')
    }
    if (want('editor') || want('compare') || want('export')) {
      await setTheme(page, false)
      await openSample(page, 0.4)
      if (want('editor')) {
        await shot(page, 'editor-day.png')
        await setTheme(page, true)
        await shot(page, 'editor-night.png')
      }
      await setTheme(page, true)
      if (want('compare')) {
        await page.getByRole('button', { name: /^Preview/ }).click()
        await page.locator('dialog .qualityBadge').waitFor({ timeout: 120000 })
        await page.getByRole('slider', { name: 'Before and after divider' }).waitFor()
        await page.waitForTimeout(2600)
        await shot(page, 'compare-night.png')
        await page.locator('dialog').getByTitle('Close').click()
      }
      if (want('export')) {
        await click(page, 'Compress video')
        await page.getByText('Ready to share!').waitFor({ timeout: 120000 })
        await page.locator('.fileCard img').waitFor()
        await page.waitForTimeout(1400)
        await shot(page, 'export-ready.png')
      }
    }
  } finally {
    await app.close()
  }
}

// The banner and link preview are small HTML layouts around the day harbour screenshot.
async function art(work) {
  const font = path.join(root, 'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')
  const shotUrl = 'file:///' + path.join(media, 'harbour-day.png').replace(/\\/g, '/')
  const iconUrl = 'file:///' + path.join(root, 'assets/icon.svg').replace(/\\/g, '/')
  const page = (w, h, compact) => `<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: 'DM Sans'; src: url('file:///${font.replace(/\\/g, '/')}') format('woff2'); font-weight: 100 1000; }
    * { margin: 0; box-sizing: border-box }
    body { width: ${w}px; height: ${h}px; overflow: hidden; font-family: 'DM Sans', sans-serif; color: #193551;
      background: linear-gradient(180deg, #f3f9fb 0%, #eef5f8 100%); display: flex; align-items: center;
      padding: 0 ${compact ? 56 : 54}px; gap: ${compact ? 40 : 56}px; position: relative }
    body::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 14px;
      background: linear-gradient(180deg, #f0c45a 0 4px, #36657a 4px) }
    .copy { flex: 0 0 ${compact ? 490 : 500}px }
    .brand { display: flex; align-items: center; gap: 16px; font-weight: 750; font-size: ${compact ? 52 : 46}px;
      letter-spacing: -0.02em; margin-bottom: ${compact ? 26 : 22}px }
    .brand img { width: ${compact ? 72 : 60}px; height: ${compact ? 72 : 60}px }
    .brand b { font-weight: inherit }
    .brand span { color: #e5603f }
    h1 { font-size: ${compact ? 34 : 24}px; line-height: 1.18; font-weight: 750; margin-bottom: 14px; letter-spacing: -0.01em }
    p { font-size: ${compact ? 20 : 17}px; line-height: 1.5; color: #4b6478; margin-bottom: 16px }
    .tags { font-size: ${compact ? 16 : 15}px; font-weight: 650; color: #2c5d6f; white-space: nowrap }
    .frame { flex: 1; align-self: ${compact ? 'center' : 'flex-end'}; margin-bottom: ${compact ? 0 : 8}px;
      border-radius: 12px; overflow: hidden; box-shadow: 0 18px 50px rgb(25 53 81 / 22%), 0 0 0 1px rgb(25 53 81 / 10%) }
    .frame img { display: block; width: 100% }
  </style><body><div class="copy">
    <div class="brand"><img src="${iconUrl}"><b>Gullp<span>!</span></b></div>
    <h1>Shrink videos for Discord, right on your PC.</h1>
    <p>Pick a size limit, trim out the boring bits, compare before and after, and drag the clip straight into chat.</p>
    <div class="tags">Free desktop app for Windows · Works offline · No uploads</div>
  </div><div class="frame"><img src="${shotUrl}"></div></body>`
  const app = await _electron.launch({
    env,
    executablePath: require('electron'),
    args: [path.join(work, 'art-main.cjs')],
  })
  try {
    for (const [name, w, h, compact] of [
      ['banner.png', 1280, 420, false],
      ['og-preview.png', 1200, 630, true],
    ]) {
      const html = path.join(work, name + '.html')
      fs.writeFileSync(html, page(w, h, compact))
      const png = await app.evaluate(
        async ({ BrowserWindow }, { html, w, h }) => {
          const win = new BrowserWindow({ width: w, height: h, show: false, useContentSize: true, frame: false })
          await win.loadFile(html)
          await new Promise((r) => setTimeout(r, 600))
          const image = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h })
          win.destroy()
          return image.toPNG().toString('base64')
        },
        { html, w, h }
      )
      await require('sharp')(Buffer.from(png, 'base64'))
        .resize(w, h, { fit: 'fill', kernel: 'lanczos3' })
        .png({ palette: true, quality: 95, effort: 10, dither: 0.6 })
        .toFile(path.join(media, name))
      console.log('Saved ' + name)
    }
  } finally {
    await app.close()
  }
}

// A real run of the app, recorded from the window's own frames and encoded with the bundled FFmpeg.
async function demo(work) {
  const { app, page } = await launch(work)
  const frames = path.join(work, 'frames')
  fs.mkdirSync(frames, { recursive: true })
  try {
    await setTheme(page, false)
    await page.getByRole('button', { name: /10 MB/ }).click()
    await hardwareReady(page)
    await app.evaluate(({ BrowserWindow }, frames) => {
      const fs = process.mainModule.require('node:fs')
      const path = process.mainModule.require('node:path')
      const win = BrowserWindow.getAllWindows()[0]
      const start = Date.now()
      let index = 0
      globalThis.__frames = []
      let last = -Infinity
      // Timestamp each paint as it arrives and keep at most 30 per second, so saving never lags.
      win.webContents.beginFrameSubscription(false, (image) => {
        const at = Date.now() - start
        if (at - last < 33) return
        last = at
        const file = path.join(frames, String(index++).padStart(5, '0') + '.jpg')
        fs.writeFileSync(file, image.toJPEG(90))
        globalThis.__frames.push([file, at])
      })
    }, frames)
    const pause = (ms) => page.waitForTimeout(ms)
    await pause(2200)
    await setTheme(page, true)
    await pause(1200)
    await page.getByPlaceholder('Custom').fill('0.4')
    await pause(500)
    await click(page, 'Try a sample')
    await page.waitForFunction(() => document.querySelector('.stage video')?.readyState >= 2)
    await page.locator('.waveform').waitFor()
    await pause(1500)
    await click(page, 'Crop')
    await pause(700)
    await click(page, '1:1')
    await pause(500)
    await click(page, 'Done')
    await pause(800)
    await page.getByRole('button', { name: /^Preview/ }).click()
    await page.locator('dialog .qualityBadge').waitFor({ timeout: 120000 })
    await pause(1200)
    const divider = page.getByRole('slider', { name: 'Before and after divider' })
    for (let i = 0; i < 5; i++) {
      await divider.press('ArrowRight')
      await pause(140)
    }
    for (let i = 0; i < 9; i++) {
      await divider.press('ArrowLeft')
      await pause(140)
    }
    await page.locator('dialog').getByTitle('Play').click()
    await pause(2600)
    await page.locator('dialog').getByTitle('Close').click()
    await pause(700)
    await click(page, 'Compress video')
    await page.getByText('Ready to share!').waitFor({ timeout: 120000 })
    await pause(3200)
    const list = await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription()
      return globalThis.__frames
    })
    // Frames arrive only when something repaints, so give each one its real on-screen duration.
    const concat = list
      .map(([file, at], i) => {
        const next = list[i + 1]?.[1] ?? at + 100
        return `file '${file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (next - at) / 1000).toFixed(3)}`
      })
      .join('\n')
    const listFile = path.join(work, 'frames.txt')
    fs.writeFileSync(listFile, concat + `\nfile '${list.at(-1)[0].replace(/\\/g, '/')}'\n`)
    const run = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args])
    run(['-f', 'concat', '-safe', '0', '-i', listFile, '-vf', 'fps=30,scale=1280:800:flags=lanczos,format=yuv420p', '-c:v', 'libx264',
      '-preset', 'slow', '-crf', '20', '-movflags', '+faststart', path.join(media, 'demo.mp4')])
    console.log('Saved demo.mp4 (' + list.length + ' frames)')
    run(['-i', path.join(media, 'demo.mp4'), '-vf',
      'fps=8,scale=720:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
      '-loop', '0', path.join(media, 'demo.gif')])
    console.log('Saved demo.gif')
  } finally {
    await app.close()
  }
}

;(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gullp-capture-'))
  fs.writeFileSync(path.join(work, 'art-main.cjs'), "const { app } = require('electron')\napp.on('window-all-closed', () => {})\n")
  try {
    if (['harbour', 'editor', 'compare', 'export'].some(want)) await stills(work)
    if (want('art')) await art(work)
    if (want('demo')) await demo(work)
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 4 })
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
