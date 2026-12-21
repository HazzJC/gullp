// Renders the installer's looping scenes from the app's own seagull crew. Run by scripts/installer.mjs
// with Electron. Windows' animation control only plays silent 8-bit RLE video, and does not scale it,
// so there is one file for each common display scale.
const { app, BrowserWindow } = require('electron')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const [page, out, ffmpeg] = process.argv.slice(-3)
const size = { width: 500, height: 200 }
const scales = [100, 125, 150, 175, 200]
const fps = 20
const scenes = [
  ['press', 5.75],
  ['deliver', 7.5],
  ['cheer', 4.8],
]

app.disableHardwareAcceleration()
app.setPath('userData', path.join(out, 'profile'))
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({ ...size, show: false, webPreferences: { offscreen: true } })
    await win.loadFile(page)
    const cdp = win.webContents.debugger
    cdp.attach('1.3')
    await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
      ...size,
      deviceScaleFactor: 2,
      mobile: false,
    })
    for (const [scene, seconds] of scenes) {
      const frames = path.join(out, 'frames-' + scene)
      fs.mkdirSync(frames, { recursive: true })
      await win.webContents.executeJavaScript(`show(${JSON.stringify(scene)}, ${seconds})`)
      const count = Math.round(seconds * fps)
      for (let i = 0; i < count; i++) {
        await win.webContents.executeJavaScript(`step(${i / count})`)
        const { data } = await cdp.sendCommand('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(frames, String(i).padStart(4, '0') + '.png'), Buffer.from(data, 'base64'))
      }
      for (const scale of scales) {
        const [w, h] = [(size.width * scale) / 100, (size.height * scale) / 100]
        execFileSync(ffmpeg, [
          ...['-v', 'error', '-y', '-framerate', String(fps), '-i', path.join(frames, '%04d.png')],
          '-filter_complex',
          `scale=${w}:${h}:flags=lanczos,split[a][b];[a]palettegen=stats_mode=full:reserve_transparent=0[p];[b][p]paletteuse=dither=none`,
          ...['-c:v', 'msrle', '-an', path.join(out, `${scene}-${scale}.avi`)],
        ])
      }
      if (!process.env.GULLP_KEEP_FRAMES) fs.rmSync(frames, { recursive: true, force: true })
      console.log(`Rendered ${scene} (${count} frames)`)
    }
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
