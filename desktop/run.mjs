import { spawn } from 'node:child_process'

// Names alone fall back to the PATH. engine.configure() points them at the bundled copies.
export const binaries = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }

export function runProcess(binary, args, signal, progress, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binaries[binary] || binary, args.map(String), {
      signal,
      cwd: opts.cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    opts.pace?.add(child)
    // Decode here, so letters like é survive when a chunk ends halfway through one.
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    let stdout = '',
      stdoutBuf = '',
      stderr = '',
      stderrBuf = ''
    child.stdout.on('data', (chunk) => {
      if (!progress) {
        stdout += chunk
        return
      }
      stdoutBuf += String(chunk)
      const lines = stdoutBuf.split(/\r?\n/)
      stdoutBuf = lines.pop() ?? ''
      for (const line of lines) {
        const match = line.match(/^out_time_us=(\d+)$/)
        if (match) progress(Number(match[1]) / 1e6)
      }
    })
    child.stderr.on('data', (chunk) => {
      const text = String(chunk)
      stderr = (stderr + text).slice(-120000)
      if (opts.onStderrLine) {
        stderrBuf += text
        const lines = stderrBuf.split(/\r?\n/)
        stderrBuf = lines.pop() ?? ''
        for (const line of lines) opts.onStderrLine(line)
      }
    })
    child.once('error', (e) =>
      reject(
        e.code === 'ENOENT'
          ? Error(opts.missing || 'Gullp! could not find FFmpeg. Reinstall Gullp! to restore it.')
          : e
      )
    )
    child.once('close', (code) => {
      if (progress && stdoutBuf) {
        const match = stdoutBuf.match(/^out_time_us=(\d+)$/)
        if (match) progress(Number(match[1]) / 1e6)
      }
      if (opts.onStderrLine && stderrBuf) opts.onStderrLine(stderrBuf)
      if (code === 0) resolve({ stdout, stderr })
      else
        reject(
          Error(
            stderr
              .split(/\r?\n/)
              .filter((s) => /error|failed|invalid|unsupported|denied|no space/i.test(s))
              .slice(-3)
              .join(' ')
              .slice(0, 350) ||
              opts.failure ||
              'FFmpeg could not read or encode this video.'
          )
        )
    })
  })
}
