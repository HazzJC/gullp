const { spawn } = require('node:child_process')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
// Download the pinned FFmpeg build on first run. The app falls back to the PATH if this fails.
import('./ffmpeg.mjs')
  .then(({ ensure }) => ensure())
  .catch((error) => console.warn('Could not prepare the bundled FFmpeg: ' + error.message))
  .then(() => {
    const child = spawn(require('electron'), ['.'], { env, stdio: 'inherit' })
    child.on('exit', (code) => {
      process.exitCode = code ?? 1
    })
  })
