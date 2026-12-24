const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const { mkdtemp, rm, readdir, readFile, writeFile } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const packaged = process.argv.includes('--packaged')
const executablePath = packaged
  ? process.env.GULLP_APP ||
    path.resolve(process.platform === 'darwin' ? 'release/Gullp.app/Contents/MacOS/Gullp' : 'release/Gullp/Gullp.exe')
  : require('electron')
const env = { ...process.env }
// The page behind a dialog stays inert until its closing animation has begun, about a frame later.
const closed = (page) => page.locator('dialog').waitFor({ state: 'detached' })
delete env.ELECTRON_RUN_AS_NODE

test(
  'welcome animations, reduced motion and quitting without loading a file',
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'gullp-welcome-'))
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }))
    const app = await _electron.launch({
      env,
      executablePath,
      args: [...(packaged ? [] : ['.']), '--user-data-dir=' + dir],
    })
    const child = app.process()
    try {
      const page = await app.firstWindow()
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const press = page.locator('.homeCrew .press')
      await press.waitFor()
      const positions = await press.evaluate((el) => {
        const [jump] = el.getAnimations()
        jump.pause()
        const duration = jump.effect.getComputedTiming().duration
        return Array.from({ length: 65 }, (_, i) => {
          jump.currentTime = ((i + 0.5) / 64) * duration
          return getComputedStyle(el).backgroundPosition.split(' ').map(parseFloat)
        })
      })
      for (const [index, [x, y]] of positions.entries()) {
        assert.equal(Math.round((x * 7) / 100), index % 8)
        assert.equal(Math.round((y * 7) / 100), Math.floor((index % 64) / 8))
      }
      const shore = await page.locator('.shore').evaluate((el) => {
        const beam = el.querySelector('.lightSweep')
        const breaker = el.querySelector('.breaker')
        const surf = breaker.getAnimations({ subtree: true })
        const { delay, duration } = surf[0].effect.getComputedTiming()
        const sample = (phase) => {
          for (const animation of surf) {
            animation.pause()
            animation.currentTime = duration * phase + delay
          }
          return ['.crest', '.spray', '.wash'].map((part) =>
            Number(getComputedStyle(breaker.querySelector(part)).opacity)
          )
        }
        return { sweeping: beam.getAnimations().length > 0, phases: [0.28, 0.4, 0.57].map(sample) }
      })
      assert.ok(shore.sweeping)
      const [approach, impact, retreat] = shore.phases
      assert.ok(approach[0] > 0.8 && approach[1] === 0)
      assert.ok(impact[1] > 0.9 && retreat[1] === 0 && retreat[2] > 0.5)
      const fish = await page
        .locator('.skipper')
        .first()
        .evaluate((el) => {
          const [jump] = el.querySelector('.fish').getAnimations()
          const [splash] = el.querySelector('g:last-child .fishDrops').getAnimations()
          const { duration, delay } = jump.effect.getComputedTiming()
          jump.pause()
          jump.currentTime = delay + duration * 0.05
          return {
            peak: new DOMMatrix(getComputedStyle(jump.effect.target).transform).m42,
            landing: (splash.effect.getComputedTiming().delay - delay) / duration,
          }
        })
      assert.ok(fish.peak < -40 && Math.abs(fish.landing - 0.09) < 0.001)
      await page.locator('.drop').dispatchEvent('dragover')
      await page.locator('.homeCrew .deliver').waitFor()
      await page.locator('.drop').dispatchEvent('dragleave')
      await press.waitFor()
      const preset = page.getByRole('button', { name: /50 MB/ })
      await preset.click()
      assert.equal(await preset.getAttribute('aria-pressed'), 'true')
      assert.equal(
        await preset.locator('svg').evaluate((el) => getComputedStyle(el).animationName),
        'checkSize'
      )
      const theme = page.getByRole('button', { name: 'Dark mode' })
      await theme.click()
      await page.waitForFunction(
        () =>
          document.querySelector('.settingSun').getBoundingClientRect().top >
          document.querySelector('.moon').getBoundingClientRect().bottom
      )
      assert.equal(await theme.getAttribute('aria-pressed'), 'true')
      await page.reload()
      await page.locator('[data-theme=dark] .lookout .sleep').waitFor()
      assert.equal(
        await page.locator('.meteor').evaluate((el) => getComputedStyle(el).animationName),
        'shootingStar'
      )
      assert.equal(
        await page.locator('.lightSweep').evaluate((el) => getComputedStyle(el).animationName),
        'nightSweep'
      )
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.waitForFunction(() => document.getAnimations().length === 0)
      assert.ok(
        await page.locator('.lightSweep').evaluate((el) => Number(getComputedStyle(el).opacity) > 0.8)
      )
      await theme.click()
      assert.equal(await theme.getAttribute('aria-pressed'), 'false')
      assert.equal(await press.evaluate((el) => getComputedStyle(el).backgroundPosition), '0% 0%')
    } finally {
      await app.close()
    }
    assert.equal(child.exitCode, 0)
  }
)

test('crop, preview, zoom, edit, compress, watch and save', { timeout: 300000 }, async (t) => {
  const { probe, configure } = await import('../desktop/engine.mjs')
  const vendor = path.resolve('vendor/ffmpeg', process.platform + '-' + process.arch)
  const exe = process.platform === 'win32' ? '.exe' : ''
  if (require('node:fs').existsSync(path.join(vendor, 'ffprobe' + exe)))
    configure({ ffmpeg: path.join(vendor, 'ffmpeg' + exe), ffprobe: path.join(vendor, 'ffprobe' + exe) })
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gullp-ui-'))
  const dest = path.join(dir, 'Snack-time-gullp.mp4')
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }))
  const app = await _electron.launch({
    env,
    executablePath,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(dir, 'profile')],
  })
  try {
    await app.evaluate(({ app }, dir) => app.setPath('temp', dir), dir)
    const page = await app.firstWindow()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    await page.locator('.homeCrew .press').waitFor()
    assert.equal(await page.title(), 'Gullp!')
    assert.equal(await page.locator('.brand').textContent(), 'Gullp!')
    await page.evaluate(async () => {
      for (const name of [
        'snip',
        'wave',
        'sleep',
        'shine',
        'fly',
        'press',
        'scan',
        'cheer',
        'listen',
        'deliver',
      ]) {
        const image = new Image()
        image.src = './crew/' + name + '.webp'
        await image.decode()
        if (image.width < 1200 || image.height < 1200) throw Error('Missing animation sheet for ' + name)
      }
    })
    const press = page.locator('.homeCrew .press')
    const frame = await press.evaluate((el) => getComputedStyle(el).backgroundPosition)
    await page.waitForFunction(
      (prev) => getComputedStyle(document.querySelector('.homeCrew .press')).backgroundPosition !== prev,
      frame
    )
    await click('Settings')
    // Everyday switches come first. Turning animation off stops every one of them.
    const animations = page.getByRole('checkbox', { name: 'Animations' })
    await page.getByRole('checkbox', { name: /Head start/ }).waitFor()
    assert.equal(await page.getByRole('combobox').count(), 0)
    await animations.uncheck()
    await page.waitForFunction(() => document.getAnimations().length === 0)
    await animations.check()
    await page.waitForFunction(() => document.getAnimations().length > 0)
    await page.getByRole('tab', { name: 'Advanced' }).click()
    await page.getByRole('combobox').first().waitFor()
    await page
      .locator('dialog')
      .getByText(/FFmpeg 9/)
      .waitFor()
    await page
      .locator('dialog')
      .getByText(/Auto captions model/)
      .waitFor()
    await page
      .locator('dialog')
      .getByText(/^(Found|No supported)/)
      .waitFor()
    await page.getByRole('tab', { name: 'Simple' }).click()
    await page
      .locator('dialog')
      .getByText(/Notify when an export finishes/)
      .waitFor()
    await page.locator('dialog').getByTitle('Close').click()
    await closed(page)
    await page.getByPlaceholder('Custom').fill('0.4')
    await click('Try a sample')
    await page.waitForFunction(() => document.querySelector('.stage video')?.readyState >= 2)
    await page.getByTitle('Mute and remove audio').click()
    // The crew step aside in short windows, as on a small Mac screen.
    const short = await page.evaluate(() => matchMedia('(max-height: 700px)').matches)
    const crew = (job) => page.locator('.compact .' + job).waitFor({ state: short ? 'attached' : 'visible' })
    await crew('listen')
    await page.getByTitle('Restore audio').click()
    await click('Dark mode')
    await click('Advanced controls')
    await page.getByLabel('Speed', { exact: true }).selectOption('2')
    await page.getByLabel('Format', { exact: true }).selectOption('gif')
    await click('Preview 2.5s')
    await page.waitForFunction(() => {
      const [after, before] = document.querySelectorAll('dialog video')
      return after?.currentTime > 0.25 && Math.abs(before.currentTime - after.currentTime) < 0.15
    })
    await page.keyboard.press('Escape')
    await closed(page)
    await page.getByLabel('Format', { exact: true }).selectOption('h264')
    await click('Reset to auto')
    await click('Advanced controls')
    await click('Crop')
    await page.locator('.cropper .snip').waitFor()
    await page.locator('.compact .trimmings i').first().waitFor({ state: 'attached' })
    await click('1:1')
    await click('Done')
    await click('Preview 5s')
    await page.getByText('Compare preview').waitFor()
    await page.locator('dialog .qualityBadge').waitFor()
    assert.match(await page.locator('dialog .qualityBadge').innerText(), /Quality\s+\d+\/100/)
    const before = page.locator('.comparisonLabel.before')
    const after = page.locator('.comparisonLabel.after')
    assert.match(await before.innerText(), /Original/)
    assert.match(await after.innerText(), /Compressed/)
    assert.ok((await before.boundingBox()).x < (await after.boundingBox()).x)
    await click('After')
    assert.equal(await before.count(), 0)
    await page.keyboard.down('b')
    await before.waitFor()
    assert.equal(await after.count(), 0)
    await page.keyboard.up('b')
    await after.waitFor()
    await click('Split')
    const divider = page.getByRole('slider', { name: 'Before and after divider' })
    await divider.press('ArrowRight')
    assert.equal(await divider.getAttribute('aria-valuenow'), '55')
    await page.locator('dialog').getByTitle('Zoom in').click()
    await page.locator('dialog').getByTitle('Play').click()
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('dialog video')).every((v) => v.currentTime > 0.25)
    )
    const bounds = await page.locator('.compareFrame').boundingBox()
    assert.ok(bounds?.width > 200 && bounds?.height > 200)
    await page.locator('dialog').getByTitle('Close').click()
    await closed(page)
    await page.getByText(/Updated from preview/).waitFor()
    await page.getByTitle('Zoom in timeline').click()
    await page.getByRole('button', { name: '2×' }).waitFor()
    await page.getByTitle('Reset timeline zoom').click()
    await page.keyboard.press('.')
    await page.keyboard.press('i')
    await page.locator('.toast').waitFor()
    await page.keyboard.press('Control+z')
    await click('Find downtime')
    await page.getByText('Review downtime').waitFor()
    await click('Done')
    const start = page.locator('.timeField').first()
    await start.fill('0.5')
    await start.press('Enter')
    await click('Start cut')
    const trimGull = await page.locator('.trimGull').boundingBox()
    const playButton = await page.locator('.editing .playbar button').first().boundingBox()
    assert.ok(
      trimGull.y >= playButton.y + playButton.height,
      'Cut animation must clear the playback controls'
    )
    const strip = await page.locator('.strip').boundingBox()
    await page.mouse.click(strip.x + strip.width * 0.4, strip.y + 15)
    await page.getByRole('button', { name: /^End cut/ }).click()
    await page.locator('.offcut').waitFor()
    await page.locator('.cuts button').waitFor()
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => !document.querySelector('.cuts button'))
    await page.locator('.toast').waitFor()
    await page.keyboard.press('Control+Shift+z')
    await page.locator('.cuts button').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Auto', exact: true }).count(), 0)
    await page.locator('.recipe .badge').waitFor()
    await click('Advanced controls')
    const resolution = page.getByRole('slider', { name: 'Resolution' })
    await page.locator('.notches').getByRole('button', { name: '360', exact: true }).click()
    assert.match(await resolution.getAttribute('aria-valuetext'), /^360p/)
    await resolution.press('ArrowLeft')
    assert.match(await resolution.getAttribute('aria-valuetext'), /^240p/)
    await page.getByRole('slider', { name: 'Video bitrate' }).press('ArrowLeft')
    await crew('shine')
    await page.getByRole('button', { name: 'Reset to auto' }).waitFor()
    await app.evaluate(({ dialog }, dir) => {
      dialog.showSaveDialog = async (_window, options) => ({
        filePath: dir + '/' + options.defaultPath.split(/[\\/]/).pop(),
      })
    }, dir)
    await click('Compress video')
    await page.locator('.successCrew .cheer').waitFor()
    assert.match(await page.locator('.fileCard').innerText(), /Snack-time-gullp\.mp4/)
    await page.locator('.fileCard img').waitFor()
    await page.getByRole('button', { name: 'Copy to clipboard' }).waitFor()
    // Closing the result keeps the export until it is replaced.
    await page.locator('dialog').getByTitle('Close').click()
    await closed(page)
    await page.getByRole('button', { name: '20 MB', exact: true }).click()
    await page.getByRole('button', { name: /Unsaved export/ }).click()
    await page.getByText('Ready to share!').waitFor()
    assert.match(await page.locator('.finished h2').innerText(), /0\.4 MB/)
    await click('Watch full export')
    await page.waitForFunction(() => document.querySelector('.finished video')?.readyState >= 2)
    await page.locator('.finished video').evaluate((video) => video.requestFullscreen())
    await page.waitForFunction(() => document.fullscreenElement?.matches('.finished video'))
    // macOS ignores a request to leave while it is still animating in.
    if (process.platform === 'darwin') await page.waitForTimeout(3000)
    await page.evaluate(() => document.exitFullscreen())
    await page.waitForFunction(() => !document.fullscreenElement)
    await page.getByText('Ready to share!').waitFor()
    await click('Save MP4')
    await page.getByText('Video saved').waitFor()
    const result = await probe(dest)
    assert.equal(result.codec, 'h264')
    assert.ok(
      result.width === result.height &&
        result.audio &&
        result.bytes <= 400000 &&
        Math.abs(result.duration - 3) < 0.1,
      JSON.stringify(result)
    )
    await page.locator('dialog').getByTitle('Close').click()
    await closed(page)
    await page.getByRole('button', { name: /Saved export/ }).waitFor()
    await page.getByTitle('Close video').click()
    await page.getByText('Close this video?').waitFor()
    await page.locator('dialog').getByRole('button', { name: 'Close video' }).click()
    await page.getByText('Drop a video here').waitFor()
    await click('Try a sample')
    await click('Compress video')
    await page.getByText('Ready to share!').waitFor()
    await page.keyboard.press('Escape')
    await closed(page)
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ filePaths: [process.cwd() + '/assets/Snack-time.mp4'] })
    })
    await page.keyboard.press('Control+o')
    await page.getByText("Your compressed video hasn't been saved").waitFor()
    await click('Keep editing')
    // A folder picker does not confirm replacement. Preserve all files on collision.
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ filePaths: [dir] })
    }, dir)
    const names = await page.evaluate(async () => {
      const parts = await window.gull.encodeSplit(
        {
          start: 0,
          end: 5,
          cuts: [],
          crop: { x: 0, y: 0, w: 1, h: 1 },
          target: 1,
          codec: 'h264',
          encoder: 'cpu',
        },
        2
      )
      return parts.map((part) => part.name)
    })
    await writeFile(path.join(dir, names[1]), 'preserve me')
    await assert.rejects(
      page.evaluate(() => window.gull.saveAll()),
      /already exists/
    )
    assert.equal(await readFile(path.join(dir, names[1]), 'utf8'), 'preserve me')
    assert.ok(!(await readdir(dir)).includes(names[0]))
    assert.ok((await readdir(dir)).some((name) => name.startsWith('gullp-')))
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
  assert.equal(
    (await readdir(dir)).some((name) => name.startsWith('gullp-')),
    false
  )
})

test('head start, batch order and remembered hardware', { timeout: 300000 }, async (t) => {
  const { execFileSync } = require('node:child_process')
  const fs = require('node:fs')
  const vendor = path.resolve('vendor/ffmpeg', process.platform + '-' + process.arch)
  const exe = process.platform === 'win32' ? '.exe' : ''
  const ffmpeg = fs.existsSync(path.join(vendor, 'ffmpeg' + exe))
    ? path.join(vendor, 'ffmpeg' + exe)
    : 'ffmpeg'
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gullp-ahead-'))
  const profile = path.join(dir, 'profile')
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }))
  // Different lengths, so parallel encodes finish out of order.
  const clips = [9, 2, 4, 3].map((seconds, i) => {
    const file = path.join(dir, `clip${i}.mp4`)
    execFileSync(ffmpeg, [
      ...[
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=s=1280x720:r=30:d=${seconds},noise=alls=20:allf=t`,
      ],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', file],
    ])
    return file
  })
  const launch = async () => {
    const app = await _electron.launch({
      env,
      executablePath,
      args: [...(packaged ? [] : ['.']), '--user-data-dir=' + profile],
    })
    await app.evaluate(({ app, powerMonitor }, dir) => {
      app.setPath('temp', dir)
      powerMonitor.isOnBatteryPower = () => false
    }, dir)
    const page = await app.firstWindow()
    page.setDefaultTimeout(30000)
    return { app, page }
  }
  let { app, page } = await launch()
  const scratch = () => fs.readdirSync(dir).filter((name) => /^gullp-\w{6}$/.test(name))
  const exports = () => scratch().flatMap((name) => fs.readdirSync(path.join(dir, name)))
  try {
    await page.locator('.homeCrew .press').waitFor()
    await page.getByPlaceholder('Custom').fill('1')
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ filePaths: [file] })
    }, clips[0])
    await page.keyboard.press('Control+o')
    await page.locator('.compress.ready').waitFor()
    // A finished head start is taken as it is, and nothing is encoded twice.
    assert.equal(exports().length, 1)
    await page.getByRole('button', { name: 'Compress video', exact: true }).click()
    await page.getByText('Ready to share!').waitFor()
    await page.getByText(/Finished before you asked/).waitFor()
    assert.equal(exports().length, 1)
    await page.keyboard.press('Escape')
    await closed(page)
    // Changing the target throws that head start away. An export taken over part way uses the new target.
    const custom = page.getByPlaceholder('Custom')
    await custom.fill('2')
    await page.locator('.headStart').waitFor()
    await custom.fill('0.8')
    await page.getByRole('button', { name: 'Compress video', exact: true }).click()
    await page.getByText('Ready to share!').waitFor()
    assert.match(await page.locator('.finished h2').innerText(), /\/ 0\.8 MB/)
    await page.keyboard.press('Escape')
    await closed(page)
    // Exporting the same thing again shows the file that is already there.
    const before = exports()
    await page.getByRole('button', { name: 'Compress video', exact: true }).click()
    await page.getByText('Ready to share!').waitFor()
    assert.deepEqual(exports(), before)
    const results = await page.evaluate(
      (files) =>
        window.gull.batchEncode(files, { target: 1, codec: 'h264', encoder: 'auto', keepOriginal: false }),
      [...clips, clips[1]]
    )
    assert.deepEqual(
      results.flatMap((r) => r.error || []),
      []
    )
    assert.deepEqual(
      results.map((r) => r.name),
      ['clip0-gullp.mp4', 'clip1-gullp.mp4', 'clip2-gullp.mp4', 'clip3-gullp.mp4', 'clip1-gullp-2.mp4']
    )
    assert.ok(results.every((r) => r.id && r.bytes <= 1e6))
    assert.deepEqual(
      results.map((r) => Math.round(r.duration)),
      [9, 2, 4, 3, 2]
    )
    // The first launch saves what it found, once every encoder has been tested.
    const found = await page.evaluate(() => window.gull.devices())
    await page.waitForTimeout(300)
    const saved = JSON.parse(await readFile(path.join(profile, 'hardware.json'), 'utf8'))
    assert.deepEqual(saved.found, found)
    await app.close()
    // The next one uses it instead of testing again.
    saved.found = { cpu: ['h264'] }
    await writeFile(path.join(profile, 'hardware.json'), JSON.stringify(saved))
    ;({ app, page } = await launch())
    await page.locator('.homeCrew .press').waitFor()
    assert.deepEqual(await page.evaluate(() => window.gull.devices()), { cpu: ['h264'] })
  } finally {
    await app.close()
  }
  assert.deepEqual(scratch(), [])
})

test('background playback copy and keeping an original that already fits', async (t) => {
  const { execFileSync } = require('node:child_process')
  const vendor = path.resolve('vendor/ffmpeg', process.platform + '-' + process.arch)
  const exe = process.platform === 'win32' ? '.exe' : ''
  const ffmpeg = require('node:fs').existsSync(path.join(vendor, 'ffmpeg' + exe))
    ? path.join(vendor, 'ffmpeg' + exe)
    : 'ffmpeg'
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gullp-copy-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }))
  // MKV needs a playback copy; the editor must open before that copy is ready.
  const mkv = path.join(dir, 'recording.mkv')
  execFileSync(ffmpeg, [
    ...['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6'],
    ...['-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', mkv],
  ])
  const app = await _electron.launch({
    env,
    executablePath,
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(dir, 'profile')],
  })
  try {
    await app.evaluate(({ app }, dir) => app.setPath('temp', dir), dir)
    const page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.locator('.homeCrew .press').waitFor()
    await page.getByRole('button', { name: /1000 MB/ }).click()
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ filePaths: [file] })
    }, mkv)
    await page.keyboard.press('Control+o')
    await page.waitForFunction(() => document.querySelector('.stage video')?.readyState >= 2)
    assert.equal(await page.locator('.frame .preparing').count(), 0)
    await page.locator('.recipe .badge', { hasText: 'Original' }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^Preview/ }).isDisabled(), true)
    await page.getByRole('button', { name: 'Compress video', exact: true }).click()
    await page.getByText('Ready to share!').waitFor()
    await page.getByText(/Original kept, no re-encoding/).waitFor()
    assert.match(await page.locator('.fileCard').innerText(), /recording-gullp\.mp4/)
    // Any edit that changes the picture switches back to compressing.
    await page.keyboard.press('Escape')
    await closed(page)
    await page.getByRole('button', { name: 'Crop', exact: true }).click()
    await page.getByRole('button', { name: '1:1', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.locator('.recipe .badge', { hasText: 'Auto' }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^Preview/ }).isDisabled(), false)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
})
