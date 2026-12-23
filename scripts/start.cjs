const { spawn } = require('node:child_process')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
// Download the pinned tools on first run. Without them the app looks for FFmpeg on the PATH and
// captions with Whisper only.
const prepare = (script, name) =>
  import(script)
    .then(({ ensure }) => ensure())
    .catch((error) => console.warn(`Could not prepare ${name}: ${error.message}`))
Promise.all([
  prepare('./ffmpeg.mjs', 'the bundled FFmpeg'),
  prepare('./speech.mjs', 'the speech engine'),
]).then(() => {
  const child = spawn(require('electron'), ['.'], { env, stdio: 'inherit' })
  child.on('exit', (code) => {
    process.exitCode = code ?? 1
  })
})
