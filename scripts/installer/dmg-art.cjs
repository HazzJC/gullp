// Draws the background of the Mac installer window (dmg.png and dmg@2x.png beside this file) from the
// app's own seagull crew. The pictures are kept in the repo, so this is only needed to change the design:
//   npx electron scripts/installer/dmg-art.cjs
// It uses the scenes that scripts/installer.mjs builds in release/installer.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '../..')
const size = { width: 600, height: 420 } // Matches window_rect in dmg.py, as do the icon positions.
const font = fs.readFileSync(
  path.join(root, 'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')
)
const css = `
  @font-face { font-family: Dmg; src: url(data:font/woff2;base64,${font.toString('base64')}); font-weight: 100 1000 }
  body { background: #f3f9fb }
  .workshop { height: 172px !important }
  .dmg { position: absolute; inset: 172px 0 0; font-family: Dmg; color: #193551; text-align: center }
  .dmg svg { position: absolute; left: 262px; top: 72px }
  .dmg p { position: absolute; bottom: 16px; width: 100%; margin: 0; font-size: 12.5px; line-height: 1.5; color: #4b6478 }
  .dmg b { color: #193551; font-weight: 600 }`
const html = `
  <svg width="76" height="36" fill="none" stroke="#007d82" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 18h64M54 4l15 14-15 14" /></svg>
  <p>Drag Gullp! into Applications. If macOS stops it opening the first time,<br />go to
    <b>System Settings &gt; Privacy &amp; Security</b> and choose <b>Open Anyway</b>.</p>`

app.disableHardwareAcceleration()
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({ ...size, show: false, webPreferences: { offscreen: true } })
    await win.loadFile(path.join(root, 'release/installer/scenes/scenes.html'))
    await win.webContents.executeJavaScript(`(async () => {
      document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(css)} }))
      document.body.append(
        Object.assign(document.createElement('div'), { className: 'dmg', innerHTML: ${JSON.stringify(html)} })
      )
      await document.fonts.load('600 12px Dmg')
      await document.fonts.load('400 12px Dmg')
      await show('deliver', 7.5)
      step(0.3)
    })()`)
    const cdp = win.webContents.debugger
    cdp.attach('1.3')
    for (const scale of [1, 2]) {
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
        ...size,
        deviceScaleFactor: scale,
        mobile: false,
      })
      const { data } = await cdp.sendCommand('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(
        path.join(__dirname, scale === 1 ? 'dmg.png' : 'dmg@2x.png'),
        Buffer.from(data, 'base64')
      )
    }
    app.quit()
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
