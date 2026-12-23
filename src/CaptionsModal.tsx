import { useState, type CSSProperties } from 'react'
import { Download, Plus, RefreshCw, Trash2, Check, UserPlus } from 'lucide-react'
import { captionLanguages, captionModels } from '../desktop/srt.mjs'
import { captionModelFor, cuesForSpans, newSpeaker, speakerName } from '../desktop/captions.mjs'
import {
  time,
  type CaptionCue,
  type CaptionPosition,
  type CaptionPreset,
  type CaptionSettings,
  type CaptionSize,
  type CaptionSpeaker,
  type CaptionTrack,
  type ModelStatus,
  type Span,
} from './model'
import { Modal } from './common'

type Props = {
  track: CaptionTrack
  settings: CaptionSettings
  spans: Span[]
  at: number
  model: ModelStatus
  stale: boolean
  onSave: (track: CaptionTrack, settings: CaptionSettings) => void
  onRetranscribe: (settings: CaptionSettings) => Promise<CaptionTrack | undefined>
  onExportSrt: (track: CaptionTrack, settings: CaptionSettings) => void
  close: () => void
}

const presets: { id: CaptionPreset; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'bold', label: 'Bold gaming' },
  { id: 'box', label: 'Boxed' },
]

// One caption line, looking the way it will be burned in. `size` is relative to a picture 288 high.
export function CaptionText({
  cue,
  speakers,
  settings,
  several,
  size,
}: {
  cue: CaptionCue
  speakers: CaptionSpeaker[]
  settings: CaptionSettings
  several: boolean
  size: number
}) {
  const speaker = several ? speakers.find((s) => s.id === cue.speaker) : undefined
  return (
    <span
      className={`captionSample preset-${settings.preset} pos-${settings.position}`}
      style={
        {
          '--size': size,
          color: settings.speakerColors ? speaker?.color : undefined,
        } as CSSProperties
      }
    >
      {settings.speakerNames && speaker ? speakerName(speakers, speaker.id) + ': ' : ''}
      {cue.text}
    </span>
  )
}

export function CaptionsModal({
  track: initial,
  settings: initialSettings,
  spans,
  at,
  model,
  stale,
  onSave,
  onRetranscribe,
  onExportSrt,
  close,
}: Props) {
  // What Apply compares against, to tell hand-made changes from fresh results.
  const [base, setBase] = useState(initial)
  const [cues, setCues] = useState(initial.cues)
  const [speakers, setSpeakers] = useState(initial.speakers)
  const [settings, setSettings] = useState<CaptionSettings>({ ...initialSettings })
  const [transcribing, setTranscribing] = useState(false)
  const from = spans[0]?.[0] ?? 0
  const until = spans.at(-1)?.[1] ?? 0
  const talking = new Set(cues.map((c) => c.speaker).filter((id) => id != null))
  // Lines outside the trim aren't listed, but they stay in the track for when the trim changes back.
  // New lines and lines being edited always show.
  const [touched, setTouched] = useState<Set<number>>(new Set())
  const listed = cues.filter((c) => touched.has(c.id) || cuesForSpans([{ ...c, text: 'x' }], spans).length)
  const hidden = cues.length - listed.length
  const update = (change: Partial<CaptionSettings>) => setSettings({ ...settings, ...change })

  function updateCue(id: number, patch: Partial<CaptionCue>) {
    setTouched((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
    setCues((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  function addCue() {
    const last = listed.at(-1)
    const start = Math.max(from, Math.min(last ? last.end + 0.1 : at, until - 0.5))
    const id = cues.reduce((max, c) => Math.max(max, c.id), 0) + 1
    setTouched((prev) => new Set(prev).add(id))
    setCues((prev) => [
      ...prev,
      {
        id,
        start: +start.toFixed(2),
        end: +Math.max(start + 0.5, Math.min(start + 1.5, until)).toFixed(2),
        text: '',
        speaker: last?.speaker,
      },
    ])
  }

  const updateSpeaker = (id: number, patch: Partial<CaptionSpeaker>) =>
    setSpeakers((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const addSpeaker = () =>
    setSpeakers((prev) => [...prev, newSpeaker(prev.reduce((max, s) => Math.max(max, s.id + 1), 0))])
  // For when one person was heard as two.
  function mergeSpeaker(id: number, into: number) {
    setCues((prev) => prev.map((c) => (c.speaker === id ? { ...c, speaker: into } : c)))
    setSpeakers((prev) => prev.filter((s) => s.id !== id))
  }

  async function rerun() {
    setTranscribing(true)
    try {
      const fresh = await onRetranscribe(settings)
      if (fresh) {
        setBase(fresh)
        setCues(fresh.cues)
        setSpeakers(fresh.speakers)
        setTouched(new Set())
      }
    } finally {
      setTranscribing(false)
    }
  }

  function result(): CaptionTrack {
    const tidy = cues
      .map((c) => {
        const start = Math.max(0, Number(c.start) || 0)
        const end = Math.max(0, Number(c.end) || 0)
        return {
          ...c,
          start: +start.toFixed(3),
          end: +(end > start ? end : start + 0.1).toFixed(3),
          text: c.text.trim(),
        }
      })
      .filter((c) => c.text)
      .sort((a, b) => a.start - b.start)
    const changed = JSON.stringify([tidy, speakers]) !== JSON.stringify([base.cues, base.speakers])
    return { ...base, cues: tidy, speakers, edited: base.edited || changed }
  }

  const sample = listed.find((c) => c.text.trim()) || {
    id: 0,
    start: 0,
    end: 1,
    text: 'Nice clutch, let’s go!',
  }
  const modelId = captionModelFor(model, settings.language)
  const outdated = base === initial && (stale || settings.language !== initialSettings.language)

  return (
    <Modal title="Edit captions" wide close={transcribing ? undefined : close}>
      <div className="captionControls">
        <label>
          Language
          <select
            aria-label="Caption language"
            value={settings.language}
            onChange={(e) => update({ language: e.target.value })}
          >
            {captionLanguages.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Style
          <div className="captionPresets" role="group" aria-label="Caption style">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                className={settings.preset === p.id ? 'active' : ''}
                aria-pressed={settings.preset === p.id}
                onClick={() => update({ preset: p.id })}
              >
                {p.label}
              </button>
            ))}
          </div>
        </label>
        <label>
          Size
          <select
            aria-label="Caption size"
            value={settings.size}
            onChange={(e) => update({ size: e.target.value as CaptionSize })}
          >
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>
        </label>
        <label>
          Position
          <select
            aria-label="Caption position"
            value={settings.position}
            onChange={(e) => update({ position: e.target.value as CaptionPosition })}
          >
            <option value="bottom">Bottom</option>
            <option value="center">Center</option>
            <option value="top">Top</option>
          </select>
        </label>
      </div>

      <div className={'captionPreview pos-' + settings.position}>
        <CaptionText
          cue={sample}
          speakers={speakers}
          settings={settings}
          several={talking.size > 1}
          size={{ small: 14, medium: 18, large: 24 }[settings.size]}
        />
      </div>

      <div className="captionPeople">
        <div className="peopleHead">
          <strong>People</strong>
          <label>
            <input
              type="checkbox"
              checked={settings.speakerColors}
              onChange={(e) => update({ speakerColors: e.target.checked })}
            />
            Colour each person
          </label>
          <label>
            <input
              type="checkbox"
              checked={settings.speakerNames}
              onChange={(e) => update({ speakerNames: e.target.checked })}
            />
            Show names
          </label>
        </div>
        <div className="people">
          {speakers.map((s) => (
            <div className="person" key={s.id}>
              <input
                type="color"
                aria-label={`Colour for ${speakerName(speakers, s.id)}`}
                title="Caption colour"
                value={s.color}
                onChange={(e) => updateSpeaker(s.id, { color: e.target.value })}
              />
              <input
                type="text"
                aria-label={`Name for speaker ${s.id + 1}`}
                value={s.name}
                maxLength={40}
                placeholder={`Speaker ${s.id + 1}`}
                onChange={(e) => updateSpeaker(s.id, { name: e.target.value })}
              />
              {speakers.length > 1 && (
                <select
                  aria-label={`${speakerName(speakers, s.id)} is the same person as`}
                  title="Heard as two people? Join them."
                  value=""
                  onChange={(e) => mergeSpeaker(s.id, +e.target.value)}
                >
                  <option value="" disabled>
                    Same as…
                  </option>
                  {speakers
                    .filter((o) => o.id !== s.id)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {speakerName(speakers, o.id)}
                      </option>
                    ))}
                </select>
              )}
            </div>
          ))}
          <button type="button" className="secondary smallBtn" onClick={addSpeaker}>
            <UserPlus />
            Add person
          </button>
        </div>
        {!speakers.length && model.speakers.supported && !model.speakers.ready && (
          <small>Download speaker detection in Settings to tell people apart automatically.</small>
        )}
      </div>

      <div className="captionMeta">
        <small>
          {modelId
            ? captionModels[modelId as keyof typeof captionModels].label
            : 'No installed speech model can do this language. Download Whisper Base in Settings.'}
          {outdated &&
            ' · The language or audio settings changed. Your lines are kept unless you re-transcribe.'}
          {hidden > 0 && ` · ${hidden} more outside your trim`}
        </small>
        <button
          type="button"
          className="secondary smallBtn"
          title="Start again from the audio. This replaces your edits."
          disabled={transcribing || !modelId}
          onClick={() => void rerun()}
        >
          <RefreshCw />
          {transcribing ? 'Transcribing…' : 'Re-transcribe'}
        </button>
      </div>

      <div className="captionList">
        {!listed.length && (
          <p className="note captionEmpty">
            No speech was found in this part of the video. Use <strong>Add line</strong> to type your own.
          </p>
        )}
        {listed.map((cue, idx) => (
          <div className={'captionRow' + (speakers.length ? ' spoken' : '')} key={cue.id}>
            <span className="cueIndex">{idx + 1}</span>
            <div className="cueTimes">
              <input
                type="number"
                aria-label={`Line ${idx + 1} start seconds`}
                step="0.1"
                min={0}
                value={cue.start}
                onChange={(e) => updateCue(cue.id, { start: Math.max(0, +e.target.value || 0) })}
                title={time(cue.start, true)}
              />
              <span>–</span>
              <input
                type="number"
                aria-label={`Line ${idx + 1} end seconds`}
                step="0.1"
                min={0}
                value={cue.end}
                onChange={(e) => updateCue(cue.id, { end: Math.max(0, +e.target.value || 0) })}
                title={time(cue.end, true)}
              />
            </div>
            {!!speakers.length && (
              <select
                className="cueSpeaker"
                aria-label={`Line ${idx + 1} speaker`}
                style={
                  { '--who': speakers.find((s) => s.id === cue.speaker)?.color ?? '#8aa0ad' } as CSSProperties
                }
                value={cue.speaker ?? ''}
                onChange={(e) =>
                  updateCue(cue.id, { speaker: e.target.value === '' ? undefined : +e.target.value })
                }
              >
                <option value="">No one</option>
                {speakers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {speakerName(speakers, s.id)}
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              className="cueText"
              aria-label={`Line ${idx + 1} text`}
              value={cue.text}
              placeholder="Caption text…"
              onChange={(e) => updateCue(cue.id, { text: e.target.value })}
            />
            <button
              type="button"
              className="icon cueDelete"
              title="Remove line"
              onClick={() => setCues((prev) => prev.filter((c) => c.id !== cue.id))}
            >
              <Trash2 />
            </button>
          </div>
        ))}
      </div>

      <div className="captionFooter">
        <div className="captionFooterLeft">
          <button type="button" className="secondary smallBtn" onClick={addCue}>
            <Plus />
            Add line
          </button>
          <button
            type="button"
            className="secondary smallBtn"
            disabled={!listed.some((c) => c.text.trim())}
            onClick={() => onExportSrt(result(), settings)}
          >
            <Download />
            Save .SRT
          </button>
        </div>
        <div className="captionFooterRight">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => onSave(result(), settings)}>
            <Check />
            Apply captions
          </button>
        </div>
      </div>
    </Modal>
  )
}
