// Captures the README and GitHub Pages screenshots, banners, download buttons and demo from the real app.
// Usage: npm run build && node scripts/capture.cjs [--only=harbour,editor,compare,export,captions,art,demo]
// The captions pictures need Windows, for its voices, and GULLP_MODELS set to a folder made by
// scripts/models.mjs. They are skipped without it.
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
const run = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args])
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

// Stills are taken at double size, so they stay sharp on every screen.
async function launch(work, scale = 2) {
  const profile = path.join(work, 'profile-' + scale)
  fs.mkdirSync(profile, { recursive: true })
  const models = process.env.GULLP_MODELS
  if (models && !fs.existsSync(path.join(profile, 'models')))
    fs.symlinkSync(path.resolve(models), path.join(profile, 'models'), 'junction')
  const app = await _electron.launch({
    env,
    executablePath: require('electron'),
    args: [root, '--force-device-scale-factor=' + scale, '--user-data-dir=' + profile],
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
  await page.addStyleTag({ content: '::-webkit-scrollbar { display: none }' })
  // Let the crew sheets and harbour art finish loading.
  await page.waitForTimeout(1500)
  return { app, page }
}

const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
// Rounds the corners when asked, so the picture sits well on light and dark pages.
async function save(image, name, { width, height, radius = 0 }) {
  const mask = Buffer.from(
    `<svg width="${width}" height="${height}"><rect width="100%" height="100%" rx="${radius}"/></svg>`
  )
  let picture = require('sharp')(image).resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
  if (radius) picture = picture.composite([{ input: mask, blend: 'dest-in' }])
  picture = name.endsWith('.png') ? picture.png({ effort: 10 }) : picture.webp({ quality: 90, effort: 6 })
  await picture.toFile(path.join(media, name))
  console.log('Saved ' + name)
}
const shot = async (page, name) =>
  save(await page.screenshot(), name, { width: size.width * 2, height: size.height * 2 })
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
  await seek(page, 2.6)
  await page.waitForTimeout(3500)
}
// The gull walks in at about two seconds.
const seek = (page, at) =>
  page.evaluate((at) => {
    document.querySelector('.stage video').currentTime = at
  }, at)

async function stills(work) {
  const { app, page } = await launch(work)
  try {
    if (want('harbour')) {
      await setTheme(page, false)
      await page.getByRole('button', { name: /20 MB/ }).click()
      await hardwareReady(page)
      await page.waitForTimeout(900)
      await shot(page, 'harbour-day.webp')
      await setTheme(page, true)
      await shot(page, 'harbour-night.webp')
    }
    if (want('editor') || want('compare') || want('export')) {
      await setTheme(page, false)
      await openSample(page, 0.4)
      if (want('editor')) {
        await shot(page, 'editor-day.webp')
        await setTheme(page, true)
        await shot(page, 'editor-night.webp')
      }
      await setTheme(page, true)
      if (want('compare')) {
        await page.getByRole('button', { name: /^Preview/ }).click()
        await page.locator('dialog .qualityBadge').waitFor({ timeout: 120000 })
        await page.getByRole('slider', { name: 'Before and after divider' }).waitFor()
        await page.getByLabel('Preview time').fill('2.6')
        await page.waitForTimeout(2600)
        await shot(page, 'compare-night.webp')
        await page.locator('dialog').getByTitle('Close').click()
      }
      if (want('export')) {
        await click(page, 'Compress video')
        await page.getByText('Ready to share!').waitFor({ timeout: 120000 })
        await page.locator('.fileCard img').waitFor()
        await page.waitForTimeout(1400)
        await shot(page, 'export-ready.webp')
      }
    }
  } finally {
    await app.close()
  }
}

// A made-up chat over the sample clip, spoken by Windows. Your own voice is on a separate mic track.
const chat = [
  ['you', 'George', 'Wait, did you actually get that on video?'],
  ['mia', 'Zira', 'I did! He ate the whole thing in one go.'],
  ['sam', 'George', 'Post it! The others will never believe us.'],
  ['mia', 'Zira', 'I tried, but the file is too big for Discord.'],
  ['you', 'George', 'No problem. Give me about ten seconds.'],
  ['sam', 'George', 'You are the best. I have to see that again.'],
]
function chatClip(work) {
  const wav = (i) => path.join(work, `line${i}.wav`)
  const script = `
    Add-Type -AssemblyName System.Speech, System.Runtime.WindowsRuntime
    $modern = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]::new()
    $stream = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
    $wait = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' }
    function Save-Line($voice, $text, $file) {
      $found = $modern.GetType()::AllVoices | Where-Object DisplayName -eq "Microsoft $voice"
      if ($found) {
        $modern.Voice = $found
        $task = $wait.MakeGenericMethod($stream).Invoke($null, @($modern.SynthesizeTextToStreamAsync($text)))
        $out = [IO.File]::Create($file)
        [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result).CopyTo($out)
        $out.Close()
      } else {
        $old = New-Object System.Speech.Synthesis.SpeechSynthesizer
        $old.SelectVoice("Microsoft $voice Desktop"); $old.SetOutputToWaveFile($file); $old.Speak($text); $old.Dispose()
      }
    }
    ${chat.map(([, voice, text], i) => `Save-Line '${voice}' '${text}' '${wav(i)}'`).join('\n')}`
  execFileSync('powershell', ['-NoProfile', '-Command', script])
  // Sam is George, lowered: speaker detection can take two similar computer voices for one person.
  // Each track is silent while someone on the other one speaks.
  const track = (name, mine) =>
    chat
      .map(
        ([who], i) =>
          `[${i + 1}:a]aresample=48000${who === 'sam' ? ',asetrate=37500,aresample=48000,atempo=1.2' : ''},apad=pad_dur=0.4${mine === (who === 'you') ? '' : ',volume=0'}[${name}${i}];`
      )
      .join('') + `${chat.map((_, i) => `[${name}${i}]`).join('')}concat=n=${chat.length}:v=0:a=1[${name}]`
  const file = path.join(work, 'Harbour chat.mp4')
  run([
    '-stream_loop',
    '-1',
    '-i',
    path.join(root, 'assets/Snack-time.mp4'),
    ...chat.flatMap((_, i) => ['-i', wav(i)]),
    '-filter_complex',
    track('friends', false) + ';' + track('mic', true),
    '-map',
    '0:v',
    '-map',
    '[friends]',
    '-map',
    '[mic]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-metadata:s:a:0',
    'handler_name=Friends',
    '-metadata:s:a:1',
    'handler_name=Mic',
    '-shortest',
    file,
  ])
  return file
}

async function captions(work) {
  const { app, page } = await launch(work)
  try {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ filePaths: [file] })
    }, chatClip(work))
    await setTheme(page, true)
    await page.getByPlaceholder('Custom').fill('5')
    await page.keyboard.press('Control+o')
    await page.waitForFunction(() => document.querySelector('.stage video')?.readyState >= 2)
    await hardwareReady(page)
    await click(page, 'Advanced controls')
    await page.getByLabel(/Mic/).first().check()
    await page.getByLabel('Auto captions').click()
    await click(page, 'Edit & style captions')
    await page.locator('.captionRow').first().waitFor({ timeout: 180000 })
    const people = page.locator('.person input[type=text]')
    console.log(
      'People found: ' +
        (await people.evaluateAll((all) => all.map((el) => el.value || el.placeholder))).join(', ')
    )
    if ((await people.count()) !== 3) throw Error('Expected three people in the captions clip.')
    for (const [i, name] of [
      [1, 'Mia'],
      [2, 'Sam'],
    ])
      await people.nth(i).fill(name)
    await people.nth(2).blur()
    await page.waitForTimeout(500)
    await shot(page, 'captions-edit.webp')
    await page.getByLabel('Show names').check()
    await click(page, 'Apply captions')
    await page.locator('dialog').waitFor({ state: 'detached' })
    await click(page, 'Advanced controls')
    await seek(page, 6.2)
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('*')) if (el.scrollTop) el.scrollTop = 0
    })
    await page.locator('.liveCaption').waitFor()
    // Let the "Applied" message clear.
    await page.waitForTimeout(6000)
    await shot(page, 'captions.webp')
  } finally {
    await app.close()
  }
}

// The banners and link preview are the app's own harbour with the name in place of the drop area.
async function art(work) {
  const { app, page } = await launch(work)
  try {
    await page.addStyleTag({
      content: `header { opacity: 0 } .targets, footer, .invitation > :not(.homeCrew, .title), .flyby { display: none !important }
        .title { text-align: center; letter-spacing: -0.045em; font-weight: 800; font-size: 104px; line-height: 1 }
        .title span { color: #f05a30 }
        .title p { margin: 14px 0 0; font-size: 25px; font-weight: 650; line-height: 1.35; letter-spacing: -0.015em; color: inherit }`,
    })
    await page.locator('.invitation').evaluate((el) => {
      el.insertAdjacentHTML(
        'beforeend',
        '<div class="title">Gullp<span>!</span><p>Shrink videos to fit Discord, right on your computer.</p></div>'
      )
    })
    for (const dark of [false, true]) {
      await setTheme(page, dark)
      const picture = await page.screenshot({ clip: { x: 0, y: 60, width: 1280, height: 500 } })
      await save(picture, `banner-${dark ? 'night' : 'day'}.webp`, { width: 2560, height: 1000, radius: 36 })
      if (!dark) {
        const preview = await page.screenshot({ clip: { x: 20, y: 0, width: 1240, height: 620 } })
        await save(preview, 'og-preview.png', { width: 1280, height: 640 })
      }
    }
    await buttons(page)
  } finally {
    await app.close()
  }
}

const windowsLogo =
  '<path d="M1 3.5l9.5-1.3v9.1H1zM11.7 2l11.3-1.6v10.9H11.700zM1 12.600h9.500v9.100L1 20.400zM11.700 12.600H23v10.900L11.700 21.900z"/>'
const appleLogo =
  '<path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/>'
async function buttons(page) {
  for (const [name, logo, title, note] of [
    ['download-windows', windowsLogo, 'Download for Windows', 'Windows 10 or 11, 64-bit'],
    ['download-mac', appleLogo, 'Download for Mac', 'Apple Silicon, M1 or newer'],
    ['download-mac-intel', appleLogo, 'Download for Mac', 'Intel processor'],
  ]) {
    await page.evaluate(
      ([logo, title, note]) => {
        document.getElementById('dl')?.remove()
        document.body.insertAdjacentHTML(
          'beforeend',
          `<div id="dl" style="position:fixed;z-index:999;left:0;top:0;width:264px;height:70px;padding:0 0 4px 18px;display:flex;
            align-items:center;gap:15px;background:#ffbe33;box-shadow:inset 0 -4px #dd9511;color:#142f41">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">${logo}</svg>
            <div style="line-height:1.25;letter-spacing:-.015em"><b style="font-size:17px;font-weight:780">${title}</b><br>
            <span style="font-size:13.5px;font-weight:600;opacity:.82">${note}</span></div></div>`
        )
      },
      [logo, title, note]
    )
    const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 264, height: 70 } })
    await save(picture, name + '.webp', { width: 528, height: 140, radius: 24 })
  }
}

// A real run of the app, recorded from the window's own frames and encoded with the bundled FFmpeg.
async function demo(work) {
  const { app, page } = await launch(work, 1)
  const frames = path.join(work, 'frames')
  fs.mkdirSync(frames, { recursive: true })
  try {
    await setTheme(page, false)
    await page.getByRole('button', { name: /20 MB/ }).click()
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
    const began = Date.now()
    const pause = (ms) => page.waitForTimeout(ms)
    await pause(2200)
    await setTheme(page, true)
    await pause(1200)
    await page.getByPlaceholder('Custom').fill('0.4')
    await pause(500)
    await click(page, 'Try a sample')
    await page.waitForFunction(() => document.querySelector('.stage video')?.readyState >= 2)
    await page.locator('.waveform').waitFor()
    await pause(900)
    const opened = (Date.now() - began) / 1000
    await page.getByTitle('Play').click()
    await pause(2700)
    await page.getByTitle('Pause').click()
    await pause(500)
    await click(page, 'Crop')
    await pause(700)
    await click(page, '1:1')
    await pause(500)
    await click(page, 'Done')
    await pause(800)
    await page.getByRole('button', { name: /^Preview/ }).click()
    await page.locator('dialog .qualityBadge').waitFor({ timeout: 120000 })
    await pause(700)
    await page.locator('dialog').getByTitle('Play').click()
    await pause(2700)
    await page.locator('dialog').getByTitle('Pause').click()
    await pause(400)
    const divider = page.getByRole('slider', { name: 'Before and after divider' })
    for (let i = 0; i < 5; i++) {
      await divider.press('ArrowRight')
      await pause(140)
    }
    for (let i = 0; i < 9; i++) {
      await divider.press('ArrowLeft')
      await pause(140)
    }
    await pause(900)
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
    run([
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-vf',
      'fps=30,scale=1280:800:flags=lanczos,format=yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      '20',
      '-movflags',
      '+faststart',
      path.join(media, 'demo.mp4'),
    ])
    console.log('Saved demo.mp4 (' + list.length + ' frames)')
    // The README's copy starts at the editor, because the harbour is already in the banner above it.
    run([
      '-ss',
      opened.toFixed(2),
      '-i',
      path.join(media, 'demo.mp4'),
      '-vf',
      'fps=12,scale=960:-2:flags=lanczos',
      '-c:v',
      'libwebp_anim',
      '-q:v',
      '72',
      '-compression_level',
      '6',
      '-loop',
      '0',
      path.join(media, 'demo.webp'),
    ])
    console.log('Saved demo.webp')
  } finally {
    await app.close()
  }
}

;(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gullp-capture-'))
  try {
    if (['harbour', 'editor', 'compare', 'export'].some(want)) await stills(work)
    if (want('captions')) {
      if (process.env.GULLP_MODELS && process.platform === 'win32') await captions(work)
      else console.log('Skipped the captions pictures: see the note at the top of this file.')
    }
    if (want('art')) await art(work)
    if (want('demo')) await demo(work)
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 4 })
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
