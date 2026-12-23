// Turns speech into words and works out who said them, using sherpa-onnx's command line programs.
// They run from the models folder with relative file names only, because they can't open paths with
// letters outside the system's code page, which includes many Windows user names.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { runProcess } from './run.mjs'
import { mergeRanges, missingRanges } from './captions.mjs'
import { captionModels, parseSrt, speakerModel } from './srt.mjs'

const rate = 16000
const frame = 0.05
const maxChunk = 20
const batchSize = 4
const cores = Math.max(1, os.availableParallelism?.() ?? os.cpus().length)
const threads = Math.max(2, Math.min(8, Math.floor(cores / 2)))
const exe = process.platform === 'win32' ? '.exe' : ''

const tool = async (runtime, name, args, cwd, signal, pace) =>
  (
    await runProcess(path.join(runtime, name + exe), args, signal, undefined, {
      cwd,
      pace,
      missing: 'Gullp! could not find its speech engine. Reinstall Gullp! to restore it.',
      failure: 'The speech engine stopped unexpectedly. Close other apps to free some memory and try again.',
    })
  ).stdout

// ---------- Audio ----------
// FFmpeg writes 16-bit mono at 16 kHz. Skip its header chunks to reach the samples.
export async function readWav(file) {
  const bytes = await readFile(file)
  let at = 12
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(at + 4)
    if (bytes.toString('latin1', at, at + 4) === 'data') {
      const from = bytes.byteOffset + at + 8
      const length = Math.min(size, bytes.length - at - 8) & ~1
      return new Int16Array(bytes.buffer.slice(from, from + length))
    }
    at += 8 + size + (size & 1)
  }
  return new Int16Array(0)
}

function wavBytes(samples) {
  const out = Buffer.alloc(44 + samples.length * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + samples.length * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(samples.length * 2, 40)
  Buffer.from(samples.buffer, samples.byteOffset, samples.length * 2).copy(out, 44)
  return out
}

// Loudness as mean power for every 50 ms.
export function powerLevels(samples) {
  const size = rate * frame
  const out = new Float64Array(Math.ceil(samples.length / size))
  for (let i = 0; i < out.length; i++) {
    const end = Math.min(samples.length, (i + 1) * size)
    let sum = 0
    for (let j = i * size; j < end; j++) sum += (samples[j] / 32768) ** 2
    out[i] = sum / Math.max(1, end - i * size)
  }
  return out
}

// Pieces of up to 20 seconds that hold all the speech, cut where it is quietest. Without speaker
// detection there are no segments to go by, so everything is listened to.
export function speechChunks(segments, levels, spans) {
  const regions = []
  for (const [from, to] of spans) {
    if (!segments) {
      regions.push([from, to])
      continue
    }
    const inside = segments
      .filter((s) => s.end > from && s.start < to)
      .map((s) => [Math.max(from, s.start - 0.3), Math.min(to, s.end + 0.3)])
      .sort((a, b) => a[0] - b[0])
    let last
    for (const [a, b] of inside) {
      // Nearby speech stays together. The model hears short remarks better with something around them.
      if (last && a - last[1] < 1.5) last[1] = Math.max(last[1], b)
      else regions.push((last = [a, b]))
    }
  }
  const chunks = []
  for (let [a, b] of regions) {
    while (b - a > maxChunk) {
      let cut = a + maxChunk
      let quietest = Infinity
      for (let t = a + maxChunk * 0.5; t < a + maxChunk - 0.1; t += frame) {
        const i = Math.floor(t / frame)
        const power = (levels[i] ?? 0) + (levels[i + 1] ?? 0) + (levels[i + 2] ?? 0)
        if (power < quietest) {
          quietest = power
          cut = t + frame * 1.5
        }
      }
      chunks.push([a, cut])
      a = cut
    }
    if (b - a > 0.2) chunks.push([a, b])
  }
  return chunks
}

// Stretches where somebody is talking but no words came back.
export function unheardSpeech(segments, words) {
  const heard = mergeRanges(
    words.map((w) => [w.start - 0.4, w.end + 0.4]),
    0.2
  )
  const speech = mergeRanges(
    segments.map((s) => [s.start, s.end]),
    0.3
  )
  return missingRanges(speech, heard, 1.2)
}

// Each person's turns inside those stretches.
export function turnsWithin(segments, stretches) {
  const turns = []
  for (const s of segments)
    for (const [a, b] of stretches) {
      const from = Math.max(s.start, a)
      const to = Math.min(s.end, b)
      if (to - from < 0.4) continue
      const last = turns.at(-1)
      if (last && last.speaker === s.speaker && from - last.to < 1) last.to = Math.max(last.to, to)
      else turns.push({ speaker: s.speaker, from, to })
    }
  return turns.map(({ from, to }) => [from, to])
}

// ---------- Engines ----------
export function parseSpeakers(text) {
  return [...text.matchAll(/([\d.]+)\s+--\s+([\d.]+)\s+speaker_(\d+)/g)]
    .map(([, start, end, speaker]) => ({ start: +start, end: +end, speaker: +speaker }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start)
}

// The large window is as accurate as the live one and about ten times as fast.
async function findSpeakers(ctx, wav) {
  const args = [
    `--model=${speakerModel.files[0].file}`,
    '--chunk-size-ms=27200',
    `--num-threads=${threads}`,
    wav,
  ]
  return parseSpeakers(
    await tool(ctx.runtime, 'sherpa-onnx-online-speaker-diarization', args, ctx.models, ctx.signal, ctx.pace)
  )
}

// The model answers in pieces of words. A piece that starts with a space starts a new word.
export function tokensToWords({ tokens = [], timestamps = [], durations = [] }, offset = 0) {
  const words = []
  tokens.forEach((token, i) => {
    const start = offset + (timestamps[i] ?? 0)
    const end = start + (durations[i] || 0.16)
    const text = token.replace(/^[ ▁]+/, '')
    if (!words.length || text !== token) words.push({ text, start, end })
    else {
      words.at(-1).text += text
      // Punctuation is written after the word, not spoken, so it doesn't make the word longer.
      if (/[\p{L}\p{N}]/u.test(text)) words.at(-1).end = end
    }
  })
  const spoken = words.filter((w) => /[\p{L}\p{N}]/u.test(w.text))
  spoken.forEach((w, i) => {
    if (spoken[i + 1]) w.end = Math.min(w.end, Math.max(w.start + 0.05, spoken[i + 1].start))
  })
  return spoken
}

async function parakeetWords(ctx, samples, chunks, detail) {
  const [encoder, decoder, joiner, tokens] = captionModels.parakeet.files.map((f) => f.file)
  const words = []
  // Every file in a batch is held in memory at once, so long videos go through in several batches.
  const size = os.freemem() < 3e9 ? 1 : batchSize
  for (let i = 0; i < chunks.length; i += size) {
    ctx.signal?.throwIfAborted()
    ctx.report('Transcribing speech', i / chunks.length, detail)
    const batch = chunks.slice(i, i + size)
    const names = await Promise.all(
      batch.map(async ([a, b], j) => {
        const name = `${ctx.work}/part${j}.wav`
        const part = samples.subarray(Math.round(a * rate), Math.round(b * rate))
        await writeFile(path.join(ctx.models, name), wavBytes(part))
        return name
      })
    )
    const out = await tool(
      ctx.runtime,
      'sherpa-onnx-offline',
      [
        `--encoder=${encoder}`,
        `--decoder=${decoder}`,
        `--joiner=${joiner}`,
        `--tokens=${tokens}`,
        '--model-type=nemo_transducer',
        `--num-threads=${threads}`,
        ...names,
      ],
      ctx.models,
      ctx.signal,
      ctx.pace
    )
    const results = out.split(/\r?\n/).filter((line) => line.startsWith('{'))
    if (results.length !== batch.length)
      throw Error('The speech engine returned an incomplete result. Try again.')
    results.forEach((line, j) => words.push(...tokensToWords(JSON.parse(line), batch[j][0])))
  }
  return words
}

// Whisper returns finished lines instead of words. A long queue gives it whole sentences to work with;
// the default of three seconds cuts words in half and doubles its mistakes.
async function whisperLines(ctx, wav, seconds, id, language, gpu) {
  const { label, files } = captionModels[id]
  const srt = `${ctx.work}/lines.srt`
  for (const useGpu of gpu ? [true, false] : [false]) {
    try {
      await runProcess(
        'ffmpeg',
        [
          ...['-hide_banner', '-nostdin', '-y', '-nostats', '-stats_period', '0.1', '-progress', 'pipe:1'],
          ...['-i', wav, '-af'],
          `whisper=model=${files[0].file}:language=${language}:destination=${srt}:format=srt:max_len=42:queue=30:use_gpu=${useGpu}`,
          ...['-f', 'null', '-'],
        ],
        ctx.signal,
        (t) =>
          ctx.report(
            'Transcribing speech',
            Math.min(1, t / seconds),
            `${label} · ${useGpu ? 'GPU' : 'local'}`
          ),
        { cwd: ctx.models, pace: ctx.pace }
      )
      return parseSrt(await readFile(path.join(ctx.models, srt), 'utf8').catch(() => ''))
    } catch (e) {
      if (ctx.signal?.aborted || !useGpu) throw e
    }
  }
}

// Whoever is much louder on the microphone track than everybody else is the person who recorded it.
export function voiceOnTrack(segments, levels) {
  const ids = [...new Set(segments.map((s) => s.speaker))]
  const sums = new Map([...ids, 'quiet'].map((id) => [id, { power: 0, count: 0 }]))
  for (let i = 0; i < levels.length; i++) {
    const t = (i + 0.5) * frame
    const talking = new Set(segments.filter((s) => s.start <= t && s.end >= t).map((s) => s.speaker))
    if (talking.size > 1) continue
    const sum = sums.get(talking.size ? [...talking][0] : 'quiet')
    sum.power += levels[i]
    sum.count++
  }
  const db = (id) => {
    const { power, count } = sums.get(id)
    return count ? 10 * Math.log10(power / count + 1e-10) : -100
  }
  const ranked = ids.map((id) => [id, db(id)]).sort((a, b) => b[1] - a[1])
  if (!ranked.length || ranked[0][1] < -55) return
  const rest = Math.max(ranked[1]?.[1] ?? -100, db('quiet'))
  return ranked[0][1] - rest >= 8 ? ranked[0][0] : undefined
}

// Listen to one WAV in the work folder. `spans` are its separately recorded stretches. Returns words or
// finished lines, plus who was talking when, all in the WAV's own time.
export async function listen(ctx, { wav, mic, spans, model, language, speakers, gpu }) {
  const samples = await readWav(path.join(ctx.models, wav))
  const seconds = samples.length / rate
  let segments
  let you
  if (speakers) {
    ctx.report('Telling speakers apart', 0, `${speakerModel.label} · local`)
    segments = await findSpeakers(ctx, wav)
    if (mic && segments.length)
      you = voiceOnTrack(segments, powerLevels(await readWav(path.join(ctx.models, mic))))
  }
  if (model !== 'parakeet')
    return {
      lines: await whisperLines(ctx, wav, Math.max(0.1, seconds), model, language, gpu),
      segments: segments || [],
      you,
    }
  const levels = powerLevels(samples)
  const label = captionModels.parakeet.label
  const words = await parakeetWords(ctx, samples, speechChunks(segments, levels, spans), `${label} · local`)
  // Parakeet sometimes falls silent for the rest of a piece after someone new starts talking. Hearing
  // each person's part of that stretch on its own brings the words back.
  const missed = unheardSpeech(segments || [], words)
  if (missed.length) {
    const found = await parakeetWords(
      ctx,
      samples,
      turnsWithin(segments, missed).flatMap(([a, b]) =>
        speechChunks(undefined, levels, [[Math.max(0, a - 0.2), Math.min(seconds, b + 0.2)]])
      ),
      `${label} · second listen`
    )
    const inside = (w) => missed.some(([a, b]) => (w.start + w.end) / 2 >= a && (w.start + w.end) / 2 <= b)
    words.push(...found.filter(inside))
    words.sort((a, b) => a.start - b.start)
  }
  return { words, segments: segments || [], you }
}
