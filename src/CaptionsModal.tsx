import { useState } from 'react'
import { Download, Plus, RefreshCw, Trash2, Check } from 'lucide-react'
import { captionLanguages } from '../desktop/srt.mjs'
import {
  time,
  type CaptionCue,
  type CaptionPosition,
  type CaptionPreset,
  type CaptionSettings,
  type CaptionSize,
  type ModelStatus,
} from './model'
import { Modal } from './common'

type CacheMeta = { key: string; cached: boolean }
type Props = {
  cues: CaptionCue[]
  settings: CaptionSettings
  duration: number
  at: number
  model: ModelStatus
  stale: boolean
  cached: boolean
  onSave: (cues: CaptionCue[], settings: CaptionSettings, meta?: CacheMeta) => void
  onRetranscribe: (settings: CaptionSettings) => Promise<{ cues: CaptionCue[]; meta: CacheMeta } | undefined>
  onExportSrt: (cues: CaptionCue[]) => void
  close: () => void
}

const presets: { id: CaptionPreset; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'bold', label: 'Bold gaming' },
  { id: 'box', label: 'Boxed' },
]

export function CaptionsModal({
  cues: initialCues,
  settings: initialSettings,
  duration,
  at,
  model,
  stale,
  cached,
  onSave,
  onRetranscribe,
  onExportSrt,
  close,
}: Props) {
  const [cues, setCues] = useState<CaptionCue[]>(() => initialCues.map((c) => ({ ...c })))
  const [settings, setSettings] = useState<CaptionSettings>({ ...initialSettings })
  const [transcribing, setTranscribing] = useState(false)
  const [pendingMeta, setPendingMeta] = useState<CacheMeta>()
  const nextId = () => cues.reduce((m, c) => Math.max(m, c.id), 0) + 1

  function updateCue(id: number, patch: Partial<CaptionCue>) {
    setCues((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  function addCue() {
    const last = cues.at(-1)
    const start = last ? Math.min(Math.max(0, duration - 0.5), last.end + 0.1) : Math.min(Math.max(0, at), Math.max(0, duration - 1))
    const end = Math.min(Math.max(start + 1.5, start + 0.5), Math.max(start + 0.5, duration))
    setCues((prev) => [
      ...prev,
      { id: nextId(), start: +start.toFixed(2), end: +end.toFixed(2), text: '' },
    ])
  }

  async function rerun() {
    setTranscribing(true)
    try {
      const fresh = await onRetranscribe(settings)
      if (fresh) {
        setCues(fresh.cues.map((c) => ({ ...c })))
        setPendingMeta(fresh.meta)
      }
    } finally {
      setTranscribing(false)
    }
  }

  function save() {
    const normalized = cues
      .map((c) => {
        const start = Math.max(0, Number(c.start) || 0)
        const rawEnd = Math.max(0, Number(c.end) || 0)
        return {
          ...c,
          start: +start.toFixed(3),
          end: +(rawEnd > start ? rawEnd : start + 0.1).toFixed(3),
          text: c.text.trim(),
        }
      })
      .filter((c) => c.text)
      .sort((a, b) => a.start - b.start)
    onSave(normalized, settings, pendingMeta)
  }

  const previewText = cues.find((c) => c.text.trim())?.text.trim() || 'Nice clutch, let’s go!'
  const langChanged = !pendingMeta && settings.language !== initialSettings.language

  return (
    <Modal title="Edit captions" wide close={transcribing ? undefined : close}>
      <div className="captionControls">
        <label>
          Language
          <select
            aria-label="Caption language"
            value={settings.language}
            onChange={(e) => setSettings({ ...settings, language: e.target.value })}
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
                onClick={() => setSettings({ ...settings, preset: p.id })}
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
            onChange={(e) => setSettings({ ...settings, size: e.target.value as CaptionSize })}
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
            onChange={(e) => setSettings({ ...settings, position: e.target.value as CaptionPosition })}
          >
            <option value="bottom">Bottom</option>
            <option value="center">Center</option>
            <option value="top">Top</option>
          </select>
        </label>
      </div>

      <div className={'captionPreview pos-' + settings.position}>
        <span className={`captionSample preset-${settings.preset} size-${settings.size}`}>
          {previewText}
        </span>
      </div>

      <div className="captionMeta">
        <small>
          {model.active === 'base' ? 'Whisper Base' : 'Whisper Tiny'}
          {(pendingMeta ? pendingMeta.cached : cached) ? ' · Cached (1× base time)' : ' · 1× base timeline'}
          {stale || langChanged
            ? ' · Changed — click Re-transcribe to regenerate, or Apply to keep your edited lines.'
            : ''}
        </small>
        <button
          type="button"
          className="secondary smallBtn"
          disabled={transcribing || !model.ready}
          onClick={() => void rerun()}
        >
          <RefreshCw />
          {transcribing ? 'Transcribing…' : 'Re-transcribe'}
        </button>
      </div>

      <div className="captionList">
        {!cues.length && (
          <p className="note captionEmpty">
            No caption lines yet. Click <strong>Re-transcribe</strong> to generate from speech, or{' '}
            <strong>Add line</strong> to type your own.
          </p>
        )}
        {cues.map((cue, idx) => (
          <div className="captionRow" key={cue.id}>
            <span className="cueIndex">{idx + 1}</span>
            <div className="cueTimes">
              <input
                type="number"
                aria-label={`Line ${idx + 1} start seconds`}
                step="0.1"
                min={0}
                max={duration}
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
                max={duration}
                value={cue.end}
                onChange={(e) => updateCue(cue.id, { end: Math.max(0, +e.target.value || 0) })}
                title={time(cue.end, true)}
              />
            </div>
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
            disabled={!cues.some((c) => c.text.trim())}
            onClick={() => onExportSrt(cues)}
          >
            <Download />
            Save .SRT
          </button>
        </div>
        <div className="captionFooterRight">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            <Check />
            Apply captions
          </button>
        </div>
      </div>
    </Modal>
  )
}
