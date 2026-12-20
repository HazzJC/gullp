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

export const captionModels = {
  tiny: {
    id: 'tiny',
    label: 'Whisper Tiny',
    note: 'Fast · ~75 MB',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin',
    file: 'ggml-tiny.bin',
    size: 77691713,
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
    minBytes: 50_000_000,
  },
  base: {
    id: 'base',
    label: 'Whisper Base',
    note: 'More accurate · ~142 MB',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    file: 'ggml-base.bin',
    size: 147951465,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    minBytes: 100_000_000,
  },
}

export const defaultCaptionSettings = {
  language: 'auto',
  size: 'medium',
  position: 'bottom',
  preset: 'classic',
}

function parseTimestamp(str) {
  const m = String(str).trim().match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/)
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

function cleanCueText(text) {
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

// Rebase cue timestamps when playback speed changes from 1x to `speed`.
export function scaleCues(cues, speed) {
  if (!Array.isArray(cues) || !speed || speed === 1) return Array.isArray(cues) ? cues : []
  return cues
    .map((c, i) => ({
      id: c.id ?? i + 1,
      start: +(Math.max(0, Number(c.start) || 0) / speed).toFixed(3),
      end: +(Math.max(0, Number(c.end) || 0) / speed).toFixed(3),
      text: cleanCueText(c.text),
    }))
    .filter((c) => c.text && c.end > c.start)
}

// Rebase cues from full output timeline [0..total] onto a sub-range [from..to] starting at 0.
export function sliceSrt(cues, from, to) {
  if (!Array.isArray(cues) || !cues.length || to <= from) return []
  const out = []
  let nextId = 1
  for (const c of cues) {
    if (c.end <= from || c.start >= to) continue
    const start = Math.max(0, c.start - from)
    const end = Math.min(to - from, c.end - from)
    if (end - start < 0.05) continue
    const text = String(c.text || '').trim()
    if (!text) continue
    out.push({ id: nextId++, start: +start.toFixed(3), end: +end.toFixed(3), text })
  }
  return out
}

// Compute the output-timeline offset where a preview excerpt starts within `spans`.
export function spanOffset(spans, targetStart) {
  let offset = 0
  for (const [a, b] of spans) {
    if (targetStart >= a - 0.001 && targetStart <= b + 0.001) return offset + Math.max(0, targetStart - a)
    offset += b - a
  }
  return 0
}
