// Everything about caption lines that needs no FFmpeg or speech engine, shared with the interface.
// A caption track lives on the source's own clock: { cues, speakers, ranges, key, edited }. Trims, cuts
// and speed only change which part of it is shown, so none of them can throw edited lines away.
import { cleanCueText } from './srt.mjs'

// One colour per speaker. They stay readable on a dark outline and apart for colour-blind viewers.
export const speakerColors = [
  '#ffffff',
  '#ffc238',
  '#6bc4ff',
  '#7ce07c',
  '#ff8cb5',
  '#80ffff',
  '#ff8c6b',
  '#c9a6ff',
]
const maxLine = 42
const round = (n) => Math.round(n * 1000) / 1000

// ---------- Ranges ----------
export function mergeRanges(ranges, gap = 0) {
  const out = []
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1)
    if (last && a <= last[1] + gap) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

// What to listen to for the kept sections. Short cuts are included, so undoing one needs no new work.
export const captionRanges = (spans, duration) =>
  mergeRanges(
    spans.map(([a, b]) => [Math.max(0, a - 1), Math.min(duration, b + 1)]),
    12
  )

// The parts of `want` that `have` doesn't cover. Slivers hold no words, so they don't count.
export function missingRanges(want, have, sliver = 0.3) {
  let out = want
  for (const [a, b] of mergeRanges(have || []))
    out = out.flatMap(([x, y]) =>
      b <= x || a >= y
        ? [[x, y]]
        : [
            [x, a],
            [b, y],
          ].filter(([l, r]) => r > l)
    )
  return out.filter(([a, b]) => b - a >= sliver)
}

// ---------- Choosing a model ----------
// Changing any of these gives different words, so an untouched track made with other values is redone.
export function captionKey(edit, tracks, model) {
  const volumes = tracks.map((t) => `${t}:${edit.trackVolumes?.[t] ?? 100}`)
  const denoise = Array.isArray(edit.denoiseTracks) ? [...edit.denoiseTracks].sort() : []
  return JSON.stringify([volumes, !!edit.denoise, denoise, edit.captionSettings?.language || 'auto', model])
}

const needsWhisper = new Set(['ja', 'ko', 'zh'])
// The chosen model, unless it can't do the language. Then the best installed one that can.
export function captionModelFor(status, language) {
  const usable = (id) => status.models[id]?.ready && !(id === 'parakeet' && needsWhisper.has(language))
  return [status.active, 'parakeet', 'base', 'tiny'].find(usable)
}

// ---------- From words to lines ----------
const endsSentence = (text) => /[.?!…]["'”’)]?$/.test(text)

// Give every word the speaker talking at that moment. When people overlap, whoever was already
// talking keeps the word.
export function assignSpeakers(words, segments) {
  if (!segments.length) return words
  let previous
  const out = words.map((word) => {
    const at = (word.start + word.end) / 2
    let best
    let gap = Infinity
    for (const s of segments) {
      const d = at < s.start ? s.start - at : at > s.end ? at - s.end : 0
      if (d < gap - 1e-6 || (Math.abs(d - gap) <= 1e-6 && s.speaker === previous)) {
        best = s
        gap = d
      }
    }
    previous = best.speaker
    return { ...word, speaker: previous }
  })
  // The two engines disagree by a fraction of a second about where a change happens, which leaves a
  // word or two on the wrong side. Sentences rarely change speaker halfway, so move those words over.
  for (let i = 1; i < out.length; i++) {
    const before = out[i - 1].speaker
    const after = out[i].speaker
    if (before === after) continue
    const near = (a, b) => out[b].start - out[a].end < 0.45
    // "… reels. I | have got them" becomes "… reels. | I have got them".
    let from = i
    while (from > 0 && i - from < 2 && out[from - 1].speaker === before && !endsSentence(out[from - 1].text))
      from--
    const startsHere = from > 0 && from < i && endsSentence(out[from - 1].text) && near(i - 1, i)
    if (startsHere && out[from - 1].speaker === before) {
      for (let j = from; j < i; j++) out[j].speaker = after
      continue
    }
    // "… not worth three | reels. Yes" becomes "… not worth three reels. | Yes".
    if (endsSentence(out[i - 1].text) || !near(i - 1, i)) continue
    let to = i
    while (to < out.length - 1 && to - i < 1 && !endsSentence(out[to].text)) to++
    if (endsSentence(out[to].text) && out[to + 1]?.speaker === after && out[to].speaker === after)
      for (let j = i; j <= to; j++) out[j].speaker = before
  }
  return out
}

// Split one phrase into lines of similar length, preferring to break after a comma.
function balance(words) {
  const length = (list) => list.reduce((sum, w) => sum + w.text.length + 1, -1)
  const total = length(words)
  if (total <= maxLine || words.length < 2) return [words]
  const target = total / Math.ceil(total / maxLine)
  let best = 1
  let cost = Infinity
  for (let i = 1; i < words.length; i++) {
    const left = length(words.slice(0, i))
    if (left > maxLine && i > 1) break
    const c = Math.abs(left - target) - (/[,;:]$/.test(words[i - 1].text) ? 8 : 0)
    if (c < cost) {
      cost = c
      best = i
    }
  }
  return [words.slice(0, best), ...balance(words.slice(best))]
}

// Group words into caption lines. A new line starts with a new speaker, a pause or a new sentence.
export function wordsToCues(words) {
  const phrases = []
  for (const word of words) {
    const phrase = phrases.at(-1)
    const last = phrase?.at(-1)
    const joins =
      last &&
      last.speaker === word.speaker &&
      word.start - last.end < 0.7 &&
      // Very short sentences share a line, so "Yes. How many?" doesn't flash by.
      (!endsSentence(last.text) || phrase.reduce((n, w) => n + w.text.length + 1, 0) + word.text.length < 16)
    if (joins) phrase.push(word)
    else phrases.push([word])
  }
  const cues = phrases.flatMap(balance).map((line, i) => ({
    id: i + 1,
    start: round(line[0].start),
    end: line.at(-1).end,
    text: line.map((w) => w.text).join(' '),
    ...(line[0].speaker == null ? {} : { speaker: line[0].speaker }),
  }))
  // Leave each line up long enough to read, without running into the next one.
  cues.forEach((cue, i) => {
    const next = cues[i + 1]?.start ?? Infinity
    cue.end = round(Math.max(cue.start + 0.1, Math.min(next, Math.max(cue.end + 0.25, cue.start + 0.9))))
  })
  return cues
}

// ---------- Tracks ----------
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c))

// New audio gets its own speaker numbers. Where it overlaps lines already in the track, match each
// new number to the person who was talking there.
export function matchSpeakers(segments, cues) {
  const totals = new Map()
  for (const s of segments)
    for (const c of cues) {
      if (c.speaker == null) continue
      const shared = overlap(s.start, s.end, c.start, c.end)
      if (shared > 0) {
        const key = s.speaker + ':' + c.speaker
        totals.set(key, (totals.get(key) || 0) + shared)
      }
    }
  const match = new Map()
  const taken = new Set()
  for (const [key, shared] of [...totals].sort((a, b) => b[1] - a[1])) {
    const [from, to] = key.split(':').map(Number)
    if (shared < 0.5 || match.has(from) || taken.has(to)) continue
    match.set(from, to)
    taken.add(to)
  }
  return match
}

// Two listens can place a word on either side of the join between them. Drop it when the line next to
// the join already has it.
export function withoutRepeats(words, cues, ranges) {
  const plain = (text) => text?.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
  const edges = ranges.flat()
  return words.filter((w) => {
    if (!edges.some((t) => Math.abs((w.start + w.end) / 2 - t) < 0.8)) return true
    const word = plain(w.text)
    return !cues.some((c) => {
      const said = c.text.trim().split(/\s+/)
      return (
        (Math.abs(c.end - w.start) < 1 && plain(said.at(-1)) === word) ||
        (Math.abs(c.start - w.end) < 1 && plain(said[0]) === word)
      )
    })
  })
}

export const speakerName = (speakers, id) =>
  speakers?.find((s) => s.id === id)?.name?.trim() || `Speaker ${(Number(id) || 0) + 1}`

export const newSpeaker = (id, name) => ({
  id,
  name: name || `Speaker ${id + 1}`,
  color: speakerColors[id % speakerColors.length],
})

// Add newly transcribed lines to a track, leaving every existing line exactly as it is.
export function mergeTracks(track, fresh) {
  if (!track) return fresh
  const old = track.cues
  let nextId = old.reduce((max, c) => Math.max(max, c.id), 0) + 1
  const added = fresh.cues
    .map((c) => {
      const before = old.filter((o) => o.start <= c.start).reduce((m, o) => Math.max(m, o.end), 0)
      const after = old.filter((o) => o.start > c.start).reduce((m, o) => Math.min(m, o.start), Infinity)
      return { ...c, id: nextId++, start: Math.max(c.start, before), end: Math.min(c.end, after) }
    })
    .filter((c) => c.end - c.start >= 0.1)
  const known = new Set(track.speakers.map((s) => s.id))
  return {
    ...track,
    cues: [...old, ...added].sort((a, b) => a.start - b.start),
    speakers: [...track.speakers, ...fresh.speakers.filter((s) => !known.has(s.id))],
    ranges: mergeRanges([...track.ranges, ...fresh.ranges], 0.3),
  }
}

// Move lines from the source's clock onto the exported clip: `spans` played back to back at `speed`.
// A line that runs across a cut stays one line. A sliver of a line left by a trim is dropped.
export function cuesForSpans(cues, spans, speed = 1) {
  const out = []
  for (const cue of cues || []) {
    const start = Math.max(0, Number(cue.start) || 0)
    const end = Math.max(0, Number(cue.end) || 0)
    const text = cleanCueText(cue.text)
    if (!text || end <= start) continue
    let offset = 0
    const pieces = []
    for (const [a, b] of spans) {
      if (overlap(start, end, a, b) > 0) {
        const piece = [offset + Math.max(start, a) - a, offset + Math.min(end, b) - a]
        const last = pieces.at(-1)
        if (last && piece[0] - last[1] < 0.02) last[1] = piece[1]
        else pieces.push(piece)
      }
      offset += b - a
    }
    for (const [from, to] of pieces) {
      if (to - from < Math.min(0.3, (end - start) / 2)) continue
      out.push({ ...cue, id: out.length + 1, start: round(from / speed), end: round(to / speed), text })
    }
  }
  return out.sort((a, b) => a.start - b.start).map((c, i) => ({ ...c, id: i + 1 }))
}

// Put the speaker's name in front whenever someone new starts talking.
export function nameCues(cues, speakers) {
  let last
  return cues.map((c) => {
    if (c.speaker == null || c.speaker === last) return c
    last = c.speaker
    return { ...c, text: `${speakerName(speakers, c.speaker)}: ${c.text}` }
  })
}

// ---------- Burning in ----------
// Font sizes and margins are relative to a 384 × 288 page, which libass scales to the video.
export function captionStyle(settings, p, isGif = false) {
  const portrait = p && p.outputH > p.outputW
  const sizes = portrait ? { small: 11, medium: 14, large: 18 } : { small: 14, medium: 18, large: 24 }
  const position = settings?.position
  const looks = {
    classic: {
      color: '#ffffff',
      outline: '00000000',
      back: '00000000',
      bold: 0,
      border: 1,
      width: 2,
      shadow: 1,
    },
    bold: {
      color: '#ffc238',
      outline: '00000000',
      back: '00000000',
      bold: -1,
      border: 1,
      width: 2.5,
      shadow: 1,
    },
    box: { color: '#ffffff', outline: '99000000', back: '99000000', bold: 0, border: 3, width: 5, shadow: 0 },
  }
  return {
    ...(looks[settings?.preset] || looks.classic),
    size: sizes[settings?.size] || sizes.medium,
    align: position === 'top' ? 8 : position === 'center' ? 5 : 2,
    marginV: position === 'center' ? 0 : isGif ? 16 : 22,
  }
}

// ASS writes colours backwards: &HAABBGGRR.
const assColor = (hex) => {
  const [, r, g, b] = /^#(..)(..)(..)$/.exec(hex) || [, 'ff', 'ff', 'ff']
  return `&H00${b}${g}${r}`.toUpperCase()
}
const assTime = (seconds) => {
  const cs = Math.round(Math.max(0, seconds) * 100)
  const two = (n) => String(Math.floor(n)).padStart(2, '0')
  return `${Math.floor(cs / 360000)}:${two((cs / 6000) % 60)}:${two((cs / 100) % 60)}.${two(cs % 100)}`
}
// Braces and backslashes are commands in ASS. A word joiner after a backslash keeps it as text.
const assText = (text) =>
  cleanCueText(text).replace(/\\/g, '\\\u2060').replace(/[{}]/g, '\\$&').replace(/\n/g, '\\N')

// `cues` are already on the exported clip's clock.
export function formatAss(cues, speakers, settings, p, isGif = false) {
  const look = captionStyle(settings, p, isGif)
  const talking = new Set(cues.map((c) => c.speaker).filter((id) => id != null))
  // With one voice there is nobody to tell apart, so the chosen style keeps its own colour.
  const colored = settings?.speakerColors !== false && talking.size > 1
  const lines = settings?.speakerNames && talking.size > 1 ? nameCues(cues, speakers) : cues
  const style = (name, color) =>
    `Style: ${name},Arial,${look.size},${assColor(color)},&H${look.outline},&H${look.back},${look.bold},` +
    `${look.border},${look.width},${look.shadow},${look.align},10,10,${look.marginV},1`
  const colorOf = (id) =>
    speakers?.find((s) => s.id === id)?.color || speakerColors[id % speakerColors.length]
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 384',
    'PlayResY: 288',
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name,Fontname,Fontsize,PrimaryColour,OutlineColour,BackColour,Bold,BorderStyle,Outline,Shadow,' +
      'Alignment,MarginL,MarginR,MarginV,Encoding',
    style('Default', look.color),
    ...(colored ? [...talking].map((id) => style('S' + id, colorOf(id))) : []),
    '',
    '[Events]',
    'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
    ...lines.map(
      (c) =>
        `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},${colored && c.speaker != null ? 'S' + c.speaker : 'Default'},` +
        `,0,0,0,,${assText(c.text)}`
    ),
    '',
  ].join('\n')
}
