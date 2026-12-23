export const captionLanguages = [
  ['auto', 'Auto-detect'],
  ['en', 'English'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['it', 'Italian'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['ru', 'Russian'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['zh', 'Chinese'],
]

export const captionLangSet = new Set(captionLanguages.map(([code]) => code))

const parakeet =
  'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0/'
const whisper = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'
// Speech models by id, best first. Each file is checked against its hash after downloading.
export const captionModels = {
  parakeet: {
    label: 'Parakeet',
    note: 'Most accurate. English and 24 other European languages.',
    files: [
      {
        url: parakeet + 'encoder.int8.onnx',
        file: 'parakeet-v3/encoder.int8.onnx',
        size: 653312901,
        sha256: '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8',
      },
      {
        url: parakeet + 'decoder.int8.onnx',
        file: 'parakeet-v3/decoder.int8.onnx',
        size: 11845274,
        sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5',
      },
      {
        url: parakeet + 'joiner.int8.onnx',
        file: 'parakeet-v3/joiner.int8.onnx',
        size: 6355277,
        sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98',
      },
      {
        url: parakeet + 'tokens.txt',
        file: 'parakeet-v3/tokens.txt',
        size: 93939,
        sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d',
      },
    ],
  },
  base: {
    label: 'Whisper Base',
    note: 'Less accurate. Also does Japanese, Korean and Chinese.',
    files: [
      {
        url: whisper + 'ggml-base.bin',
        file: 'ggml-base.bin',
        size: 147951465,
        sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
      },
    ],
  },
  tiny: {
    label: 'Whisper Tiny',
    note: 'Smallest download, most mistakes.',
    files: [
      {
        url: whisper + 'ggml-tiny.bin',
        file: 'ggml-tiny.bin',
        size: 77691713,
        sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
      },
    ],
  },
}
// Works out who is talking. It comes with Parakeet and can be added to Whisper.
export const speakerModel = {
  label: 'Speaker detection',
  note: 'Gives each person their own caption colour.',
  files: [
    {
      url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-nemotron-3-diarization-int8-2026-12-21.tar.bz2',
      size: 67813246,
      sha256: 'cbc655c4bead88b20d4b229b84db6084631a1699170d3c8c5ea38bfa3e5ccf53',
      // The download is an archive holding the model.
      member: 'sherpa-onnx-nemotron-3-diarization-int8-2026-12-21/nemotron-3-diarization.int8.onnx',
      file: 'nemotron-3-diarization.int8.onnx',
      unpacked: 104148546,
      unpackedSha256: 'f8080df07a3d4f9410cca87d2af09f07d0d71eb293665a7913ae13a262af3040',
    },
  ],
}

export const defaultCaptionSettings = {
  language: 'auto',
  size: 'medium',
  position: 'bottom',
  preset: 'classic',
  // Only used when more than one person is talking.
  speakerColors: true,
  speakerNames: false,
}

function parseTimestamp(str) {
  const m = String(str)
    .trim()
    .match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/)
  if (!m) return NaN
  const h = Number(m[1])
  const min = Number(m[2])
  const s = Number(m[3])
  if (min >= 60 || s >= 60) return NaN
  const ms = m[4].padEnd(3, '0')
  return h * 3600 + min * 60 + s + Number(ms) / 1000
}

export function formatTimestamp(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalMs = Math.round(safe * 1000)
  const ms = totalMs % 1000
  const s = Math.floor(totalMs / 1000) % 60
  const m = Math.floor(totalMs / 60000) % 60
  const h = Math.floor(totalMs / 3600000)
  return (
    String(h).padStart(2, '0') +
    ':' +
    String(m).padStart(2, '0') +
    ':' +
    String(s).padStart(2, '0') +
    ',' +
    String(ms).padStart(3, '0')
  )
}

export function parseSrt(text) {
  if (!text || typeof text !== 'string') return []
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!normalized) return []
  const blocks = normalized.split(/\n[ \t]*\n+/)
  const cues = []
  let nextId = 1
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd())
    const arrowIdx = lines.findIndex((l) => l.includes('-->'))
    if (arrowIdx < 0) continue
    const [rawStart, rawEnd] = lines[arrowIdx].split('-->')
    const start = parseTimestamp(rawStart)
    const end = parseTimestamp(rawEnd?.trim().split(/\s+/)[0])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    const body = lines
      .slice(arrowIdx + 1)
      .join('\n')
      .trim()
    if (!body) continue
    cues.push({ id: nextId++, start: +start.toFixed(3), end: +end.toFixed(3), text: body })
  }
  return cues
}

export function cleanCueText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

export function formatSrt(cues) {
  if (!Array.isArray(cues)) return ''
  const valid = cues
    .map((c) => ({
      start: Math.max(0, Number(c.start) || 0),
      end: Math.max(0, Number(c.end) || 0),
      text: cleanCueText(c.text),
    }))
    .filter((c) => c.text && c.end > c.start)
    .sort((a, b) => a.start - b.start)
  return valid
    .map((c, i) => `${i + 1}\n${formatTimestamp(c.start)} --> ${formatTimestamp(c.end)}\n${c.text}`)
    .join('\n\n')
    .concat(valid.length ? '\n' : '')
}
